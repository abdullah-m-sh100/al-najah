import { Types, type Connection } from "mongoose";

import { COLLECTIONS, ORPHAN_PROFILE_GRACE_HOURS, SCHEMA_VERSION } from "../modules/auth/auth.constants.js";
import { logger } from "../utils/logger.js";

/**
 * T-10 — the authentication maintenance sweep (contract v0.4 §2.9, §2.2, AC-REG-12).
 *
 * WHAT IT DELETES: exactly one thing — a `teacherProfiles` document that
 *   - carries the Sprint 1 marker (`schemaVersion === 1`) and is well-formed,
 *   - has no `users` document with its `userId` (an "orphan", left by a failed compensation, §2.9), and
 *   - is STRICTLY older than the grace period (24 h, assumption A-9).
 *
 * WHAT IT ONLY REPORTS (never touches):
 *   - a `teacher` user (Sprint 1 document) without a profile — an integrity violation of invariant I-1;
 *   - profiles that are malformed or carry no/other `schemaVersion` (legacy data, R-DB3);
 *   - Sprint 1 `pending_verification` users older than UNVERIFIED_ACCOUNT_TTL_HOURS: the contract (§2.2) schedules
 *     their removal, but the only flow that creates them (students) does not exist before Sprint 3, so deleting a
 *     user account — a far heavier act than deleting an orphan profile — is deliberately deferred and reported;
 *   - `pendingRegistrations` that are past their expiry: MongoDB's TTL index removes them, and every operation
 *     already ignores an expired record (§2.9 principle 4). Nothing here deletes a pending registration.
 *
 * It never reads an email, a name, a phone number, a password hash or a token: every query projects ids and dates.
 * It never touches `users`, `sessions` or `pendingRegistrations` with a write.
 *
 * SAFETY: dry-run is the default; the store handed to a dry run cannot delete. The decision is re-validated for each
 * candidate immediately before its delete, and the delete itself is conditional on the candidate's id, `userId`,
 * marker and age. A standalone MongoDB cannot check "no such user" and delete in one atomic step; the 24-hour grace
 * is what closes that window (a registration writes profile and user milliseconds apart). A user that nevertheless
 * appears for a profile this run deleted is detected after the fact and reported as `raceDetected`.
 */

/** Page size for the scans; keeps memory flat however large the collections grow. */
export const DEFAULT_PAGE_SIZE = 500;
/** At most this many profiles are deleted by one execution unless the operator raises it. Re-running continues. */
export const DEFAULT_MAX_DELETE = 100;
/** Id lists in the report are capped; the counts are always exact. */
export const REPORT_ID_CAP = 1_000;

const HOUR_MS = 3_600_000;

/** A `teacherProfiles` row as stored — deliberately untyped: malformed data must be observable, not cast away. */
export interface ProfileRow {
  _id: unknown;
  userId: unknown;
  createdAt: unknown;
  schemaVersion: unknown;
}

export interface OrphanCandidate {
  _id: unknown;
  userId: Types.ObjectId;
  createdAt: Date;
}

/** Everything the sweep needs from the database. Tests inject faults here without mocking Mongoose. */
export interface CleanupStore {
  readonly databaseName: string;
  /** Profiles ordered by `_id`, strictly after `after` (null = from the start). */
  profilePage(after: unknown, size: number): Promise<ProfileRow[]>;
  /** The subset of `userIds` for which a `users` document exists (any status, any schemaVersion). */
  existingUserIds(userIds: Types.ObjectId[]): Promise<Set<string>>;
  /** Fresh single-user check used to re-validate a candidate right before deleting it. */
  userExists(userId: Types.ObjectId): Promise<boolean>;
  /** The only write: deletes the profile only if it still matches id, userId, marker and age. True when it deleted. */
  deleteOrphanProfile(candidate: OrphanCandidate, cutoff: Date): Promise<boolean>;
  /** Sprint 1 teacher users, ordered by `_id`, strictly after `after`. */
  teacherUserPage(after: unknown, size: number): Promise<unknown[]>;
  /** The subset of `userIds` that have any `teacherProfiles` document. */
  profileOwnerIds(userIds: Types.ObjectId[]): Promise<Set<string>>;
  countLegacyTeacherUsers(): Promise<number>;
  /** Sprint 1 `pending_verification` users created before `cutoff`: exact count plus a capped id list. */
  stalePendingVerificationUsers(cutoff: Date, cap: number): Promise<{ count: number; ids: string[] }>;
  pendingRegistrationStats(now: Date): Promise<{ total: number; expired: number }>;
}

export interface CleanupOptions {
  execute: boolean;
  now: Date;
  graceHours?: number;
  unverifiedTtlHours?: number;
  maxDelete?: number;
  pageSize?: number;
}

export interface CleanupReport {
  mode: "dry-run" | "execute";
  database: string;
  now: string;
  /** Profiles created strictly before this instant are old enough. */
  orphanCutoff: string;
  graceHours: number;
  maxDelete: number;
  profiles: {
    scanned: number;
    linked: number;
    /** No user, but not old enough (this includes a creation date in the future). */
    orphanTooYoung: number;
    /** No user and old enough: what an execution deletes (subject to `maxDelete`). */
    orphanEligible: number;
    legacy: number;
    malformed: number;
  };
  deletion: {
    deleted: number;
    /** Gone already when we tried: a concurrent run deleted it. Not an error. */
    alreadyGone: number;
    /** A user appeared between the scan and the delete: the profile was kept. */
    revalidatedKept: number;
    /** Eligible but left for the next run because `maxDelete` was reached. */
    deferredByLimit: number;
    failed: number;
    /** A user appeared for a profile this very run deleted (the only unguarded window). Needs a human. */
    raceDetected: number;
  };
  ids: {
    orphanEligible: string[];
    deleted: string[];
    failed: string[];
    malformed: string[];
    raceDetected: string[];
  };
  teachersWithoutProfile: { count: number; ids: string[]; legacyTeacherUsers: number };
  pendingVerificationUsers: { overTtl: number; ids: string[]; unverifiedTtlHours: number; action: "reported-only" };
  pendingRegistrations: { total: number; expiredAwaitingTtl: number; action: "left-to-ttl-index" };
  /** Set when a read failed and the sweep stopped early; the counts above are then partial. Class name only. */
  error: { phase: string; name: string } | null;
}

const isObjectId = (value: unknown): value is Types.ObjectId =>
  typeof value === "object" && value !== null && (value as { _bsontype?: unknown })._bsontype === "ObjectId";

const isValidDate = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());

/** A log/report-safe description of an error: its class only (driver messages may echo values or hosts). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

const idString = (value: unknown): string => String(value);

function push(list: string[], value: string): void {
  if (list.length < REPORT_ID_CAP) list.push(value);
}

export async function runOrphanCleanup(store: CleanupStore, options: CleanupOptions): Promise<CleanupReport> {
  const graceHours = options.graceHours ?? ORPHAN_PROFILE_GRACE_HOURS;
  const unverifiedTtlHours = options.unverifiedTtlHours ?? 72;
  const maxDelete = options.maxDelete ?? DEFAULT_MAX_DELETE;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  const cutoff = new Date(options.now.getTime() - graceHours * HOUR_MS);

  const report: CleanupReport = {
    mode: options.execute ? "execute" : "dry-run",
    database: store.databaseName,
    now: options.now.toISOString(),
    orphanCutoff: cutoff.toISOString(),
    graceHours,
    maxDelete,
    profiles: { scanned: 0, linked: 0, orphanTooYoung: 0, orphanEligible: 0, legacy: 0, malformed: 0 },
    deletion: { deleted: 0, alreadyGone: 0, revalidatedKept: 0, deferredByLimit: 0, failed: 0, raceDetected: 0 },
    ids: { orphanEligible: [], deleted: [], failed: [], malformed: [], raceDetected: [] },
    teachersWithoutProfile: { count: 0, ids: [], legacyTeacherUsers: 0 },
    pendingVerificationUsers: { overTtl: 0, ids: [], unverifiedTtlHours, action: "reported-only" },
    pendingRegistrations: { total: 0, expiredAwaitingTtl: 0, action: "left-to-ttl-index" },
    error: null,
  };

  let phase = "profiles";
  let attempted = 0; // deletions tried in this run, successful or not: the per-run cap bounds the attempts
  try {
    // ── 1. orphan profiles ────────────────────────────────────────────────────────────────────────────────
    let after: unknown = null;
    for (;;) {
      const page = await store.profilePage(after, pageSize);
      if (page.length === 0) break;
      after = page[page.length - 1]?._id;

      // Classify. Only well-formed Sprint 1 documents can ever become candidates.
      const wellFormed: Array<{ row: ProfileRow; userId: Types.ObjectId; createdAt: Date }> = [];
      for (const row of page) {
        report.profiles.scanned++;
        if (row.schemaVersion !== SCHEMA_VERSION) {
          report.profiles.legacy++; // no marker, or another version: not ours, never touched (R-DB3)
        } else if (!isObjectId(row.userId) || !isValidDate(row.createdAt)) {
          report.profiles.malformed++;
          push(report.ids.malformed, idString(row._id)); // ambiguous data is reported, never deleted
        } else {
          wellFormed.push({ row, userId: row.userId, createdAt: row.createdAt });
        }
      }

      const owners = await store.existingUserIds(wellFormed.map((item) => item.userId));
      for (const { row, userId, createdAt } of wellFormed) {
        if (owners.has(idString(userId))) {
          report.profiles.linked++;
          continue;
        }
        if (!(createdAt.getTime() < cutoff.getTime())) {
          report.profiles.orphanTooYoung++; // includes exactly at the threshold and creation dates in the future
          continue;
        }
        report.profiles.orphanEligible++;
        push(report.ids.orphanEligible, idString(row._id));
        if (!options.execute) continue;

        if (attempted >= maxDelete) {
          report.deletion.deferredByLimit++;
          continue;
        }
        attempted++;
        await deleteOne({ _id: row._id, userId, createdAt });
      }
    }

    // ── 2. integrity report: teacher users without a profile (never deleted) ──────────────────────────────
    phase = "teacher-users";
    let afterUser: unknown = null;
    for (;;) {
      const users = await store.teacherUserPage(afterUser, pageSize);
      if (users.length === 0) break;
      afterUser = users[users.length - 1];
      const ids = users.filter(isObjectId);
      const withProfile = await store.profileOwnerIds(ids);
      for (const id of ids) {
        if (withProfile.has(idString(id))) continue;
        report.teachersWithoutProfile.count++;
        push(report.teachersWithoutProfile.ids, idString(id));
      }
    }
    report.teachersWithoutProfile.legacyTeacherUsers = await store.countLegacyTeacherUsers();

    // ── 3. report only: stale never-verified users and expired pending registrations ──────────────────────
    phase = "pending-verification";
    const stale = await store.stalePendingVerificationUsers(new Date(options.now.getTime() - unverifiedTtlHours * HOUR_MS), REPORT_ID_CAP);
    report.pendingVerificationUsers.overTtl = stale.count;
    report.pendingVerificationUsers.ids = stale.ids.slice(0, REPORT_ID_CAP);

    phase = "pending-registrations";
    const pendingStats = await store.pendingRegistrationStats(options.now);
    report.pendingRegistrations.total = pendingStats.total;
    report.pendingRegistrations.expiredAwaitingTtl = pendingStats.expired;
  } catch (error) {
    report.error = { phase, name: errorName(error) };
    logger.error(`auth.cleanup.aborted phase=${phase} error=${errorName(error)}`);
  }

  return report;

  /** Re-validates one candidate and deletes it. Never throws: a failure is counted and the sweep continues. */
  async function deleteOne(candidate: OrphanCandidate): Promise<void> {
    const profileId = idString(candidate._id);
    try {
      // Re-validation as close to the delete as the architecture allows: a user created since the scan wins.
      if (await store.userExists(candidate.userId)) {
        report.deletion.revalidatedKept++;
        return;
      }
      const deleted = await store.deleteOrphanProfile(candidate, cutoff);
      if (!deleted) {
        report.deletion.alreadyGone++; // a concurrent run (or a changed document) — nothing was deleted by us
        return;
      }
      report.deletion.deleted++;
      push(report.ids.deleted, profileId);
      // A standalone MongoDB cannot make "no user" and "delete" one step. Look again: a user that has appeared
      // for a profile we just removed would violate I-1 and must be seen by a human, never silently ignored.
      if (await store.userExists(candidate.userId)) {
        report.deletion.raceDetected++;
        push(report.ids.raceDetected, profileId);
        logger.error(`auth.cleanup.race_detected profileId=${profileId} userId=${candidate.userId.toString()}`);
      }
    } catch (error) {
      report.deletion.failed++;
      push(report.ids.failed, profileId);
      logger.error(`auth.cleanup.delete_failed profileId=${profileId} error=${errorName(error)}`);
    }
  }
}

/** Process exit status: 0 = ran cleanly, 1 = an error or a race needs attention, 3 = integrity findings only. */
export function exitCodeFor(report: CleanupReport): number {
  if (report.error || report.deletion.failed > 0 || report.deletion.raceDetected > 0) return 1;
  if (report.teachersWithoutProfile.count > 0 || report.profiles.malformed > 0) return 3;
  return 0;
}

// ── the MongoDB implementation ─────────────────────────────────────────────────────────────────────────────

const COMMAND_TIME_LIMIT_MS = 30_000;

/**
 * The store over a live connection. All reads project ids and dates only. `allowDelete: false` (every dry run)
 * makes {@link CleanupStore.deleteOrphanProfile} throw, so a dry run cannot delete even through a bug.
 */
export function createMongoCleanupStore(connection: Connection, allowDelete: boolean): CleanupStore {
  const db = connection.db;
  if (!db) throw new Error("The database connection is not open");
  const profiles = () => db.collection(COLLECTIONS.teacherProfiles);
  const users = () => db.collection(COLLECTIONS.users);
  const opts = { maxTimeMS: COMMAND_TIME_LIMIT_MS };

  return {
    databaseName: db.databaseName,

    async profilePage(after, size) {
      const filter = (after === null ? {} : { _id: { $gt: after } }) as Record<string, unknown>;
      const docs = await profiles()
        .find(filter, { projection: { userId: 1, createdAt: 1, schemaVersion: 1 }, sort: { _id: 1 }, limit: size, ...opts })
        .toArray();
      return docs.map((doc) => ({ _id: doc._id, userId: doc.userId, createdAt: doc.createdAt, schemaVersion: doc.schemaVersion }));
    },

    async existingUserIds(userIds) {
      if (userIds.length === 0) return new Set();
      const found = await users().find({ _id: { $in: userIds } }, { projection: { _id: 1 }, ...opts }).toArray();
      return new Set(found.map((doc) => idString(doc._id)));
    },

    async userExists(userId) {
      return (await users().findOne({ _id: userId } as never, { projection: { _id: 1 }, ...opts })) !== null;
    },

    async deleteOrphanProfile(candidate, cutoff) {
      if (!allowDelete) throw new Error("This store was opened read-only: a dry run cannot delete");
      const result = await profiles().deleteOne({
        _id: candidate._id,
        userId: candidate.userId,
        schemaVersion: SCHEMA_VERSION,
        createdAt: { $lt: cutoff },
      } as never);
      return result.deletedCount === 1;
    },

    async teacherUserPage(after, size) {
      const filter: Record<string, unknown> = { role: "teacher", schemaVersion: SCHEMA_VERSION };
      if (after !== null) filter._id = { $gt: after };
      const docs = await users().find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit: size, ...opts }).toArray();
      return docs.map((doc) => doc._id);
    },

    async profileOwnerIds(userIds) {
      if (userIds.length === 0) return new Set();
      const found = await profiles().find({ userId: { $in: userIds } }, { projection: { userId: 1 }, ...opts }).toArray();
      return new Set(found.map((doc) => idString(doc.userId)));
    },

    countLegacyTeacherUsers() {
      return users().countDocuments({ role: "teacher", schemaVersion: { $ne: SCHEMA_VERSION } }, opts);
    },

    async stalePendingVerificationUsers(cutoff, cap) {
      const filter = { status: "pending_verification", schemaVersion: SCHEMA_VERSION, createdAt: { $lt: cutoff } };
      const [count, docs] = await Promise.all([
        users().countDocuments(filter, opts),
        users().find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit: cap, ...opts }).toArray(),
      ]);
      return { count, ids: docs.map((doc) => idString(doc._id)) };
    },

    async pendingRegistrationStats(now) {
      const pending = db.collection(COLLECTIONS.pendingRegistrations);
      const [total, expired] = await Promise.all([
        pending.countDocuments({}, opts),
        pending.countDocuments({ expiresAt: { $lt: now } }, opts),
      ]);
      return { total, expired };
    },
  };
}

// ── target safety ──────────────────────────────────────────────────────────────────────────────────────────

export class CleanupRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CleanupRefusal";
  }
}

const VALID_DATABASE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;

/**
 * Decides whether the command may run against a database. A dry run only reads and is allowed anywhere; an execution
 * needs a `*_test` database or the exact database name typed by the operator, and is never allowed in production
 * (there is no override: running it there needs a separately reviewed policy).
 */
export function assertCleanupTarget(input: {
  databaseName: string | null;
  execute: boolean;
  confirmDatabase: string | null;
  nodeEnv: string | undefined;
}): string {
  const { databaseName, execute, confirmDatabase, nodeEnv } = input;
  if (databaseName === null || !VALID_DATABASE_NAME.test(databaseName)) {
    throw new CleanupRefusal("The connection string does not name a valid database: refusing to guess one.");
  }
  if (!execute) return databaseName;
  if (nodeEnv === "production") {
    throw new CleanupRefusal("Refusing to delete while NODE_ENV=production: the cleanup is disabled there until a policy for it has been reviewed.");
  }
  if (!databaseName.endsWith("_test") && confirmDatabase !== databaseName) {
    throw new CleanupRefusal(
      `Refusing to delete in "${databaseName}": it is not a "*_test" database. Run the dry run first, review it, then re-run with --confirm-database ${databaseName}.`,
    );
  }
  return databaseName;
}

// ── output ─────────────────────────────────────────────────────────────────────────────────────────────────

const list = (ids: string[], total: number, shown = 20): string =>
  ids.length === 0 ? "(none)" : `${ids.slice(0, shown).join(", ")}${total > shown ? ` … and ${total - shown} more` : ""}`;

/** Human-readable report. Counts and ids only. */
export function formatCleanupReport(report: CleanupReport): string {
  const p = report.profiles;
  const d = report.deletion;
  const lines = [
    `Authentication cleanup (T-10) — ${report.mode === "dry-run" ? "DRY RUN: nothing is changed" : "EXECUTE"}`,
    `Database: ${report.database}`,
    `Now: ${report.now}   Orphan cut-off: ${report.orphanCutoff} (profiles strictly older than ${report.graceHours} h)`,
    "",
    "Teacher profiles",
    `  scanned ${p.scanned} · linked to a user ${p.linked} · legacy/other version ${p.legacy} · malformed ${p.malformed}`,
    `  orphans too young to delete ${p.orphanTooYoung} · orphans old enough ${p.orphanEligible}`,
    `  old orphans: ${list(report.ids.orphanEligible, p.orphanEligible)}`,
  ];
  if (report.mode === "execute") {
    lines.push(
      `  deleted ${d.deleted} · already gone ${d.alreadyGone} · kept after re-check ${d.revalidatedKept} · left for the next run (limit ${report.maxDelete}) ${d.deferredByLimit} · failed ${d.failed} · race detected ${d.raceDetected}`,
    );
    if (d.failed > 0) lines.push(`  failed ids: ${list(report.ids.failed, d.failed)}`);
    if (d.raceDetected > 0) lines.push(`  RACE — a user appeared for a deleted profile, review: ${list(report.ids.raceDetected, d.raceDetected)}`);
  } else if (p.orphanEligible > 0) {
    lines.push(`  an execution would delete ${Math.min(p.orphanEligible, report.maxDelete)} (limit ${report.maxDelete} per run)`);
  }
  if (p.malformed > 0) lines.push(`  malformed (reported only): ${list(report.ids.malformed, p.malformed)}`);

  lines.push(
    "",
    "Integrity (reported only, never deleted)",
    `  teacher users without a profile: ${report.teachersWithoutProfile.count} — ${list(report.teachersWithoutProfile.ids, report.teachersWithoutProfile.count)}`,
    `  legacy teacher users (no Sprint 1 marker, untouched): ${report.teachersWithoutProfile.legacyTeacherUsers}`,
    `  pending_verification users older than ${report.pendingVerificationUsers.unverifiedTtlHours} h: ${report.pendingVerificationUsers.overTtl} — ${list(report.pendingVerificationUsers.ids, report.pendingVerificationUsers.overTtl)}`,
    `  pending registrations: ${report.pendingRegistrations.total}, expired and waiting for the TTL index: ${report.pendingRegistrations.expiredAwaitingTtl} (never deleted here)`,
  );
  if (report.error) lines.push("", `STOPPED EARLY during "${report.error.phase}" (${report.error.name}): the counts above are partial.`);
  return lines.join("\n");
}

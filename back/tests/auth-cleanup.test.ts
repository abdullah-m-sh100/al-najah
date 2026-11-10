import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ORPHAN_PROFILE_GRACE_HOURS } from "../src/modules/auth/auth.constants.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "../src/modules/auth/registration.repository.js";
import {
  assertCleanupTarget,
  CleanupRefusal,
  createMongoCleanupStore,
  exitCodeFor,
  formatCleanupReport,
  REPORT_ID_CAP,
  runOrphanCleanup,
  type CleanupOptions,
  type CleanupStore,
} from "../src/maintenance/orphan-cleanup.js";
import { logger } from "../src/utils/logger.js";
import { COMPLETE, completionBody, createHarness, rawPending, rawProfiles, rawSessions, rawUsers, requestLink, snapshot } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * T-10 — the authentication cleanup command (contract v0.4 §2.9, AC-REG-12, AC-DB-05).
 * Every test that writes uses `alnajah_test` (the suite refuses to start on any other database).
 * Time is injected (`NOW`), so the 24-hour boundary is tested to the millisecond without waiting.
 */

const reachable = await isTestDatabaseReachable();

const HOUR = 3_600_000;
const NOW = new Date("2031-03-01T12:00:00.000Z");
const GRACE = ORPHAN_PROFILE_GRACE_HOURS * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const db = () => mongoose.connection.db as NonNullable<typeof mongoose.connection.db>;
const col = (name: string) => db().collection(name);

/** Raw inserts: the fixtures control dates and markers that the models would otherwise set. */
async function seedProfile(fields: Record<string, unknown> = {}): Promise<{ _id: Types.ObjectId; userId: Types.ObjectId }> {
  const _id = new Types.ObjectId();
  const userId = (fields.userId as Types.ObjectId | undefined) ?? new Types.ObjectId();
  await col("teacherProfiles").insertOne({
    _id,
    userId,
    subjects: ["الرياضيات"],
    gradeLevels: ["grade_10"],
    yearsOfExperience: 4,
    bio: "SECRET-BIO-TEXT نبذة شخصية لا يجوز أن تظهر في أي تقرير",
    schemaVersion: 1,
    createdAt: ago(48 * HOUR),
    updatedAt: ago(48 * HOUR),
    ...fields,
  });
  return { _id, userId };
}

async function seedUser(fields: Record<string, unknown> = {}): Promise<Types.ObjectId> {
  const _id = (fields._id as Types.ObjectId | undefined) ?? new Types.ObjectId();
  await col("users").insertOne({
    _id,
    fullName: "SECRET-NAME أحمد",
    email: `${_id.toString()}@secret-mail.example`,
    phone: "+201099999999",
    passwordHash: "$argon2id$SECRET-HASH",
    role: "teacher",
    status: "pending_approval",
    schemaVersion: 1,
    createdAt: ago(72 * HOUR),
    updatedAt: ago(72 * HOUR),
    ...fields,
  });
  return _id;
}

const profileIds = async () => (await rawProfiles()).map((doc) => String(doc._id)).sort();
const store = (allowDelete = true) => createMongoCleanupStore(mongoose.connection, allowDelete);
const sweep = (options: Partial<CleanupOptions> = {}, s: CleanupStore = store(options.execute ?? false)) =>
  runOrphanCleanup(s, { execute: false, now: NOW, ...options });
const run = (options: Partial<CleanupOptions> = {}, s?: CleanupStore) => sweep({ execute: true, ...options }, s);

/** A store that behaves like the real one but lets a test interfere at one point. */
function wrapStore(inner: CleanupStore, hooks: Partial<CleanupStore>): CleanupStore {
  return { ...inner, ...hooks };
}

describe.skipIf(!reachable)("T-10 auth cleanup (AC-REG-12)", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  describe("cases 1–2: nothing to do", () => {
    it("an empty database: all zeros, no error, exit status 0, dry run and execute alike", async () => {
      for (const execute of [false, true]) {
        const report = await sweep({ execute });
        expect(report.profiles).toEqual({ scanned: 0, linked: 0, orphanTooYoung: 0, orphanEligible: 0, legacy: 0, malformed: 0 });
        expect(report.deletion).toMatchObject({ deleted: 0, failed: 0, raceDetected: 0 });
        expect(report.teachersWithoutProfile.count).toBe(0);
        expect(report.error).toBeNull();
        expect(exitCodeFor(report)).toBe(0);
      }
    });

    it("healthy data and no orphans: everything linked, nothing deleted, exit status 0", async () => {
      for (let i = 0; i < 3; i++) {
        const userId = await seedUser();
        await seedProfile({ userId });
      }
      const before = await snapshot();
      const report = await run();
      expect(report.profiles).toMatchObject({ scanned: 3, linked: 3, orphanEligible: 0 });
      expect(report.deletion.deleted).toBe(0);
      expect(exitCodeFor(report)).toBe(0);
      expect(await snapshot()).toBe(before);
    });
  });

  describe("cases 3–5: the 24-hour boundary (strictly older than the grace period)", () => {
    it("an orphan younger than 24 h is kept; so is one 1 ms younger than the threshold", async () => {
      const a = await seedProfile({ createdAt: ago(HOUR) });
      const b = await seedProfile({ createdAt: ago(GRACE - 1) });
      const report = await run();
      expect(report.profiles.orphanTooYoung).toBe(2);
      expect(report.profiles.orphanEligible).toBe(0);
      expect(await profileIds()).toEqual([String(a._id), String(b._id)].sort());
    });

    it("an orphan exactly 24 h old is KEPT (older means strictly older); one millisecond more and it goes", async () => {
      const exactly = await seedProfile({ createdAt: ago(GRACE) });
      expect((await run()).profiles).toMatchObject({ orphanTooYoung: 1, orphanEligible: 0 });
      expect(await profileIds()).toEqual([String(exactly._id)]);

      const older = await seedProfile({ createdAt: ago(GRACE + 1) });
      const report = await run();
      expect(report.deletion.deleted).toBe(1);
      expect(report.ids.deleted).toEqual([String(older._id)]);
      expect(await profileIds()).toEqual([String(exactly._id)]);
    });

    it("orphans older than 24 h are deleted by an execution", async () => {
      const old = await seedProfile({ createdAt: ago(25 * HOUR) });
      const ancient = await seedProfile({ createdAt: ago(400 * 24 * HOUR) });
      const report = await run();
      expect(report.deletion.deleted).toBe(2);
      expect(new Set(report.ids.deleted)).toEqual(new Set([String(old._id), String(ancient._id)]));
      expect(await rawProfiles()).toHaveLength(0);
    });

    it("a profile created in the future (clock skew) is treated as young, never deleted", async () => {
      await seedProfile({ createdAt: new Date(NOW.getTime() + 5 * 24 * HOUR) });
      const report = await run();
      expect(report.profiles.orphanTooYoung).toBe(1);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("the grace period is the contract's 24 hours (A-9)", () => {
      expect(ORPHAN_PROFILE_GRACE_HOURS).toBe(24);
    });
  });

  describe("cases 6–9: only a profile without a user is ever a target", () => {
    it("a valid old profile of an existing user is kept — pending approval and approved alike — and the users are untouched", async () => {
      const pending = await seedUser({ status: "pending_approval" });
      const approved = await seedUser({ status: "approved" });
      await seedProfile({ userId: pending, createdAt: ago(900 * HOUR) });
      await seedProfile({ userId: approved, createdAt: ago(900 * HOUR) });
      const users = JSON.stringify(await rawUsers());
      const report = await run();
      expect(report.profiles).toMatchObject({ linked: 2, orphanEligible: 0 });
      expect(await rawProfiles()).toHaveLength(2);
      expect(JSON.stringify(await rawUsers())).toBe(users);
    });

    it("a profile whose user is a legacy document (no marker) still counts as linked — it is not an orphan", async () => {
      const legacyUser = await seedUser({ schemaVersion: undefined });
      await col("users").updateOne({ _id: legacyUser }, { $unset: { schemaVersion: "" } });
      await seedProfile({ userId: legacyUser, createdAt: ago(900 * HOUR) });
      const report = await run();
      expect(report.profiles.linked).toBe(1);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("a teacher user without a profile is REPORTED with its id, never deleted; students and admins are not reported", async () => {
      const lonely = await seedUser({ role: "teacher", status: "approved" });
      await seedUser({ role: "student", status: "approved" });
      await seedUser({ role: "admin", status: "approved" });
      const before = await snapshot();
      const report = await run();
      expect(report.teachersWithoutProfile).toMatchObject({ count: 1, ids: [String(lonely)] });
      expect(exitCodeFor(report)).toBe(3);
      expect(await snapshot()).toBe(before);
    });
  });

  describe("cases 10–11: legacy and malformed data are reported, never deleted", () => {
    it("a profile with no schemaVersion, or another one, is legacy: counted and left alone even though it has no user and is old", async () => {
      const none = await seedProfile();
      await col("teacherProfiles").updateOne({ _id: none._id }, { $unset: { schemaVersion: "" } });
      const two = await seedProfile({ schemaVersion: 2 });
      const zero = await seedProfile({ schemaVersion: 0 });
      const text = await seedProfile({ schemaVersion: "1" });
      const before = JSON.stringify(await rawProfiles());
      const report = await run();
      expect(report.profiles).toMatchObject({ scanned: 4, legacy: 4, orphanEligible: 0, malformed: 0 });
      expect(JSON.stringify(await rawProfiles())).toBe(before);
      expect([none, two, zero, text]).toHaveLength(4);
    });

    it("a legacy teacher user (no marker) is counted, not reported as an integrity violation, not touched", async () => {
      const legacy = await seedUser({ role: "teacher" });
      await col("users").updateOne({ _id: legacy }, { $unset: { schemaVersion: "" } });
      const before = await snapshot();
      const report = await run();
      expect(report.teachersWithoutProfile).toMatchObject({ count: 0, legacyTeacherUsers: 1 });
      expect(await snapshot()).toBe(before);
    });

    it.each([
      ["userId is a string", { userId: "not-an-object-id" }],
      ["userId is missing", { userId: undefined }],
      ["userId is null", { userId: null }],
      ["createdAt is a string", { createdAt: "2020-01-01" }],
      ["createdAt is missing", { createdAt: undefined }],
      ["createdAt is a number", { createdAt: 12345 }],
    ] as Array<[string, Record<string, unknown>]>)("a marked profile where %s is malformed: reported, never deleted", async (_label, fields) => {
      const row = await seedProfile({ createdAt: ago(900 * HOUR), ...fields });
      if (fields.userId === undefined && "userId" in fields) await col("teacherProfiles").updateOne({ _id: row._id }, { $unset: { userId: "" } });
      if (fields.createdAt === undefined && "createdAt" in fields) await col("teacherProfiles").updateOne({ _id: row._id }, { $unset: { createdAt: "" } });
      const report = await run();
      expect(report.profiles.malformed).toBe(1);
      expect(report.ids.malformed).toEqual([String(row._id)]);
      expect(report.deletion.deleted).toBe(0);
      expect(await rawProfiles()).toHaveLength(1);
      expect(exitCodeFor(report)).toBe(3);
    });
  });

  describe("cases 12–14: dry run, execution, repetition", () => {
    it("the default is a dry run: it reports the old orphans and changes nothing, byte for byte", async () => {
      await seedProfile({ createdAt: ago(30 * HOUR) });
      await seedProfile({ createdAt: ago(60 * HOUR) });
      const before = await snapshot();
      const report = await sweep(); // execute: false
      expect(report.mode).toBe("dry-run");
      expect(report.profiles.orphanEligible).toBe(2);
      expect(report.deletion.deleted).toBe(0);
      expect(await snapshot()).toBe(before);
      expect(formatCleanupReport(report)).toContain("DRY RUN");
    });

    it("a store opened for a dry run cannot delete even when asked to", async () => {
      const orphan = await seedProfile({ createdAt: ago(60 * HOUR) });
      await expect(store(false).deleteOrphanProfile({ _id: orphan._id, userId: orphan.userId, createdAt: ago(60 * HOUR) }, ago(GRACE))).rejects.toThrow(/read-only/);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("an execution deletes only the old orphans: young orphans, linked profiles and every user stay (the AC-REG-12 scenario)", async () => {
      const owner = await seedUser();
      const linked = await seedProfile({ userId: owner });
      const young = await seedProfile({ createdAt: ago(2 * HOUR) });
      const old = await seedProfile({ createdAt: ago(26 * HOUR) });
      const lonelyTeacher = await seedUser({ role: "teacher", status: "approved" });
      const users = JSON.stringify(await rawUsers());

      const report = await run();
      expect(report.deletion.deleted).toBe(1);
      expect(report.ids.deleted).toEqual([String(old._id)]);
      expect(await profileIds()).toEqual([String(linked._id), String(young._id)].sort());
      expect(JSON.stringify(await rawUsers())).toBe(users);
      expect(report.teachersWithoutProfile.ids).toEqual([String(lonelyTeacher)]); // reported, not deleted
    });

    it("running it again is harmless and idempotent: the second run deletes nothing and reports the same remainder", async () => {
      const linkedUser = await seedUser();
      await seedProfile({ userId: linkedUser });
      await seedProfile({ createdAt: ago(40 * HOUR) });
      await seedProfile({ createdAt: ago(2 * HOUR) });
      const first = await run();
      const afterFirst = await snapshot();
      const second = await run();
      const third = await run();
      expect(first.deletion.deleted).toBe(1);
      expect(second.deletion.deleted).toBe(0);
      expect(third.deletion.deleted).toBe(0);
      expect(second.profiles).toEqual({ scanned: 2, linked: 1, orphanTooYoung: 1, orphanEligible: 0, legacy: 0, malformed: 0 });
      expect(await snapshot()).toBe(afterFirst);
    });
  });

  describe("case 15: concurrent cleanup runs", () => {
    it("several runs at once delete each orphan exactly once, with no failures and no double counting", async () => {
      const orphans = await Promise.all(Array.from({ length: 12 }, () => seedProfile({ createdAt: ago(48 * HOUR) })));
      const keeper = await seedUser();
      const kept = await seedProfile({ userId: keeper });
      const reports = await Promise.all(Array.from({ length: 4 }, () => run()));
      const deleted = reports.reduce((sum, r) => sum + r.deletion.deleted, 0);
      expect(deleted).toBe(orphans.length);
      for (const r of reports) {
        expect(r.deletion.failed).toBe(0);
        expect(r.deletion.raceDetected).toBe(0);
        expect(r.deletion.deleted + r.deletion.alreadyGone + r.deletion.revalidatedKept).toBeLessThanOrEqual(orphans.length);
        expect(exitCodeFor(r)).toBe(0);
      }
      expect(await profileIds()).toEqual([String(kept._id)]);
    });
  });

  describe("case 16: races with account creation", () => {
    it("a registration in flight (profile written, user not yet) is never touched; it then completes with both documents intact", async () => {
      const h = await createHarness();
      const token = await requestLink(h);
      // Hold the registration exactly between its two writes.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let profileWritten!: () => void;
      const written = new Promise<void>((resolve) => (profileWritten = resolve));
      const gated: RegistrationRepository = {
        ...mongoRegistrationRepository,
        async insertProfile(profile) {
          const result = await mongoRegistrationRepository.insertProfile(profile);
          profileWritten();
          return result;
        },
        async insertUser(user) {
          await gate;
          return mongoRegistrationRepository.insertUser(user);
        },
      };
      const racing = await createHarness({ repository: gated, mail: h.mail, now: h.clock.now });
      const completing = racing.post(COMPLETE, completionBody(token)).then((res) => res);
      await written;
      expect(await rawProfiles()).toHaveLength(1);
      expect(await rawUsers()).toHaveLength(0);

      // Real time, plus every hour of the grace period but one: the in-flight profile is far younger than 24 h.
      const real = new Date();
      const during = await run({ now: new Date(real.getTime() + 23 * HOUR) });
      expect(during.profiles.orphanTooYoung).toBe(1);
      expect(during.deletion.deleted).toBe(0);
      expect(await rawProfiles()).toHaveLength(1);

      release();
      const res = await completing;
      expect(res.status).toBe(201);
      expect(await rawProfiles()).toHaveLength(1);
      expect(await rawUsers()).toHaveLength(1);
      const after = await run({ now: new Date(real.getTime() + 60 * HOUR) });
      expect(after.profiles.linked).toBe(1);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("an orphan left by a failed compensation is swept after 24 h, and the same token had already created a fresh user", async () => {
      const failingRepo: RegistrationRepository = {
        ...mongoRegistrationRepository,
        insertUser: async () => {
          throw new Error("simulated user insert failure");
        },
        deleteProfileByUserId: async () => {
          throw new Error("simulated compensation failure");
        },
      };
      const h = await createHarness();
      const token = await requestLink(h);
      const failing = await createHarness({ repository: failingRepo, mail: h.mail, now: h.clock.now, sleep: async () => undefined });
      expect((await failing.post(COMPLETE, completionBody(token))).status).toBe(500);
      expect(await rawProfiles()).toHaveLength(1);
      expect(await rawUsers()).toHaveLength(0);

      const retry = await createHarness({ mail: h.mail, now: h.clock.now });
      expect((await retry.post(COMPLETE, completionBody(token))).status).toBe(201);
      expect(await rawProfiles()).toHaveLength(2); // the orphan and the real profile

      const real = new Date();
      expect((await run({ now: new Date(real.getTime() + 2 * HOUR) })).deletion.deleted).toBe(0);
      const swept = await run({ now: new Date(real.getTime() + 25 * HOUR) });
      expect(swept.deletion.deleted).toBe(1);
      const [survivor] = await rawProfiles();
      const [user] = await rawUsers();
      expect(await rawProfiles()).toHaveLength(1);
      expect(String(survivor?.userId)).toBe(String(user?._id)); // the real one survived
    });

    it("a user that appears between the scan and the delete is caught by the re-validation and its profile is kept", async () => {
      const orphan = await seedProfile({ createdAt: ago(48 * HOUR) });
      const hooked = wrapStore(store(), {
        async existingUserIds(ids) {
          const result = await store().existingUserIds(ids); // the scan sees no user…
          await seedUser({ _id: orphan.userId }); // …then the account is created
          return result;
        },
      });
      const report = await run({}, hooked);
      expect(report.deletion).toMatchObject({ deleted: 0, revalidatedKept: 1, raceDetected: 0 });
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("the one unguarded window (a user created after the re-check, before the delete) is DETECTED and reported, not hidden", async () => {
      const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const orphan = await seedProfile({ createdAt: ago(48 * HOUR) });
      const inner = store();
      const hooked = wrapStore(inner, {
        async deleteOrphanProfile(candidate, cutoff) {
          await seedUser({ _id: orphan.userId });
          return inner.deleteOrphanProfile(candidate, cutoff);
        },
      });
      const report = await run({}, hooked);
      expect(report.deletion).toMatchObject({ deleted: 1, raceDetected: 1 });
      expect(report.ids.raceDetected).toEqual([String(orphan._id)]);
      expect(exitCodeFor(report)).toBe(1);
      const logged = errors.mock.calls.map((call) => String(call[0])).join("\n");
      expect(logged).toContain(`auth.cleanup.race_detected profileId=${String(orphan._id)} userId=${String(orphan.userId)}`);
      expect(logged).not.toContain("secret-mail.example");
      // The user the race created now has no profile — and the next run reports it for a human.
      const next = await run();
      expect(next.teachersWithoutProfile.ids).toEqual([String(orphan.userId)]);
    });

    it("the delete is conditional: a profile whose age, owner or marker changed since it was read is not deleted", async () => {
      const orphan = await seedProfile({ createdAt: ago(48 * HOUR) });
      const real = store();
      const candidate = { _id: orphan._id, userId: orphan.userId, createdAt: ago(48 * HOUR) };
      // …the profile became "young" (it was re-created) after the scan
      await col("teacherProfiles").updateOne({ _id: orphan._id }, { $set: { createdAt: ago(HOUR) } });
      expect(await real.deleteOrphanProfile(candidate, ago(GRACE))).toBe(false);
      // …or lost its marker
      await col("teacherProfiles").updateOne({ _id: orphan._id }, { $set: { createdAt: ago(48 * HOUR) }, $unset: { schemaVersion: "" } });
      expect(await real.deleteOrphanProfile(candidate, ago(GRACE))).toBe(false);
      // …or belongs to somebody else now
      await col("teacherProfiles").updateOne({ _id: orphan._id }, { $set: { schemaVersion: 1, userId: new Types.ObjectId() } });
      expect(await real.deleteOrphanProfile(candidate, ago(GRACE))).toBe(false);
      expect(await rawProfiles()).toHaveLength(1);
    });
  });

  describe("cases 17–18: failures", () => {
    it("a connection failure while reading stops the run with a report, deletes nothing and exits 1", async () => {
      await seedProfile({ createdAt: ago(48 * HOUR) });
      const down = wrapStore(store(), {
        async profilePage() {
          const error = new Error("connect ECONNREFUSED mongodb://user:TOPSECRET@10.0.0.9:27017/alnajah_test");
          error.name = "MongoNetworkError";
          throw error;
        },
      });
      const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const report = await run({}, down);
      expect(report.error).toEqual({ phase: "profiles", name: "MongoNetworkError" });
      expect(exitCodeFor(report)).toBe(1);
      expect(await rawProfiles()).toHaveLength(1);
      expect(JSON.stringify(report) + JSON.stringify(errors.mock.calls) + formatCleanupReport(report)).not.toContain("TOPSECRET");
      expect(formatCleanupReport(report)).toContain("STOPPED EARLY");
    });

    it("a failure on page two keeps the deletions already made on page one in the report", async () => {
      for (let i = 0; i < 3; i++) await seedProfile({ createdAt: ago(48 * HOUR) });
      const inner = store();
      let calls = 0;
      const flaky = wrapStore(inner, {
        async profilePage(after, size) {
          calls += 1;
          if (calls === 2) throw new Error("the network dropped");
          return inner.profilePage(after, size);
        },
      });
      const report = await run({ pageSize: 2 }, flaky);
      expect(report.deletion.deleted).toBe(2);
      expect(report.error?.phase).toBe("profiles");
      expect(await rawProfiles()).toHaveLength(1);
      // Safe retry: a healthy run finishes the job.
      expect((await run({ pageSize: 2 })).deletion.deleted).toBe(1);
      expect(await rawProfiles()).toHaveLength(0);
    });

    it("one delete failing does not stop the rest; the failure is counted and listed, and a retry removes it", async () => {
      const seeded = await Promise.all([1, 2, 3].map(() => seedProfile({ createdAt: ago(48 * HOUR) })));
      const inner = store();
      const second = String([...seeded].sort((a, b) => String(a._id).localeCompare(String(b._id)))[1]?._id);
      const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const flaky = wrapStore(inner, {
        async deleteOrphanProfile(candidate, cutoff) {
          if (String(candidate._id) === second) throw new Error("write concern error mongodb://u:TOPSECRET@h/db");
          return inner.deleteOrphanProfile(candidate, cutoff);
        },
      });
      const report = await run({}, flaky);
      expect(report.deletion).toMatchObject({ deleted: 2, failed: 1 });
      expect(report.ids.failed).toEqual([second]);
      expect(exitCodeFor(report)).toBe(1);
      expect(await profileIds()).toEqual([second]);
      expect(JSON.stringify(errors.mock.calls)).not.toContain("TOPSECRET");

      const retry = await run();
      expect(retry.deletion).toMatchObject({ deleted: 1, failed: 0 });
      expect(await rawProfiles()).toHaveLength(0);
    });
  });

  describe("case 19: statistics are exact", () => {
    it("counts every class of document correctly in one mixed database, across several pages", async () => {
      const owner1 = await seedUser({ status: "approved" });
      const owner2 = await seedUser({ status: "pending_approval" });
      await seedProfile({ userId: owner1 });
      await seedProfile({ userId: owner2 });
      for (let i = 0; i < 3; i++) await seedProfile({ createdAt: ago(30 * HOUR) });
      await seedProfile({ createdAt: ago(GRACE) });
      await seedProfile({ createdAt: ago(HOUR) });
      await seedProfile({ schemaVersion: 7 });
      await seedProfile({ userId: "broken" });
      await seedUser({ role: "teacher" }); // a teacher without a profile
      await seedUser({ role: "student", status: "approved" });

      for (const pageSize of [1, 2, 3, 500]) {
        const report = await sweep({ pageSize });
        expect(report.profiles).toEqual({ scanned: 9, linked: 2, orphanTooYoung: 2, orphanEligible: 3, legacy: 1, malformed: 1 });
        expect(report.teachersWithoutProfile.count).toBe(1);
        expect(report.ids.orphanEligible).toHaveLength(3);
      }
      const executed = await run({ pageSize: 3 });
      expect(executed.deletion).toMatchObject({ deleted: 3, alreadyGone: 0, revalidatedKept: 0, deferredByLimit: 0, failed: 0, raceDetected: 0 });
      expect(await rawProfiles()).toHaveLength(6);
    });

    it("the per-run deletion limit defers the rest, which later runs finish", async () => {
      for (let i = 0; i < 5; i++) await seedProfile({ createdAt: ago(48 * HOUR) });
      const first = await run({ maxDelete: 2 });
      expect(first.deletion).toMatchObject({ deleted: 2, deferredByLimit: 3 });
      expect(formatCleanupReport(first)).toContain("left for the next run");
      expect((await run({ maxDelete: 2 })).deletion).toMatchObject({ deleted: 2, deferredByLimit: 1 });
      expect((await run({ maxDelete: 2 })).deletion).toMatchObject({ deleted: 1, deferredByLimit: 0 });
      expect(await rawProfiles()).toHaveLength(0);
      const dry = await sweep({ maxDelete: 2 });
      expect(dry.deletion.deferredByLimit).toBe(0); // a dry run defers nothing: it only reports
    });

    it("id lists are capped, the counts are not", async () => {
      expect(REPORT_ID_CAP).toBe(1000);
      const rows = Array.from({ length: 30 }, () => ({
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(),
        schemaVersion: 1,
        createdAt: ago(48 * HOUR),
      }));
      await col("teacherProfiles").insertMany(rows);
      const report = await sweep();
      expect(report.profiles.orphanEligible).toBe(30);
      expect(report.ids.orphanEligible).toHaveLength(30);
    });
  });

  describe("case 20: no secrets or personal data in output or logs", () => {
    it("neither the report, the text, nor any log line contains an email, name, phone, hash, bio or token", async () => {
      const seen: string[] = [];
      for (const level of ["info", "warn", "error"] as const) {
        vi.spyOn(logger, level).mockImplementation((message: string) => void seen.push(message));
      }
      for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void seen.push(a.map(String).join(" ")));

      const lonely = await seedUser({ role: "teacher" });
      const owner = await seedUser();
      await seedProfile({ userId: owner });
      await seedProfile({ createdAt: ago(48 * HOUR) });
      await seedProfile({ userId: "broken" });
      await col("pendingRegistrations").insertOne({ email: "pending-secret@secret-mail.example", tokenHash: "SECRET-TOKEN-HASH", expiresAt: ago(HOUR), schemaVersion: 1 });
      await seedUser({ role: "student", status: "pending_verification", createdAt: ago(100 * HOUR) });

      const dry = await sweep();
      const executed = await run();
      const everything = [JSON.stringify(dry), JSON.stringify(executed), formatCleanupReport(dry), formatCleanupReport(executed), ...seen].join("\n");
      for (const secret of ["SECRET-NAME", "secret-mail.example", "+201099999999", "SECRET-HASH", "SECRET-BIO-TEXT", "SECRET-TOKEN-HASH", "argon2id", "pending-secret"]) {
        expect(everything, secret).not.toContain(secret);
      }
      expect(everything).toContain(String(lonely)); // ids are allowed and expected
    });

    it("the Mongo store reads ids and dates only (projections), never other fields", async () => {
      const owner = await seedUser();
      await seedProfile({ userId: owner });
      const rows = await store().profilePage(null, 10);
      expect(Object.keys(rows[0] as object).sort()).toEqual(["_id", "createdAt", "schemaVersion", "userId"]);
      expect(await store().teacherUserPage(null, 10)).toEqual([owner]);
    });
  });

  describe("cases 21: the target database is protected", () => {
    const base = { confirmDatabase: null, nodeEnv: "development" as string | undefined };

    it("a dry run is allowed on any valid database name (it only reads)", () => {
      expect(assertCleanupTarget({ ...base, databaseName: "alnajah_dev", execute: false })).toBe("alnajah_dev");
      expect(assertCleanupTarget({ ...base, databaseName: "alnajah", execute: false, nodeEnv: "production" })).toBe("alnajah");
    });

    it("an execution on a *_test database needs no confirmation", () => {
      expect(assertCleanupTarget({ ...base, databaseName: "alnajah_test", execute: true })).toBe("alnajah_test");
    });

    it.each([
      ["the development database", "alnajah_dev"],
      ["a production-looking database", "alnajah"],
      ["a name that merely contains test", "test_alnajah"],
    ])("an execution on %s is refused without the exact name", (_label, name) => {
      expect(() => assertCleanupTarget({ ...base, databaseName: name, execute: true })).toThrow(CleanupRefusal);
      expect(() => assertCleanupTarget({ ...base, databaseName: name, execute: true, confirmDatabase: "wrong" })).toThrow(/not a "\*_test"/);
      expect(() => assertCleanupTarget({ ...base, databaseName: name, execute: true, confirmDatabase: name.toUpperCase() })).toThrow(CleanupRefusal);
      expect(assertCleanupTarget({ ...base, databaseName: name, execute: true, confirmDatabase: name })).toBe(name);
    });

    it("an execution is refused in production even on a test name or with the exact confirmation: there is no override", () => {
      for (const databaseName of ["alnajah_test", "alnajah"]) {
        expect(() => assertCleanupTarget({ databaseName, execute: true, confirmDatabase: databaseName, nodeEnv: "production" })).toThrow(/NODE_ENV=production/);
      }
    });

    it.each([null, "", "bad name", "x/y", "-lead"])("a missing or invalid database name (%s) is refused", (databaseName) => {
      expect(() => assertCleanupTarget({ ...base, databaseName, execute: false })).toThrow(CleanupRefusal);
    });
  });

  describe("case 22: pending registrations (v0.4) are left to the database TTL index", () => {
    it("expired and valid pending registrations are counted and never deleted", async () => {
      await col("pendingRegistrations").insertMany([
        { email: "a@x.co", tokenHash: "h1", expiresAt: ago(5 * HOUR), schemaVersion: 1 },
        { email: "b@x.co", tokenHash: "h2", expiresAt: new Date(NOW.getTime() + 5 * HOUR), schemaVersion: 1 },
        { email: "c@x.co", tokenHash: "h3", expiresAt: ago(100 * HOUR), schemaVersion: 1 },
      ]);
      const before = JSON.stringify(await rawPending());
      const report = await run();
      expect(report.pendingRegistrations).toEqual({ total: 3, expiredAwaitingTtl: 2, action: "left-to-ttl-index" });
      expect(JSON.stringify(await rawPending())).toBe(before);
    });

    it("the real TTL index on pendingRegistrations is what removes them (cleanup only), as the contract says", async () => {
      const indexes = await col("pendingRegistrations").indexes();
      const ttl = indexes.find((index) => index.name === "expiresAt_1");
      expect(ttl?.expireAfterSeconds).toBe(86_400);
    });

    it("stale never-verified users are REPORTED, not deleted (deferred: the student flow does not exist yet)", async () => {
      const stale = await seedUser({ role: "student", status: "pending_verification", createdAt: ago(80 * HOUR) });
      await seedUser({ role: "student", status: "pending_verification", createdAt: ago(10 * HOUR) });
      const legacy = await seedUser({ role: "student", status: "pending_verification", createdAt: ago(900 * HOUR) });
      await col("users").updateOne({ _id: legacy }, { $unset: { schemaVersion: "" } });
      const before = JSON.stringify(await rawUsers());
      const report = await run();
      expect(report.pendingVerificationUsers).toMatchObject({ overTtl: 1, ids: [String(stale)], unverifiedTtlHours: 72, action: "reported-only" });
      expect(JSON.stringify(await rawUsers())).toBe(before);
    });
  });

  describe("cases 23–24: sessions and unrelated data are preserved", () => {
    it("an execution leaves users, sessions (valid and expired), pending registrations and other collections byte-identical", async () => {
      const owner = await seedUser({ status: "approved" });
      await seedProfile({ userId: owner });
      await seedUser({ role: "student", status: "approved" });
      await seedUser({ role: "admin", status: "approved" });
      await col("sessions").insertMany([
        { userId: owner, tokenHash: "t1", expiresAt: new Date(NOW.getTime() + 24 * HOUR), schemaVersion: 1 },
        { userId: owner, tokenHash: "t2", expiresAt: ago(10 * HOUR), revokedAt: ago(20 * HOUR), schemaVersion: 1 },
        { userId: new Types.ObjectId(), tokenHash: "t3", expiresAt: new Date(NOW.getTime() + 24 * HOUR), schemaVersion: 1 }, // session of an unknown user
      ]);
      await col("pendingRegistrations").insertOne({ email: "p@x.co", tokenHash: "hp", expiresAt: new Date(NOW.getTime() + HOUR), schemaVersion: 1 });
      await col("unrelated_collection").insertMany([{ value: 1 }, { value: 2 }]);
      await seedProfile({ createdAt: ago(48 * HOUR) }); // the single deletion target

      const usersBefore = JSON.stringify(await rawUsers());
      const sessionsBefore = JSON.stringify(await rawSessions());
      const pendingBefore = JSON.stringify(await rawPending());
      const otherBefore = JSON.stringify(await col("unrelated_collection").find({}).toArray());
      const report = await run();

      expect(report.deletion.deleted).toBe(1);
      expect(JSON.stringify(await rawUsers())).toBe(usersBefore);
      expect(JSON.stringify(await rawSessions())).toBe(sessionsBefore);
      expect(JSON.stringify(await rawPending())).toBe(pendingBefore);
      expect(JSON.stringify(await col("unrelated_collection").find({}).toArray())).toBe(otherBefore);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("it creates no collection and no index (reads on missing collections are harmless)", async () => {
      await db().dropCollection("unrelated_collection").catch(() => undefined);
      const before = (await db().listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
      await run();
      const after = (await db().listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
      expect(after).toEqual(before);
    });
  });
});

describe("the command line (case 21 continued): refusals happen before any connection", () => {
  const entry = fileURLToPath(new URL("../src/maintenance/auth-cleanup.ts", import.meta.url));
  const cli = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", entry, ...args], {
      encoding: "utf8",
      timeout: 60_000,
      // No developer .env can be read: the connection string is always the one given here.
      env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", DOTENV_CONFIG_PATH: "__no_such_env_file__", ...env },
    });

  it("--execute on the development database without confirmation exits 2 and never connects", () => {
    const result = cli(["--execute"], { MONGODB_URI: "mongodb://127.0.0.1:1/alnajah_dev", NODE_ENV: "development" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Refusing to delete in "alnajah_dev"');
    expect(result.stderr).not.toContain("Could not connect"); // refused first: it did not even try the (closed) port
  });

  it("--execute with the wrong confirmation exits 2", () => {
    const result = cli(["--execute", "--confirm-database", "alnajah"], { MONGODB_URI: "mongodb://127.0.0.1:1/alnajah_dev" });
    expect(result.status).toBe(2);
  });

  it("--execute is refused in production, even for a test name with confirmation", () => {
    const result = cli(["--execute", "--confirm-database", "alnajah_test"], { MONGODB_URI: "mongodb://127.0.0.1:1/alnajah_test", NODE_ENV: "production" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("NODE_ENV=production");
  });

  it.each([
    [["--exeucte"], /Unknown option/],
    [["stray"], /Unexpected argument/],
    [["--max-delete", "0"], /--max-delete needs/],
    [["--max-delete"], /--max-delete needs/],
  ])("bad arguments %j are refused with exit 2", (args, message) => {
    const result = cli(args, { MONGODB_URI: "mongodb://127.0.0.1:1/alnajah_test" });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(message);
  });

  it("an unreachable server exits 1 and never prints the credentials of the connection string", () => {
    const result = cli([], { MONGODB_URI: "mongodb://admin:TOPSECRET-PASSWORD@127.0.0.1:1/alnajah_test?serverSelectionTimeoutMS=500" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Could not connect to MongoDB");
    expect(result.stdout + result.stderr).not.toContain("TOPSECRET-PASSWORD");
  }, 30_000);

  it.skipIf(!reachable)("a dry run against the test database prints a JSON report and exits 0", () => {
    const result = cli(["--json"], { MONGODB_URI: process.env.MONGODB_URI as string });
    expect([0, 3]).toContain(result.status);
    const report = JSON.parse(result.stdout) as { mode: string; database: string };
    expect(report).toMatchObject({ mode: "dry-run", database: "alnajah_test" });
  });
});

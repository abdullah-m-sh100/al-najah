import { Types } from "mongoose";

import type { InspectableDb, RawIndex } from "../../maintenance/readonly-db.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { MEMBERSHIP_COLLECTION } from "../memberships/membership.constants.js";
import { describeDedupeIndexProblem } from "./audit-index-guard.js";
import { AUDIT_DEDUPE_INDEX } from "./audit-indexes.js";
import { AUDIT_COLLECTION, AUDIT_REPAIR_WINDOW_MS } from "./audit.constants.js";

/**
 * The read-only consistency check of student status transitions against their audit events (Sprint 4.5 P2-D; P2 contract
 * section 12, owner decisions D-P2-3, A-7, A-8, A-10, J-1, J-3, J-4, O-5, O-7 and the six review refinements).
 *
 * READ ONLY BY CONSTRUCTION. Every query goes through `InspectableDb` (maintenance/readonly-db.ts): `aggregate` with the
 * allow-listed stages only (checked by `assertReadOnlyPipeline`), `indexes` and `count`. Nothing here can insert, change or
 * remove a document, create a collection or build an index. It never repairs, never creates an event, never guesses.
 *
 * WHAT IT CAN AND CANNOT SEE (A-8). A user document holds the CURRENT status and the stamp of its LAST change only, so the
 * check reconciles each student's latest transition with the log. An earlier transition whose event is missing leaves no
 * trace in the current state and cannot be detected. "No confirmed anomaly" therefore never means "the history is complete".
 * The coverage start is the operator's documented input (`--since`), never inferred from the log, and teacher events are not
 * used at all.
 *
 * ORDER OF TRANSITIONS. The stamp of a transition is the suffix of its key (`<action>:<studentId>:<statusChangedAt ms>`),
 * which P2-B writes equal to the stored `statusChangedAt` and strictly increasing per student. That stamp, not the write
 * time `at` of the event (a repaired event is written later than the transition it records), orders a student's events.
 */

export const STUDENT_AUDIT_CHECK = {
  tool: "students:audit-check",
  reportVersion: 1,
  defaultMax: 1000,
  maxMax: 10_000,
  batchSize: 500,
  idsInText: 50,
} as const;

const ACTIONS = { suspended: "student.suspended", approved: "student.reactivated" } as const;
type StudentAction = (typeof ACTIONS)[keyof typeof ACTIONS];
const OTHER: Record<StudentAction, StudentAction> = { "student.suspended": "student.reactivated", "student.reactivated": "student.suspended" };
const TRANSITION: Record<StudentAction, { before: string; after: string }> = {
  "student.suspended": { before: "approved", after: "suspended" },
  "student.reactivated": { before: "suspended", after: "approved" },
};

// ------------------------------------------------------------------------------------------------------------ arguments

/**
 * A strict UTC instant (O-5): `YYYY-MM-DDTHH:mm:ssZ` or `YYYY-MM-DDTHH:mm:ss.sssZ`. The same pattern the audit schema uses for
 * `meta.transitionAt` (kept identical here; that schema's constant is not exported).
 */
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

export type CoverageStartProblem = "missing" | "invalid_format" | "invalid_calendar" | "future";

/**
 * Validates `--since`: the exact format, then a calendar round trip (the instant printed back must be the text given, so
 * `2031-02-30T00:00:00Z` is refused whatever the parser would make of it), then not after `now` (J-3: refused, never clamped).
 */
export function parseCoverageStart(raw: string | undefined, now: Date): { ok: true; value: Date } | { ok: false; problem: CoverageStartProblem } {
  if (raw === undefined || raw === "") return { ok: false, problem: "missing" };
  if (!UTC_INSTANT.test(raw)) return { ok: false, problem: "invalid_format" };
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) return { ok: false, problem: "invalid_calendar" };
  const canonical = raw.length === 20 ? `${raw.slice(0, 19)}.000Z` : raw;
  if (new Date(ms).toISOString() !== canonical) return { ok: false, problem: "invalid_calendar" };
  if (ms > now.getTime()) return { ok: false, problem: "future" };
  return { ok: true, value: new Date(ms) };
}

/** `--max`: a plain integer 1-10000 (no sign, no leading zero, no decimal point). */
export function parseMax(raw: string | undefined): { ok: true; value: number } | { ok: false } {
  if (raw === undefined) return { ok: true, value: STUDENT_AUDIT_CHECK.defaultMax };
  if (!/^[1-9][0-9]{0,4}$/.test(raw)) return { ok: false };
  const value = Number(raw);
  return value >= 1 && value <= STUDENT_AUDIT_CHECK.maxMax ? { ok: true, value } : { ok: false };
}

export type CliOptions = { since: string | undefined; max: string | undefined; json: boolean };
export type CliProblem =
  | { kind: "write_option"; option: string }
  | { kind: "unknown_option"; option: string }
  | { kind: "repeated_option"; option: string }
  | { kind: "missing_value"; option: string }
  | { kind: "unexpected_argument" };

const WRITE_OPTIONS = new Set(["--execute", "--fix", "--repair"]);
const VALUE_OPTIONS = new Set(["--since", "--max"]);

/** The command line: `--since <instant> [--max <n>] [--json]`, also as `--since=<instant>`. Anything else is refused. */
export function parseCliArguments(argv: readonly string[]): { ok: true; options: CliOptions } | { ok: false; problem: CliProblem } {
  const seen = new Set<string>();
  const values: Record<string, string> = {};
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (!arg.startsWith("--")) return { ok: false, problem: { kind: "unexpected_argument" } };
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (WRITE_OPTIONS.has(name)) return { ok: false, problem: { kind: "write_option", option: name } };
    if (name !== "--json" && !VALUE_OPTIONS.has(name)) return { ok: false, problem: { kind: "unknown_option", option: name } };
    if (seen.has(name)) return { ok: false, problem: { kind: "repeated_option", option: name } };
    seen.add(name);
    if (name === "--json") {
      if (eq !== -1) return { ok: false, problem: { kind: "unexpected_argument" } };
      json = true;
      continue;
    }
    let value: string | undefined;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        i += 1;
      }
    }
    if (value === undefined || value === "") return { ok: false, problem: { kind: "missing_value", option: name } };
    values[name] = value;
  }
  return { ok: true, options: { since: values["--since"], max: values["--max"], json } };
}

// ------------------------------------------------------------------------------------------------------- classification

export const CLASSES = ["ok", "pre_coverage", "recent_pending_repair", "missing_event", "state_drift", "unclassified"] as const;
export type StudentAuditClass = (typeof CLASSES)[number];

export type UnclassifiedCause = "missing_stamp" | "invalid_stamp" | "future_stamp" | "malformed_event_key" | "changed_during_inspection";
export type DriftCause = "status_changed_outside_transition" | "event_mismatch" | "newer_event_than_state";

/** A student whose latest transition is checked: role student, schema 1, suspended, or approved with a stamp (reactivated). */
export interface Candidate {
  id: string;
  status: "suspended" | "approved";
  /** The stored `statusChangedAt` as read (anything: a non-date is reported, never trusted). */
  stamp: unknown;
}

/** One audit event found by key, reduced to what the comparison needs (never the reason, never the actor). */
export interface KeyedEvent {
  dedupeKey: string;
  action: string;
  targetType: string;
  targetId: string | null;
  before: string | null;
  after: string | null;
  repaired: boolean;
  transitionAt: string | null;
}

/** The audit evidence of ONE student. */
export interface StudentEvidence {
  /** Events by key, for the keys of the stored stamp (both actions). */
  byKey: ReadonlyMap<string, KeyedEvent>;
  /** The latest transition stamp among the student's well-formed student events, or `null` when there is none. */
  latestStamp: number | null;
  /** How many student events of this student have a key that does not name this student, its action and a stamp. */
  malformed: number;
}

export type Classification =
  | { class: "ok" | "pre_coverage" | "recent_pending_repair" | "missing_event" }
  | { class: "state_drift"; cause: DriftCause }
  | { class: "unclassified"; cause: UnclassifiedCause };

const validStamp = (value: unknown): value is Date => value instanceof Date && !Number.isNaN(value.getTime());
export const actionOf = (status: Candidate["status"]): StudentAction => ACTIONS[status];
export const keyOf = (action: StudentAction, studentId: string, stampMs: number): string => `${action}:${studentId}:${stampMs}`;

/** The stored event under the expected key must describe exactly this transition of this student. */
function describesTransition(event: KeyedEvent, studentId: string, action: StudentAction, stampMs: number): boolean {
  const expected = TRANSITION[action];
  if (event.action !== action || event.targetType !== "student" || event.targetId !== studentId) return false;
  if (event.before !== expected.before || event.after !== expected.after) return false;
  if (event.repaired && event.transitionAt !== new Date(stampMs).toISOString()) return false;
  return true;
}

/**
 * The reviewed precedence (O-7): the first rule that applies decides.
 *   1 unclassified   no / invalid / future stamp, or a malformed key among the student's events
 *   2 pre_coverage   the stamp is before the coverage start
 *   3 state_drift    the expected event is absent but the OTHER action holds this stamp (status changed outside a transition)
 *   4 recent_pending_repair   the expected event is absent and the transition is at most 10 minutes old (a warning only)
 *   5 missing_event  the expected event is absent and the transition is older than that
 *   6 state_drift    the expected event exists but does not describe this transition, or a later transition was recorded
 *   7 ok
 */
export function classify(candidate: Candidate, evidence: StudentEvidence, since: Date, now: Date): Classification {
  const stamp = candidate.stamp;
  if (stamp === null || stamp === undefined) return { class: "unclassified", cause: "missing_stamp" };
  if (!validStamp(stamp)) return { class: "unclassified", cause: "invalid_stamp" };
  const ms = stamp.getTime();
  if (ms > now.getTime()) return { class: "unclassified", cause: "future_stamp" };
  if (evidence.malformed > 0) return { class: "unclassified", cause: "malformed_event_key" };
  if (ms < since.getTime()) return { class: "pre_coverage" };

  const action = actionOf(candidate.status);
  const expected = evidence.byKey.get(keyOf(action, candidate.id, ms));
  if (!expected) {
    if (evidence.byKey.has(keyOf(OTHER[action], candidate.id, ms))) return { class: "state_drift", cause: "status_changed_outside_transition" };
    return now.getTime() - ms <= AUDIT_REPAIR_WINDOW_MS ? { class: "recent_pending_repair" } : { class: "missing_event" };
  }
  if (!describesTransition(expected, candidate.id, action, ms)) return { class: "state_drift", cause: "event_mismatch" };
  if (evidence.latestStamp !== null && evidence.latestStamp > ms) return { class: "state_drift", cause: "newer_event_than_state" };
  return { class: "ok" };
}

// -------------------------------------------------------------------------------------------------------- the inspection

export type InspectionFailure = "audit_index_missing" | "audit_index_invalid" | "inspection_failed";

export interface StudentAuditReport {
  tool: string;
  reportVersion: number;
  database: string;
  generatedAt: string;
  coverageStart: string;
  coverageStartSource: "operator_input";
  repairWindowMs: number;
  auditIndex: { name: string; verified: true };
  scope: {
    max: number;
    candidatesScanned: number;
    candidatesTruncated: boolean;
    membershipStudentsScanned: number;
    membershipStudentsTruncated: boolean;
    recheckedSuspects: number;
  };
  incomplete: boolean;
  counts: Record<StudentAuditClass, number>;
  anomalies: { missing_event: string[]; state_drift: Array<{ studentId: string; cause: DriftCause }> };
  warnings: { recent_pending_repair: string[]; unclassified: Array<{ studentId: string; cause: UnclassifiedCause }> };
  integrity: { orphan_membership: Array<{ studentId: string; memberships: number }> };
  anomalyCount: number;
  result: "anomalies_found" | "inconclusive" | "no_confirmed_anomaly_in_scope";
  exitCode: 0 | 1 | 2;
  limitations: string[];
}

export type InspectionOutcome = { ok: true; report: StudentAuditReport } | { ok: false; database: string; failure: InspectionFailure; detail: string };

const STUDENT_FILTER = { role: "student", schemaVersion: SCHEMA_VERSION } as const;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The latest transition stamp per student, and the malformed keys, computed IN the pipeline from the keys (not from `at`). */
function latestPipeline(ids: Types.ObjectId[]): Record<string, unknown>[] {
  const parts = { $split: ["$dedupeKey", ":"] };
  const wellFormed = {
    $and: [
      { $regexMatch: { input: "$dedupeKey", regex: "^student\\.(suspended|reactivated):[0-9a-f]{24}:[0-9]{10,16}$" } },
      { $eq: [{ $arrayElemAt: [parts, 0] }, "$action"] },
      { $eq: [{ $arrayElemAt: [parts, 1] }, { $toString: "$targetId" }] },
    ],
  };
  return [
    { $match: { targetType: "student", targetId: { $in: ids }, action: { $in: ["student.suspended", "student.reactivated"] } } },
    { $project: { targetId: 1, dedupeKey: 1, action: 1 } },
    { $addFields: { wellFormed } },
    { $addFields: { stamp: { $cond: ["$wellFormed", { $convert: { input: { $arrayElemAt: [parts, 2] }, to: "long", onError: null, onNull: null } }, null] } } },
    { $group: { _id: "$targetId", latestStamp: { $max: "$stamp" }, malformed: { $sum: { $cond: ["$wellFormed", 0, 1] } } } },
  ];
}

type Row = Record<string, unknown>;
const idText = (value: unknown): string => (value instanceof Types.ObjectId ? value.toString() : String(value));

async function readCandidates(db: InspectableDb, filterIds: Types.ObjectId[] | null, limit: number): Promise<Candidate[]> {
  const match: Record<string, unknown> = {
    ...STUDENT_FILTER,
    $or: [{ status: "suspended" }, { status: "approved", statusChangedAt: { $ne: null } }],
  };
  if (filterIds) match._id = { $in: filterIds };
  const rows = await db.aggregate("users", [{ $match: match }, { $sort: { _id: 1 } }, { $limit: limit }, { $project: { status: 1, statusChangedAt: 1 } }]);
  return rows.map((row) => ({ id: idText(row._id), status: row.status as Candidate["status"], stamp: row.statusChangedAt }));
}

async function readEvidence(db: InspectableDb, candidates: readonly Candidate[]): Promise<Map<string, StudentEvidence>> {
  const evidence = new Map<string, { byKey: Map<string, KeyedEvent>; latestStamp: number | null; malformed: number }>();
  for (const candidate of candidates) evidence.set(candidate.id, { byKey: new Map(), latestStamp: null, malformed: 0 });

  for (const batch of chunks(candidates, STUDENT_AUDIT_CHECK.batchSize)) {
    const keys = batch.flatMap((c) => (validStamp(c.stamp) ? [keyOf("student.suspended", c.id, c.stamp.getTime()), keyOf("student.reactivated", c.id, c.stamp.getTime())] : []));
    if (keys.length > 0) {
      const rows = await db.aggregate(AUDIT_COLLECTION, [
        { $match: { dedupeKey: { $in: keys } } },
        { $project: { dedupeKey: 1, action: 1, targetType: 1, targetId: 1, "before.status": 1, "after.status": 1, "meta.repaired": 1, "meta.transitionAt": 1 } },
      ]);
      for (const row of rows) {
        const key = String(row.dedupeKey);
        const owner = key.split(":")[1] ?? "";
        const slot = evidence.get(owner);
        if (!slot) continue;
        const meta = (row.meta ?? {}) as Row;
        slot.byKey.set(key, {
          dedupeKey: key,
          action: String(row.action),
          targetType: String(row.targetType),
          targetId: row.targetId === null || row.targetId === undefined ? null : idText(row.targetId),
          before: ((row.before ?? null) as Row | null)?.status === undefined ? null : String(((row.before ?? {}) as Row).status),
          after: ((row.after ?? null) as Row | null)?.status === undefined ? null : String(((row.after ?? {}) as Row).status),
          repaired: meta.repaired === true,
          transitionAt: typeof meta.transitionAt === "string" ? meta.transitionAt : null,
        });
      }
    }
    const latest = await db.aggregate(AUDIT_COLLECTION, latestPipeline(batch.map((c) => new Types.ObjectId(c.id))));
    for (const row of latest) {
      const slot = evidence.get(idText(row._id));
      if (!slot) continue;
      slot.latestStamp = row.latestStamp === null || row.latestStamp === undefined ? null : Number(row.latestStamp);
      slot.malformed = Number(row.malformed ?? 0);
    }
  }
  return evidence;
}

async function readMembershipStudents(db: InspectableDb, limit: number): Promise<Array<{ id: string; memberships: number }>> {
  const rows = await db.aggregate(MEMBERSHIP_COLLECTION, [
    { $match: { studentId: { $type: "objectId" } } },
    { $group: { _id: "$studentId", memberships: { $sum: 1 } } },
    { $sort: { _id: 1 } },
    { $limit: limit },
  ]);
  return rows.map((row) => ({ id: idText(row._id), memberships: Number(row.memberships) }));
}

async function existingStudents(db: InspectableDb, ids: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const batch of chunks(ids, STUDENT_AUDIT_CHECK.batchSize)) {
    const rows = await db.aggregate("users", [{ $match: { _id: { $in: batch.map((id) => new Types.ObjectId(id)) }, ...STUDENT_FILTER } }, { $project: { _id: 1 } }]);
    for (const row of rows) found.add(idText(row._id));
  }
  return found;
}

const sameRead = (a: Candidate, b: Candidate | undefined): boolean =>
  b !== undefined && a.status === b.status && (validStamp(a.stamp) && validStamp(b.stamp) ? a.stamp.getTime() === b.stamp.getTime() : a.stamp === b.stamp);
const sameClass = (a: Classification, b: Classification): boolean =>
  a.class === b.class && ("cause" in a ? a.cause : null) === ("cause" in b ? b.cause : null);

/**
 * Reads, classifies and reports. Fails BEFORE any classification when the unique key index IDX-04 is not exactly right:
 * without it the log cannot be trusted to hold one event per transition.
 *
 * Concurrent activity: a suspected anomaly (missing_event, state_drift) is read again (the student and its evidence). If the
 * student changed between the two reads, or the second read disagrees with the first, the result is `unclassified`
 * (`changed_during_inspection`), never a confirmed anomaly. Orphans are confirmed by a second lookup as well.
 */
export async function inspectStudentAudit(db: InspectableDb, options: { since: Date; max: number; now: Date }): Promise<InspectionOutcome> {
  const database = db.databaseName;
  let indexes: RawIndex[];
  try {
    indexes = await db.indexes(AUDIT_COLLECTION);
  } catch (error) {
    // An absent collection has no index (MongoDB "ns does not exist").
    if (typeof error === "object" && error !== null && (error as { code?: number }).code === 26) indexes = [];
    else return { ok: false, database, failure: "inspection_failed", detail: error instanceof Error ? error.name : "unknown" };
  }
  const problem = describeDedupeIndexProblem(indexes);
  if (problem === "missing") return { ok: false, database, failure: "audit_index_missing", detail: problem };
  if (problem !== null) return { ok: false, database, failure: "audit_index_invalid", detail: problem };

  try {
    const { since, max, now } = options;
    const scanned = await readCandidates(db, null, max + 1);
    const candidatesTruncated = scanned.length > max;
    const candidates = candidatesTruncated ? scanned.slice(0, max) : scanned;
    const evidence = await readEvidence(db, candidates);

    const results = new Map<string, Classification>();
    for (const candidate of candidates) results.set(candidate.id, classify(candidate, evidence.get(candidate.id) as StudentEvidence, since, now));

    // A bounded second read of every suspect (at most `max`).
    const suspects = candidates.filter((c) => {
      const r = results.get(c.id) as Classification;
      return r.class === "missing_event" || r.class === "state_drift";
    });
    if (suspects.length > 0) {
      const again = new Map((await readCandidates(db, suspects.map((c) => new Types.ObjectId(c.id)), suspects.length)).map((c) => [c.id, c]));
      const againEvidence = await readEvidence(db, [...again.values()]);
      for (const suspect of suspects) {
        const reread = again.get(suspect.id);
        const first = results.get(suspect.id) as Classification;
        const second = reread ? classify(reread, againEvidence.get(reread.id) as StudentEvidence, since, now) : null;
        if (!reread || !sameRead(suspect, reread) || !second || !sameClass(first, second)) {
          results.set(suspect.id, { class: "unclassified", cause: "changed_during_inspection" });
        }
      }
    }

    // Orphans (J-1): distinct students referenced by memberships without a current student record; confirmed twice.
    const referenced = await readMembershipStudents(db, max + 1);
    const membershipStudentsTruncated = referenced.length > max;
    const inspected = membershipStudentsTruncated ? referenced.slice(0, max) : referenced;
    const present = await existingStudents(db, inspected.map((r) => r.id));
    let orphans = inspected.filter((r) => !present.has(r.id));
    if (orphans.length > 0) {
      const nowPresent = await existingStudents(db, orphans.map((r) => r.id));
      orphans = orphans.filter((r) => !nowPresent.has(r.id));
    }

    const counts = Object.fromEntries(CLASSES.map((name) => [name, 0])) as Record<StudentAuditClass, number>;
    const anomalies: StudentAuditReport["anomalies"] = { missing_event: [], state_drift: [] };
    const warnings: StudentAuditReport["warnings"] = { recent_pending_repair: [], unclassified: [] };
    for (const candidate of candidates) {
      const r = results.get(candidate.id) as Classification;
      counts[r.class] += 1;
      if (r.class === "missing_event") anomalies.missing_event.push(candidate.id);
      else if (r.class === "state_drift") anomalies.state_drift.push({ studentId: candidate.id, cause: r.cause });
      else if (r.class === "recent_pending_repair") warnings.recent_pending_repair.push(candidate.id);
      else if (r.class === "unclassified") warnings.unclassified.push({ studentId: candidate.id, cause: r.cause });
    }

    const incomplete = candidatesTruncated || membershipStudentsTruncated;
    const anomalyCount = anomalies.missing_event.length + anomalies.state_drift.length + orphans.length;
    const result: StudentAuditReport["result"] =
      anomalyCount > 0 ? "anomalies_found" : incomplete || counts.unclassified > 0 ? "inconclusive" : "no_confirmed_anomaly_in_scope";
    const exitCode: StudentAuditReport["exitCode"] = result === "anomalies_found" ? 1 : result === "inconclusive" ? 2 : 0;

    return {
      ok: true,
      report: {
        tool: STUDENT_AUDIT_CHECK.tool,
        reportVersion: STUDENT_AUDIT_CHECK.reportVersion,
        database,
        generatedAt: now.toISOString(),
        coverageStart: since.toISOString(),
        coverageStartSource: "operator_input",
        repairWindowMs: AUDIT_REPAIR_WINDOW_MS,
        auditIndex: { name: AUDIT_DEDUPE_INDEX, verified: true },
        scope: {
          max,
          candidatesScanned: candidates.length,
          candidatesTruncated,
          membershipStudentsScanned: inspected.length,
          membershipStudentsTruncated,
          recheckedSuspects: suspects.length,
        },
        incomplete,
        counts,
        anomalies,
        warnings,
        integrity: { orphan_membership: orphans.map((r) => ({ studentId: r.id, memberships: r.memberships })) },
        anomalyCount,
        result,
        exitCode,
        limitations: limitations(counts.pre_coverage),
      },
    };
  } catch (error) {
    return { ok: false, database, failure: "inspection_failed", detail: error instanceof Error ? error.name : "unknown" };
  }
}

/** Printed on EVERY run (A-10). */
export function limitations(preCoverage: number): string[] {
  return [
    "Only the latest transition of each student is reconciled with the audit log (current state and last status change).",
    "Earlier transitions whose events are missing cannot be detected: this is not a proof that the history is complete.",
    "Teacher approval and rejection events are not covered.",
    `Transitions before the coverage start are not checked (${preCoverage} excluded as pre_coverage).`,
    "The coverage start is operator input; the tool cannot verify that it is the approved value.",
    "recent_pending_repair is a warning: the event may still be written by a repair of the same admin, which this tool does not verify.",
  ];
}

// ---------------------------------------------------------------------------------------------------------------- output

const HEADLINE: Record<StudentAuditReport["result"], string> = {
  anomalies_found: "ANOMALIES FOUND",
  inconclusive: "INCONCLUSIVE: the inspection is incomplete or some students could not be classified",
  no_confirmed_anomaly_in_scope: "No confirmed anomaly within the inspected scope",
};

const firstIds = (ids: readonly string[]): string => {
  const shown = ids.slice(0, STUDENT_AUDIT_CHECK.idsInText).join(", ");
  return ids.length > STUDENT_AUDIT_CHECK.idsInText ? `${shown}, ... (${ids.length - STUDENT_AUDIT_CHECK.idsInText} more in --json)` : shown;
};

/** The human-readable report: identifiers and counts only. */
export function formatReport(report: StudentAuditReport): string {
  const lines = [
    HEADLINE[report.result],
    `Database: ${report.database}`,
    `Coverage start (operator input): ${report.coverageStart}`,
    `Generated at: ${report.generatedAt}   Repair window: ${report.repairWindowMs / 60_000} minutes   Audit index ${report.auditIndex.name}: verified`,
    `Scope: ${report.scope.candidatesScanned} student candidates${report.scope.candidatesTruncated ? " (TRUNCATED at --max)" : ""}, ${report.scope.membershipStudentsScanned} students referenced by memberships${report.scope.membershipStudentsTruncated ? " (TRUNCATED at --max)" : ""}`,
  ];
  if (report.incomplete) lines.push("The inspection is INCOMPLETE: raise --max to inspect every record.");
  lines.push(`Counts: ${CLASSES.map((name) => `${name}=${report.counts[name]}`).join("  ")}  orphan_membership=${report.integrity.orphan_membership.length}`);
  if (report.anomalies.missing_event.length) lines.push(`missing_event: ${firstIds(report.anomalies.missing_event)}`);
  if (report.anomalies.state_drift.length) lines.push(`state_drift: ${firstIds(report.anomalies.state_drift.map((d) => `${d.studentId} (${d.cause})`))}`);
  if (report.integrity.orphan_membership.length) lines.push(`orphan_membership: ${firstIds(report.integrity.orphan_membership.map((o) => `${o.studentId} (${o.memberships} memberships)`))}`);
  if (report.warnings.recent_pending_repair.length) lines.push(`WARNING recent_pending_repair (re-run after the repair window): ${firstIds(report.warnings.recent_pending_repair)}`);
  if (report.warnings.unclassified.length) lines.push(`WARNING unclassified: ${firstIds(report.warnings.unclassified.map((u) => `${u.studentId} (${u.cause})`))}`);
  lines.push("Limitations:", ...report.limitations.map((line) => `  - ${line}`), `Exit code: ${report.exitCode}`);
  return lines.join("\n");
}

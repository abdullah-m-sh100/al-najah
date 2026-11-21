import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readOnlyFromConnection, type InspectableDb } from "../src/maintenance/readonly-db.js";
import { AUDIT_REPAIR_WINDOW_MS } from "../src/modules/audit/audit.constants.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import {
  CLASSES,
  STUDENT_AUDIT_CHECK,
  classify,
  formatReport,
  inspectStudentAudit,
  parseCliArguments,
  parseCoverageStart,
  parseMax,
  type StudentAuditReport,
} from "../src/modules/audit/student-audit-consistency.js";
import { User } from "../src/modules/auth/models/index.js";
import { createUser } from "./helpers/auth-fixtures.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { assertTestDatabase, clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P2-D - `students:audit-check`, the read-only consistency check of student transitions against the audit log (P2
 * contract section 12; owner decisions J-1, J-3, J-4, O-5, O-7 and the review refinements). Data is written ONLY to
 * `alnajah_test`, by these fixtures; the tool itself writes nothing anywhere.
 */

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));
const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
const CLI = join(BACK, "src", "maintenance", "student-audit-check.ts");

const NOW = new Date("2031-06-01T12:00:00.000Z");
const SINCE = new Date("2031-05-01T00:00:00.000Z");
const MIN = 60_000;
const ago = (ms: number) => NOW.getTime() - ms;
/** Recognisable personal data and a private reason: none of them may appear in any output. */
const NAME = "اسم طالب سري";
const EMAIL_PART = "secret-student";
const REASON = "سبب داخلي سري 8812";

// ------------------------------------------------------------------------------------------------------------- pure parts
describe("arguments and the coverage start (no database)", () => {
  it("O-5: only an explicit UTC instant ending in Z is accepted, with a calendar round trip", () => {
    const now = new Date("2031-06-01T00:00:00Z");
    for (const ok of ["2031-05-01T00:00:00Z", "2031-05-01T10:20:30.123Z", "2024-02-29T00:00:00Z", "2031-06-01T00:00:00Z"]) {
      expect(parseCoverageStart(ok, now), ok).toMatchObject({ ok: true });
    }
    expect(parseCoverageStart("2031-05-01T10:20:30.123Z", now)).toEqual({ ok: true, value: new Date("2031-05-01T10:20:30.123Z") });
    const cases: Array<[string | undefined, string]> = [
      [undefined, "missing"],
      ["", "missing"],
      ["2031-05-01", "invalid_format"],
      ["2031-05-01T00:00:00", "invalid_format"],
      ["2031-05-01T00:00:00+00:00", "invalid_format"],
      ["2031-05-01T03:00:00+03:00", "invalid_format"],
      ["2031-05-01 00:00:00Z", "invalid_format"],
      ["2031-05-01T00:00Z", "invalid_format"],
      ["2031-05-01T00:00:00.1Z", "invalid_format"],
      ["2031-05-01T00:00:00z", "invalid_format"],
      [" 2031-05-01T00:00:00Z", "invalid_format"],
      ["May 1 2031", "invalid_format"],
      ["1938000000000", "invalid_format"],
      ["2031-02-30T00:00:00Z", "invalid_calendar"],
      ["2023-02-29T00:00:00Z", "invalid_calendar"],
      ["2031-13-01T00:00:00Z", "invalid_calendar"],
      ["2031-05-01T24:00:00Z", "invalid_calendar"],
      ["2031-05-01T23:59:60Z", "invalid_calendar"],
      ["2031-06-01T00:00:00.001Z", "future"],
      ["2040-01-01T00:00:00Z", "future"],
    ];
    for (const [raw, problem] of cases) expect(parseCoverageStart(raw, now), String(raw)).toEqual({ ok: false, problem });
  });

  it("J-4: --max is 1-10000 (default 1000); malformed numbers are refused", () => {
    expect(parseMax(undefined)).toEqual({ ok: true, value: 1000 });
    expect(parseMax("1")).toEqual({ ok: true, value: 1 });
    expect(parseMax("10000")).toEqual({ ok: true, value: 10000 });
    for (const bad of ["0", "10001", "-1", "01", "1.5", "1e3", " 5", "5 ", "abc", "", "99999"]) expect(parseMax(bad), bad).toEqual({ ok: false });
  });

  it("the command line: known options once, write options refused by name, nothing else", () => {
    expect(parseCliArguments(["--since", "2031-05-01T00:00:00Z", "--max", "5", "--json"])).toEqual({ ok: true, options: { since: "2031-05-01T00:00:00Z", max: "5", json: true } });
    expect(parseCliArguments(["--since=2031-05-01T00:00:00Z", "--max=7"])).toEqual({ ok: true, options: { since: "2031-05-01T00:00:00Z", max: "7", json: false } });
    expect(parseCliArguments([])).toEqual({ ok: true, options: { since: undefined, max: undefined, json: false } });
    for (const option of ["--execute", "--fix", "--repair"]) {
      expect(parseCliArguments(["--since", "2031-05-01T00:00:00Z", option])).toEqual({ ok: false, problem: { kind: "write_option", option } });
      expect(parseCliArguments([`${option}=yes`])).toEqual({ ok: false, problem: { kind: "write_option", option } });
    }
    expect(parseCliArguments(["--since", "a", "--since", "b"])).toEqual({ ok: false, problem: { kind: "repeated_option", option: "--since" } });
    expect(parseCliArguments(["--json", "--json"])).toEqual({ ok: false, problem: { kind: "repeated_option", option: "--json" } });
    expect(parseCliArguments(["--since"])).toEqual({ ok: false, problem: { kind: "missing_value", option: "--since" } });
    expect(parseCliArguments(["--since", "--json"])).toEqual({ ok: false, problem: { kind: "missing_value", option: "--since" } });
    expect(parseCliArguments(["--since="])).toEqual({ ok: false, problem: { kind: "missing_value", option: "--since" } });
    expect(parseCliArguments(["--scope", "x"])).toEqual({ ok: false, problem: { kind: "unknown_option", option: "--scope" } });
    expect(parseCliArguments(["stray"])).toEqual({ ok: false, problem: { kind: "unexpected_argument" } });
    expect(parseCliArguments(["--json=1"])).toEqual({ ok: false, problem: { kind: "unexpected_argument" } });
  });

  it("O-7 precedence on the pure classifier: unclassified, pre_coverage, drift (other action), recent, missing, drift (mismatch / newer), ok", () => {
    const id = new Types.ObjectId().toString();
    const evidence = (keys: Array<[string, Partial<{ action: string; before: string; after: string; repaired: boolean; transitionAt: string | null; targetId: string }>]> = [], latestStamp: number | null = null, malformed = 0) => ({
      byKey: new Map(
        keys.map(([key, over]) => {
          const action = key.split(":")[0] as string;
          const suspended = action === "student.suspended";
          return [key, { dedupeKey: key, action, targetType: "student", targetId: id, before: suspended ? "approved" : "suspended", after: suspended ? "suspended" : "approved", repaired: false, transitionAt: null, ...over }] as const;
        }),
      ),
      latestStamp,
      malformed,
    });
    const s = ago(60 * MIN);
    const sus = (stamp: unknown = new Date(s)) => ({ id, status: "suspended" as const, stamp });
    const key = (action: string, ms = s) => `${action}:${id}:${ms}`;

    expect(classify(sus(null), evidence(), SINCE, NOW)).toEqual({ class: "unclassified", cause: "missing_stamp" });
    expect(classify(sus("2031-05-01"), evidence(), SINCE, NOW)).toEqual({ class: "unclassified", cause: "invalid_stamp" });
    expect(classify(sus(new Date(NOW.getTime() + 1)), evidence(), SINCE, NOW)).toEqual({ class: "unclassified", cause: "future_stamp" });
    expect(classify(sus(new Date(SINCE.getTime() - 1)), evidence([], null, 1), SINCE, NOW)).toEqual({ class: "unclassified", cause: "malformed_event_key" });
    expect(classify(sus(new Date(SINCE.getTime() - 1)), evidence(), SINCE, NOW)).toEqual({ class: "pre_coverage" });
    expect(classify(sus(new Date(SINCE.getTime())), evidence(), SINCE, NOW).class).toBe("missing_event"); // the start itself is covered
    // Drift by the other action wins over "recent": a status changed outside any transition is never a pending repair.
    expect(classify(sus(new Date(ago(MIN))), evidence([[key("student.reactivated", ago(MIN)), {}]]), SINCE, NOW)).toEqual({ class: "state_drift", cause: "status_changed_outside_transition" });
    expect(classify(sus(new Date(ago(AUDIT_REPAIR_WINDOW_MS))), evidence(), SINCE, NOW)).toEqual({ class: "recent_pending_repair" });
    expect(classify(sus(new Date(ago(AUDIT_REPAIR_WINDOW_MS + 1))), evidence(), SINCE, NOW)).toEqual({ class: "missing_event" });
    expect(classify(sus(new Date(NOW.getTime())), evidence(), SINCE, NOW)).toEqual({ class: "recent_pending_repair" }); // age 0
    expect(classify(sus(), evidence([[key("student.suspended"), { after: "approved" }]]), SINCE, NOW)).toEqual({ class: "state_drift", cause: "event_mismatch" });
    expect(classify(sus(), evidence([[key("student.suspended"), { repaired: true, transitionAt: new Date(s + 1).toISOString() }]]), SINCE, NOW)).toEqual({ class: "state_drift", cause: "event_mismatch" });
    expect(classify(sus(), evidence([[key("student.suspended"), {}]], s + 5), SINCE, NOW)).toEqual({ class: "state_drift", cause: "newer_event_than_state" });
    expect(classify(sus(), evidence([[key("student.suspended"), { repaired: true, transitionAt: new Date(s).toISOString() }]], s), SINCE, NOW)).toEqual({ class: "ok" });
    expect(classify({ id, status: "approved", stamp: new Date(s) }, evidence([[key("student.reactivated"), {}]], s), SINCE, NOW)).toEqual({ class: "ok" });
  });
});

// ------------------------------------------------------------------------------------------------------------- database
describe.skipIf(!reachable)("students:audit-check on alnajah_test", () => {
  let actor: Types.ObjectId;
  const users = () => mongoose.connection.collection("users");
  const log = () => mongoose.connection.collection("adminAuditLog");
  const memberships = () => mongoose.connection.collection("memberships");
  let n = 0;

  async function student(status: "approved" | "suspended", stamp: number | null | string, over: Record<string, unknown> = {}) {
    n += 1;
    const user = await createUser({ role: "student", status, fullName: `${NAME} ${n}`, email: `${EMAIL_PART}${n}@example.com`, phone: null });
    await users().updateOne({ _id: user._id }, { $set: { statusChangedAt: typeof stamp === "number" ? new Date(stamp) : stamp, statusChangedBy: actor, ...over } });
    return user._id;
  }
  async function event(target: Types.ObjectId, action: "student.suspended" | "student.reactivated", stamp: number, over: Record<string, unknown> = {}) {
    const suspended = action === "student.suspended";
    await log().insertOne({
      at: new Date(stamp),
      actorType: "admin",
      actorId: actor,
      actorLabel: null,
      action,
      targetType: "student",
      targetId: target,
      before: { status: suspended ? "approved" : "suspended" },
      after: { status: suspended ? "suspended" : "approved" },
      reason: REASON,
      meta: {},
      dedupeKey: `${action}:${target.toString()}:${stamp}`,
      schemaVersion: 1,
      ...over,
    });
  }
  async function membership(studentId: Types.ObjectId) {
    await memberships().insertOne({ groupId: new Types.ObjectId(), studentId, teacherId: new Types.ObjectId(), status: "approved", schemaVersion: 1, requestedAt: NOW, statusChangedAt: NOW });
  }
  const db = (): InspectableDb => readOnlyFromConnection(mongoose.connection);
  async function inspect(options: Partial<{ since: Date; max: number; now: Date }> = {}, on: InspectableDb = db()) {
    const outcome = await inspectStudentAudit(on, { since: SINCE, max: 1000, now: NOW, ...options });
    if (!outcome.ok) throw new Error(`inspection failed: ${outcome.failure}`);
    return outcome.report;
  }
  const classOf = (report: StudentAuditReport, id: Types.ObjectId): string => {
    const s = id.toString();
    if (report.anomalies.missing_event.includes(s)) return "missing_event";
    const drift = report.anomalies.state_drift.find((d) => d.studentId === s);
    if (drift) return `state_drift:${drift.cause}`;
    if (report.warnings.recent_pending_repair.includes(s)) return "recent_pending_repair";
    const un = report.warnings.unclassified.find((u) => u.studentId === s);
    if (un) return `unclassified:${un.cause}`;
    return "other";
  };
  /** Every collection with its documents and its index definitions. */
  const fingerprint = async () => {
    const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
    const parts: unknown[] = [];
    for (const name of names) parts.push(name, await mongoose.connection.collection(name).find({}).sort({ _id: 1 }).toArray(), await mongoose.connection.collection(name).indexes());
    return JSON.stringify(parts);
  };

  beforeAll(async () => {
    await connectTestDatabase();
    await mongoose.connection.db!.dropCollection("adminAuditLog").catch(() => undefined);
    await Promise.all([User.init(), AdminAuditEvent.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    // Rebuilt from scratch: a test may leave a deliberately wrong dedupeKey_1 behind.
    await mongoose.connection.db!.dropCollection("adminAuditLog").catch(() => undefined);
    await AdminAuditEvent.createCollection().catch(() => undefined);
    await AdminAuditEvent.createIndexes();
    actor = (await createUser({ role: "admin", status: "approved" }))._id;
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("runs on alnajah_test only (the helper refuses anything else, with no fallback)", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27017/alnajah_dev")).toThrow(/Refusing to run/);
  });

  // ---------------------------------------------------------------------------------------------- prerequisites
  it("without IDX-04 nothing is inspected (audit_index_missing), and the absent collection is not created", async () => {
    await student("suspended", ago(60 * MIN));
    await mongoose.connection.db!.dropCollection("adminAuditLog");
    const outcome = await inspectStudentAudit(db(), { since: SINCE, max: 1000, now: NOW });
    expect(outcome).toEqual({ ok: false, database: "alnajah_test", failure: "audit_index_missing", detail: "missing" });
    const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).not.toContain("adminAuditLog");
  });

  it("an IDX-04 that is not the approved unique index refuses the inspection (audit_index_invalid)", async () => {
    await mongoose.connection.db!.dropCollection("adminAuditLog");
    await mongoose.connection.db!.createCollection("adminAuditLog");
    await log().createIndex({ dedupeKey: 1 }, { name: "dedupeKey_1" }); // not unique
    const outcome = await inspectStudentAudit(db(), { since: SINCE, max: 1000, now: NOW });
    expect(outcome).toMatchObject({ ok: false, failure: "audit_index_invalid", detail: "not_unique" });
  });

  // ---------------------------------------------------------------------------------------------- the six classes
  it("all six classes on real data, with exactly the reviewed precedence", async () => {
    const okSus = await student("suspended", ago(60 * MIN));
    await event(okSus, "student.suspended", ago(60 * MIN));
    const okReact = await student("approved", ago(50 * MIN));
    await event(okReact, "student.reactivated", ago(50 * MIN));
    const neverChanged = await student("approved", null); // a registered student: not a candidate at all
    const pre = await student("suspended", SINCE.getTime() - 1);
    const recent = await student("suspended", ago(AUDIT_REPAIR_WINDOW_MS));
    const missing = await student("suspended", ago(AUDIT_REPAIR_WINDOW_MS + 1));
    const missingReact = await student("approved", ago(40 * MIN));
    const driftOther = await student("suspended", ago(30 * MIN));
    await event(driftOther, "student.reactivated", ago(30 * MIN));
    const driftMismatch = await student("suspended", ago(20 * MIN));
    await event(driftMismatch, "student.suspended", ago(20 * MIN), { after: { status: "approved" } });
    const driftNewer = await student("suspended", ago(25 * MIN));
    await event(driftNewer, "student.suspended", ago(25 * MIN));
    await event(driftNewer, "student.reactivated", ago(24 * MIN));
    const noStamp = await student("suspended", null);
    const badStamp = await student("suspended", "not a date");
    const future = await student("suspended", NOW.getTime() + 60_000);
    const malformed = await student("suspended", ago(70 * MIN));
    await event(malformed, "student.suspended", ago(70 * MIN));
    await event(malformed, "student.reactivated", ago(80 * MIN), { dedupeKey: `student.reactivated:${new Types.ObjectId().toString()}:${ago(80 * MIN)}` });

    const report = await inspect();
    expect(report.counts).toEqual({ ok: 2, pre_coverage: 1, recent_pending_repair: 1, missing_event: 2, state_drift: 3, unclassified: 4 });
    expect(report.scope.candidatesScanned).toBe(13); // the never-changed registered student is not a candidate
    expect([okSus, okReact, pre, neverChanged].map((id) => classOf(report, id))).toEqual(["other", "other", "other", "other"]);
    expect(classOf(report, recent)).toBe("recent_pending_repair");
    expect(classOf(report, missing)).toBe("missing_event");
    expect(classOf(report, missingReact)).toBe("missing_event");
    expect(classOf(report, driftOther)).toBe("state_drift:status_changed_outside_transition");
    expect(classOf(report, driftMismatch)).toBe("state_drift:event_mismatch");
    expect(classOf(report, driftNewer)).toBe("state_drift:newer_event_than_state");
    expect(classOf(report, noStamp)).toBe("unclassified:missing_stamp");
    expect(classOf(report, badStamp)).toBe("unclassified:invalid_stamp");
    expect(classOf(report, future)).toBe("unclassified:future_stamp");
    expect(classOf(report, malformed)).toBe("unclassified:malformed_event_key");
    expect(report).toMatchObject({ result: "anomalies_found", exitCode: 1, anomalyCount: 5, incomplete: false });
  });

  it("transition order comes from the key stamp, not from `at`: a repaired event written AFTER a newer transition is not drift", async () => {
    const s = await student("approved", ago(30 * MIN));
    await event(s, "student.reactivated", ago(30 * MIN), { at: new Date(ago(30 * MIN)) });
    // The older suspension's event was repaired late: its `at` is after the reactivation, its stamp is before it.
    await event(s, "student.suspended", ago(35 * MIN), { at: new Date(ago(25 * MIN)), meta: { repaired: true, transitionAt: new Date(ago(35 * MIN)).toISOString(), sessionsRevoked: 0 } });
    const report = await inspect();
    expect(report.counts.ok).toBe(1);
    expect(report.anomalyCount).toBe(0);
  });

  it("P2-B monotonic stamps (one millisecond apart on a frozen clock) are three distinct transitions; the last one is reconciled", async () => {
    const base = ago(60 * MIN);
    const s = await student("suspended", base + 2);
    await event(s, "student.suspended", base);
    await event(s, "student.reactivated", base + 1);
    await event(s, "student.suspended", base + 2);
    const report = await inspect();
    expect(report.counts.ok).toBe(1);
    expect(report.result).toBe("no_confirmed_anomaly_in_scope");
  });

  it("A-8, the documented limit: an EARLIER transition whose event is missing cannot be seen from the current state", async () => {
    const base = ago(90 * MIN);
    const s = await student("suspended", base + 20 * MIN);
    // suspended at base: event LOST; reactivated at +10: recorded; suspended at +20: recorded.
    await event(s, "student.reactivated", base + 10 * MIN);
    await event(s, "student.suspended", base + 20 * MIN);
    const report = await inspect();
    expect(report.counts.ok).toBe(1);
    expect(report.counts.missing_event).toBe(0);
    expect(report.limitations.join(" ")).toMatch(/Earlier transitions whose events are missing cannot be detected/);
  });

  it("teacher events are ignored entirely: they neither satisfy nor disturb a student transition", async () => {
    const s = await student("suspended", ago(60 * MIN));
    await log().insertOne({
      at: NOW, actorType: "admin", actorId: actor, actorLabel: null, action: "teacher.approved", targetType: "teacher", targetId: s,
      before: { status: "pending_approval" }, after: { status: "approved" }, reason: null, meta: {}, dedupeKey: `teacher.approved:${s.toString()}:${ago(60 * MIN)}`, schemaVersion: 1,
    });
    const report = await inspect();
    expect(classOf(report, s)).toBe("missing_event");
  });

  // ---------------------------------------------------------------------------------------------- concurrency
  /**
   * The real read-only window, but a change happens right after the FIRST read of one kind: `candidates` (the users read) or
   * `evidence` (the per-student latest-event read, the last read before classification).
   */
  function racingDb(change: () => Promise<void>, after: "candidates" | "evidence" = "candidates"): InspectableDb {
    const real = db();
    let fired = false;
    return {
      ...real,
      databaseName: real.databaseName,
      async aggregate(collection, pipeline) {
        const rows = await real.aggregate(collection, pipeline);
        const text = JSON.stringify(pipeline);
        const hit = after === "candidates" ? collection === "users" && text.includes("statusChangedAt") : collection === "adminAuditLog" && text.includes("latestStamp");
        if (hit && !fired) {
          fired = true;
          await change();
        }
        return rows;
      },
    };
  }

  it("a suspect that changes between the two reads is unclassified (changed_during_inspection), never a confirmed anomaly", async () => {
    const moving = await student("suspended", ago(60 * MIN)); // looks like missing_event at the first read
    const stable = await student("suspended", ago(50 * MIN)); // really missing
    const report = await inspect({}, racingDb(async () => {
      // A concurrent reactivation (by the API) after the first read: new stamp, its event written.
      await users().updateOne({ _id: moving }, { $set: { status: "approved", statusChangedAt: new Date(ago(MIN)) } });
      await event(moving, "student.reactivated", ago(MIN));
    }));
    expect(classOf(report, moving)).toBe("unclassified:changed_during_inspection");
    expect(classOf(report, stable)).toBe("missing_event");
    expect(report.scope.recheckedSuspects).toBe(2);
    expect(report).toMatchObject({ result: "anomalies_found", exitCode: 1 });
  });

  it("a suspect whose event appears between the two reads is not confirmed either", async () => {
    const s = await student("suspended", ago(60 * MIN));
    const report = await inspect({}, racingDb(async () => event(s, "student.suspended", ago(60 * MIN)), "evidence"));
    expect(classOf(report, s)).toBe("unclassified:changed_during_inspection");
    expect(report).toMatchObject({ anomalyCount: 0, result: "inconclusive", exitCode: 2 });
  });

  // ---------------------------------------------------------------------------------------------- orphans (J-1)
  it("J-1: orphan memberships (missing student, other role, legacy record) are a separate integrity anomaly, never a missing event", async () => {
    const fine = await student("approved", null);
    await membership(fine);
    const gone = new Types.ObjectId();
    await membership(gone);
    await membership(gone);
    const teacher = await createUser({ role: "teacher", status: "approved" });
    await membership(teacher._id);
    const legacy = await student("approved", null, { schemaVersion: 0 });
    await membership(legacy);
    const report = await inspect();
    expect(report.integrity.orphan_membership).toEqual(
      [
        { studentId: gone.toString(), memberships: 2 },
        { studentId: teacher._id.toString(), memberships: 1 },
        { studentId: legacy.toString(), memberships: 1 },
      ].sort((a, b) => a.studentId.localeCompare(b.studentId)),
    );
    expect(report.anomalies.missing_event).toEqual([]);
    expect(report.counts.missing_event).toBe(0);
    expect(report).toMatchObject({ anomalyCount: 3, result: "anomalies_found", exitCode: 1 });
    expect(report.scope.membershipStudentsScanned).toBe(4); // DISTINCT students, not memberships (5)
  });

  // ---------------------------------------------------------------------------------------------- limits (J-4)
  it("J-4: --max bounds the candidates and the membership students separately; truncation is incomplete (2) unless an anomaly is confirmed (1)", async () => {
    const ids: Types.ObjectId[] = [];
    for (let i = 0; i < 3; i += 1) {
      const s = await student("suspended", ago((60 + i) * MIN));
      await event(s, "student.suspended", ago((60 + i) * MIN));
      ids.push(s);
    }
    const cut = await inspect({ max: 2 });
    expect(cut.scope).toMatchObject({ max: 2, candidatesScanned: 2, candidatesTruncated: true, membershipStudentsTruncated: false });
    expect(cut).toMatchObject({ incomplete: true, anomalyCount: 0, result: "inconclusive", exitCode: 2 });
    // Deterministic: the first two by _id.
    const sorted = [...ids].map(String).sort();
    expect(cut.counts.ok).toBe(2);
    expect(sorted).toHaveLength(3);
    expect((await inspect({ max: 3 })).incomplete).toBe(false);

    // Membership students truncated on their own.
    await clearCollections();
    await AdminAuditEvent.createIndexes();
    for (let i = 0; i < 3; i += 1) await membership(await student("approved", null));
    const members = await inspect({ max: 2 });
    expect(members.scope).toMatchObject({ candidatesScanned: 0, candidatesTruncated: false, membershipStudentsScanned: 2, membershipStudentsTruncated: true });
    expect(members).toMatchObject({ incomplete: true, exitCode: 2 });

    // A confirmed anomaly inside a truncated scan: 1, still marked incomplete, and the anomaly is listed.
    const lost = await student("suspended", ago(90 * MIN));
    const mixed = await inspect({ max: 2 });
    expect(mixed).toMatchObject({ incomplete: true, result: "anomalies_found", exitCode: 1 });
    expect(mixed.anomalies.missing_event).toContain(lost.toString());
  });

  // ---------------------------------------------------------------------------------------------- exit codes
  it("exit 0 only for a complete inspection with no anomaly and nothing unclassified; warnings alone keep 0; unclassified alone gives 2", async () => {
    const s = await student("suspended", ago(60 * MIN));
    await event(s, "student.suspended", ago(60 * MIN));
    expect(await inspect()).toMatchObject({ result: "no_confirmed_anomaly_in_scope", exitCode: 0, incomplete: false });
    await student("suspended", ago(MIN)); // recent, event not written yet
    const warned = await inspect();
    expect(warned).toMatchObject({ exitCode: 0, result: "no_confirmed_anomaly_in_scope" });
    expect(warned.warnings.recent_pending_repair).toHaveLength(1);
    await student("suspended", null);
    expect(await inspect()).toMatchObject({ exitCode: 2, result: "inconclusive" });
  });

  // ---------------------------------------------------------------------------------------------- output and privacy
  it("the report never claims completeness, always prints its limits, and holds identifiers and counts only", async () => {
    const s = await student("suspended", ago(60 * MIN));
    await event(s, "student.suspended", ago(60 * MIN));
    const clean = await inspect();
    for (const report of [clean]) {
      const json = JSON.stringify(report);
      expect(report.limitations.length).toBeGreaterThanOrEqual(5);
      expect(json).not.toMatch(/"healthy"|"clean"|"success"|"complete":true|"valid":true/);
      const text = formatReport(report);
      expect(text).toMatch(/^No confirmed anomaly within the inspected scope/);
      expect(text).toContain("Limitations:");
      expect(text).toContain("Coverage start (operator input): 2031-05-01T00:00:00.000Z");
      expect(text).not.toMatch(/\b(clean|healthy|all good|OK)\b/);
    }
    await student("suspended", ago(70 * MIN));
    await membership(new Types.ObjectId());
    const bad = await inspect();
    const outputs = [JSON.stringify(bad), formatReport(bad)];
    expect(formatReport(bad)).toMatch(/^ANOMALIES FOUND/);
    expect(formatReport(bad)).not.toMatch(/No confirmed anomaly/);
    for (const out of outputs) {
      expect(out).toContain("Earlier transitions whose events are missing cannot be detected");
      expect(out).not.toContain(NAME);
      expect(out).not.toContain(EMAIL_PART);
      expect(out).not.toContain("8812");
      expect(out).not.toMatch(/@example\.com|passwordHash|statusReason|"reason"/);
    }
    expect(Object.keys(bad).sort()).toEqual(
      ["anomalies", "anomalyCount", "auditIndex", "counts", "coverageStart", "coverageStartSource", "database", "exitCode", "generatedAt", "incomplete", "integrity", "limitations", "repairWindowMs", "reportVersion", "result", "scope", "tool", "warnings"].sort(),
    );
    expect(Object.keys(bad.counts)).toEqual([...CLASSES]);
  });

  it("text output lists at most 50 identifiers per class and points to --json for the rest", async () => {
    for (let i = 0; i < 52; i += 1) await student("suspended", ago((100 + i) * MIN));
    const report = await inspect();
    expect(report.anomalies.missing_event).toHaveLength(52);
    expect(formatReport(report)).toContain(`(2 more in --json)`);
    expect(STUDENT_AUDIT_CHECK.idsInText).toBe(50);
  });

  // ---------------------------------------------------------------------------------------------- read only
  it("read only: every collection, document and index is byte-identical after an inspection; nothing is created", async () => {
    const s = await student("suspended", ago(60 * MIN));
    await event(s, "student.suspended", ago(60 * MIN));
    await student("suspended", ago(70 * MIN));
    await membership(new Types.ObjectId());
    await mongoose.connection.db!.dropCollection("memberships").catch(() => undefined);
    await membership(new Types.ObjectId());
    const before = await fingerprint();
    await inspect();
    await inspect({ max: 1 });
    expect(await fingerprint()).toBe(before);
  });

  it("an absent memberships collection is read as empty and is not created", async () => {
    await mongoose.connection.db!.dropCollection("memberships").catch(() => undefined);
    const report = await inspect();
    expect(report.scope.membershipStudentsScanned).toBe(0);
    const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).not.toContain("memberships");
  });

  it("the read-only window refuses a writing pipeline (the safety net every query of the tool passes through)", async () => {
    await expect(db().aggregate("users", [{ $match: {} }, { $merge: { into: "x" } }])).rejects.toThrow(/refuses the pipeline stage/);
    await expect(db().aggregate("users", [{ $match: {} }, { $out: "x" }])).rejects.toThrow(/refuses the pipeline stage/);
  });

  // ---------------------------------------------------------------------------------------------- the command
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [tsx, CLI, ...args], {
      cwd: BACK,
      encoding: "utf8",
      timeout: 90_000,
      env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development", ...env }),
    });
  const PAST = "2020-01-01T00:00:00Z";

  it("CLI: usage errors are exit 2 on stderr, before any connection; --json then prints one minimal JSON document with no results", { timeout: 180_000 }, () => {
    const cases: Array<[string[], RegExp]> = [
      [[], /--since is required/],
      [["--since", "2031-05-01"], /must be a UTC instant/],
      [["--since", "2020-01-01T03:00:00+03:00"], /must be a UTC instant/],
      [["--since", "2023-02-29T00:00:00Z"], /not a real calendar instant/],
      [["--since", "2099-01-01T00:00:00Z"], /cannot be in the future/],
      [["--since", PAST, "--max", "0"], /--max must be/],
      [["--since", PAST, "--max", "10001"], /--max must be/],
      [["--since", PAST, "--execute"], /--execute is refused: students:audit-check is a read-only tool/],
      [["--since", PAST, "--repair"], /--repair is refused/],
      [["--since", PAST, "--fix"], /--fix is refused/],
      [["--since", PAST, "--since", PAST], /given more than once/],
      [["--since", PAST, "--scope", "x"], /Unknown option --scope/],
    ];
    for (const [args, message] of cases) {
      const res = run(args);
      expect(res.status, args.join(" ")).toBe(2);
      expect(res.stderr, args.join(" ")).toMatch(message);
      expect(res.stdout, args.join(" ")).toBe("");
    }
    const json = run(["--json"]);
    expect(json.status).toBe(2);
    expect(JSON.parse(json.stdout)).toEqual({ tool: "students:audit-check", reportVersion: 1, database: null, result: "failed", error: "since_missing", exitCode: 2 });
    const noUri = run(["--since", PAST], { MONGODB_URI: "" });
    expect([noUri.status, noUri.stderr]).toEqual([2, expect.stringMatching(/MONGODB_URI is missing/)]);
  });

  it("CLI: a missing --since is refused even when the log holds events (the start is never inferred)", { timeout: 120_000 }, async () => {
    const s = await student("suspended", ago(60 * MIN));
    await event(s, "student.suspended", ago(60 * MIN));
    const res = run(["--json"]);
    expect(res.status).toBe(2);
    expect(JSON.parse(res.stdout)).toMatchObject({ result: "failed", error: "since_missing" });
  });

  it("CLI: a connection failure is exit 2 with the error class only (no credentials)", { timeout: 120_000 }, () => {
    const res = run(["--since", PAST], { MONGODB_URI: "mongodb://user:topsecret@127.0.0.1:1/alnajah_test" });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/Could not connect to MongoDB/);
    expect(res.stderr + res.stdout).not.toContain("topsecret");
  });

  it("CLI: without IDX-04 it is exit 2, names the database, reports no results, creates nothing", { timeout: 120_000 }, async () => {
    await mongoose.connection.db!.dropCollection("adminAuditLog");
    const res = run(["--since", PAST, "--json"]);
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/dedupeKey_1 does not exist on "alnajah_test"/);
    expect(JSON.parse(res.stdout)).toEqual({ tool: "students:audit-check", reportVersion: 1, database: "alnajah_test", result: "failed", error: "audit_index_missing", exitCode: 2 });
    const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).not.toContain("adminAuditLog");
  });

  it("CLI: exit codes 0 / 1 / 2 on real data; --json is one JSON document on stdout; text shows the database and the coverage start", { timeout: 240_000 }, async () => {
    const recent = Date.now() - 60 * MIN; // the CLI uses the real clock
    const s = await student("suspended", recent);
    await event(s, "student.suspended", recent);
    const ok = run(["--since", PAST, "--json"]);
    expect(ok.status, ok.stderr).toBe(0);
    const okReport = JSON.parse(ok.stdout) as StudentAuditReport;
    expect(okReport).toMatchObject({ database: "alnajah_test", coverageStart: "2020-01-01T00:00:00.000Z", coverageStartSource: "operator_input", exitCode: 0, result: "no_confirmed_anomaly_in_scope" });
    expect(ok.stderr).toBe("");
    const text = run(["--since", PAST]);
    expect(text.status).toBe(0);
    expect(text.stdout).toMatch(/Database: alnajah_test/);
    expect(text.stdout).toMatch(/Coverage start \(operator input\): 2020-01-01T00:00:00.000Z/);

    await membership(new Types.ObjectId());
    const one = run(["--since", PAST, "--json"]);
    expect(one.status).toBe(1);
    expect(JSON.parse(one.stdout)).toMatchObject({ exitCode: 1, result: "anomalies_found", anomalyCount: 1 });

    await clearCollections();
    await AdminAuditEvent.createIndexes();
    actor = (await createUser({ role: "admin", status: "approved" }))._id;
    await student("suspended", null);
    const two = run(["--since", PAST, "--json"]);
    expect(two.status).toBe(2);
    expect(JSON.parse(two.stdout)).toMatchObject({ exitCode: 2, result: "inconclusive" });
  });

  it("CLI: the run writes nothing (fingerprint of every collection and index before = after)", { timeout: 180_000 }, async () => {
    const s = await student("suspended", Date.now() - 60 * MIN);
    await event(s, "student.suspended", Date.now() - 60 * MIN);
    await student("suspended", Date.now() - 70 * MIN);
    await membership(new Types.ObjectId());
    const before = await fingerprint();
    expect(run(["--since", PAST, "--json"]).status).toBe(1);
    expect(run(["--since", PAST, "--max", "1"]).status).toBe(1);
    expect(await fingerprint()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------------- source hygiene
describe("students:audit-check source hygiene", () => {
  const read = (p: string) => readFileSync(join(BACK, "src", p), "utf8");
  const module = read("modules/audit/student-audit-consistency.ts");
  const cli = read("maintenance/student-audit-check.ts");

  it("no write call of any kind, and every query goes through the read-only window", () => {
    const writes = /\.(insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|findOneAndReplace|bulkWrite|createIndex|createIndexes|createCollection|dropIndex|drop|save|create)\s*\(|\$out|\$merge/;
    expect(writes.test(module)).toBe(false);
    expect(writes.test(cli)).toBe(false);
    expect(module).not.toMatch(/mongoose\.connection|\.collection\(|\.db\b/); // only ObjectIds come from mongoose
    expect(module).toMatch(/import type \{ InspectableDb, RawIndex \} from "..\/..\/maintenance\/readonly-db.js"/);
    expect(cli).toContain("readOnlyFromConnection(connection)");
    expect(cli).toMatch(/autoIndex: false, autoCreate: false/);
  });

  it("no inference of the coverage start: the tool never looks for the oldest event or at teacher events", () => {
    expect(module).not.toMatch(/\$min|sort\(\{ at: 1|\{ at: 1 \}|teacher\.approved|teacher\.rejected/);
  });

  it("the npm script is registered and English-only diagnostics hold no Arabic letters (AC-LANG-05)", () => {
    expect(JSON.parse(readFileSync(join(BACK, "package.json"), "utf8")).scripts["students:audit-check"]).toBe("tsx src/maintenance/student-audit-check.ts");
    expect(/[؀-ۿ]/.test(module)).toBe(false);
    expect(/[؀-ۿ]/.test(cli)).toBe(false);
  });
});

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Types } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AUDIT_ACTION_TARGET, AUDIT_ACTIONS, AUDIT_COLLECTION, AUDIT_LIMITS, AUDIT_REPAIR_WINDOW_MS, AUDIT_TARGET_TYPES, P2_AUDIT_ACTIONS } from "../src/modules/audit/audit.constants.js";
import { toAuditEvent, type AuditEventRow } from "../src/modules/audit/audit.mapper.js";
import { auditListQuerySchema, dedupeKeyLookupSchema, parsedAuditListQuerySchema, recordAuditEventSchema } from "../src/modules/audit/audit.schemas.js";
import { isDuplicateOnDedupeKey } from "../src/modules/audit/audit.service.js";
import { createAuditIndexGuard, describeDedupeIndexProblem, type RawAuditIndex } from "../src/modules/audit/audit-index-guard.js";
import { ADMIN_AUDIT_INDEX_DEFINITIONS, ADMIN_AUDIT_INDEXES, AUDIT_DEDUPE_INDEX } from "../src/modules/audit/audit-indexes.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import { AppError } from "../src/utils/app-error.js";
import { logger } from "../src/utils/logger.js";

/**
 * Sprint 4.5 P2-A - pure units of the audit foundation: constants, validation, mapping, the readiness guard, the index
 * definitions and the model declaration. No database. The service against `alnajah_test` is in audit-service.test.ts.
 */

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ADMIN = new Types.ObjectId().toString();
const STUDENT = new Types.ObjectId().toString();
const TEACHER = new Types.ObjectId().toString();
const STAMP = 1_763_380_000_123;
const SECRET_REASON = "سبب داخلي سري للمسؤولين فقط";

const suspended = (over: Record<string, unknown> = {}) => ({
  actorType: "admin",
  actorId: ADMIN,
  action: "student.suspended",
  targetType: "student",
  targetId: STUDENT,
  before: { status: "approved" },
  after: { status: "suspended" },
  reason: SECRET_REASON,
  meta: { sessionsRevoked: 2 },
  dedupeKey: `student.suspended:${STUDENT}:${STAMP}`,
  ...over,
});
const reactivated = (over: Record<string, unknown> = {}) => ({
  actorType: "admin",
  actorId: ADMIN,
  action: "student.reactivated",
  targetType: "student",
  targetId: STUDENT,
  before: { status: "suspended" },
  after: { status: "approved" },
  reason: null,
  meta: {},
  dedupeKey: `student.reactivated:${STUDENT}:${STAMP}`,
  ...over,
});
const teacherDecision = (action: "teacher.approved" | "teacher.rejected", over: Record<string, unknown> = {}) => ({
  actorType: "admin",
  actorId: ADMIN,
  action,
  targetType: "teacher",
  targetId: TEACHER,
  before: { status: "pending_approval" },
  after: { status: action === "teacher.approved" ? "approved" : "rejected" },
  reason: null,
  meta: {},
  dedupeKey: `${action}:${TEACHER}:${STAMP}`,
  ...over,
});
const systemEvent = (over: Record<string, unknown> = {}) => ({
  actorType: "system",
  actorLabel: "workspaces:legacy-proposals",
  action: "legacy.proposals.seeded",
  targetType: "system",
  meta: { count: 4, runId: "run-2026-11" },
  dedupeKey: "run_2026-11.abc",
  ...over,
});

const parse = (value: unknown) => recordAuditEventSchema.safeParse(value);
/** `path:code` of every problem (a code of the project's vocabulary for our own checks, zod's otherwise). */
const problems = (result: ReturnType<typeof parse>): string[] =>
  result.success
    ? []
    : result.error.issues.map((issue) => {
        const params = (issue as { params?: { code?: unknown } }).params;
        return `${issue.path.join(".")}:${typeof params?.code === "string" ? params.code : issue.code}`;
      });

afterEach(() => vi.restoreAllMocks());

describe("constants (03 section 6)", () => {
  it("the closed list of 18 events, each tied to ONE target type; P2 emits only four", () => {
    expect(AUDIT_ACTIONS).toHaveLength(18);
    expect(new Set(AUDIT_ACTIONS).size).toBe(18);
    for (const action of AUDIT_ACTIONS) expect(AUDIT_TARGET_TYPES, action).toContain(AUDIT_ACTION_TARGET[action]);
    expect([...P2_AUDIT_ACTIONS]).toEqual(["student.suspended", "student.reactivated", "teacher.approved", "teacher.rejected"]);
    for (const action of P2_AUDIT_ACTIONS) expect(AUDIT_ACTIONS).toContain(action);
  });

  it("the contract limits", () => {
    expect(AUDIT_COLLECTION).toBe("adminAuditLog");
    expect(AUDIT_LIMITS.reasonMax).toBe(500);
    expect(AUDIT_LIMITS.metaMaxKeys).toBe(10);
    expect(AUDIT_LIMITS.pageMax).toBe(1000);
    expect(AUDIT_LIMITS.pageSizeDefault).toBe(20);
    expect(AUDIT_LIMITS.pageSizeMax).toBe(50);
    expect(AUDIT_REPAIR_WINDOW_MS).toBe(600_000);
  });
});

describe("recording an event: what is valid", () => {
  it("the four events P2 writes, and a system event, are accepted and normalised", () => {
    for (const input of [suspended(), reactivated(), teacherDecision("teacher.approved"), teacherDecision("teacher.rejected", { reason: "بيانات غير مكتملة" }), systemEvent()]) {
      const result = parse(input);
      expect(result.success, JSON.stringify(problems(result))).toBe(true);
    }
    // The identifiers are lower-case text whatever form they came in; the reason is trimmed and its line breaks become LF.
    const normalised = parse(suspended({ actorId: new Types.ObjectId(ADMIN), targetId: STUDENT.toUpperCase(), reason: "  سبب\r\nثانٍ  " }));
    expect(normalised.success).toBe(true);
    if (normalised.success) {
      expect(normalised.data.actorId).toBe(ADMIN);
      expect(normalised.data.targetId).toBe(STUDENT);
      expect(normalised.data.reason).toBe("سبب\nثانٍ");
      expect(normalised.data.actorLabel).toBeNull();
    }
  });

  it("every one of the 18 actions has an accepted shape (the target type follows the action)", () => {
    for (const action of AUDIT_ACTIONS) {
      const targetType = AUDIT_ACTION_TARGET[action];
      const base =
        targetType === "system"
          ? systemEvent({ action })
          : {
              actorType: "admin",
              actorId: ADMIN,
              action,
              targetType,
              targetId: STUDENT,
              meta: {},
              dedupeKey: `${action}:${STUDENT}:${STAMP}`,
              ...(action === "student.suspended" ? { before: { status: "approved" }, after: { status: "suspended" }, reason: "سبب" } : {}),
              ...(action === "student.reactivated" ? { before: { status: "suspended" }, after: { status: "approved" } } : {}),
              ...(action === "teacher.approved" || action === "teacher.rejected"
                ? { before: { status: "pending_approval" }, after: { status: action === "teacher.approved" ? "approved" : "rejected" } }
                : {}),
            };
      const result = parse(base);
      expect(result.success, `${action}: ${JSON.stringify(problems(result))}`).toBe(true);
    }
  });

  it("a reason of exactly 500 characters is accepted, counted as a person counts them (astral characters are one)", () => {
    expect(parse(suspended({ reason: "ع".repeat(500) })).success).toBe(true);
    expect(parse(suspended({ reason: "\u{1F600}".repeat(500) })).success).toBe(true);
    expect(problems(parse(suspended({ reason: "ع".repeat(501) })))).toContain("reason:too_long");
  });
});

describe("recording an event: what is refused", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["an unknown key", { extra: 1 }, ":unrecognized_keys"],
    ["a password-like key", { passwordHash: "x" }, ":unrecognized_keys"],
    ["an unknown action", { action: "student.deleted" }, "action:invalid_value"],
    ["an action of another target type", { targetType: "teacher" }, "targetType:invalid_format"],
    ["an admin event without an actor", { actorId: null }, "actorId:required"],
    ["an admin event with a label", { actorLabel: "system-job" }, "actorLabel:invalid_format"],
    ["a target-less student event", { targetId: null }, "targetId:required"],
    ["a malformed identifier", { targetId: "123" }, "targetId:invalid_format"],
    ["a non-hex identifier", { actorId: "g".repeat(24) }, "actorId:invalid_format"],
    ["an operator object as an identifier", { targetId: { $ne: null } }, "targetId:invalid_type"],
    ["an array as an identifier", { actorId: [ADMIN] }, "actorId:invalid_type"],
    ["a wrong before status", { before: { status: "suspended" } }, "before:invalid_enum"],
    ["a wrong after status", { after: { status: "approved" } }, "after:invalid_enum"],
    ["a missing snapshot", { before: null }, "before:invalid_enum"],
    ["a snapshot with a personal datum", { after: { status: "suspended", email: "a@b.c" } }, "after:unrecognized_keys"],
    ["a suspension without a reason", { reason: null }, "reason:required"],
    ["a blank reason", { reason: "   " }, "reason:too_short"],
    ["a reason with a control character", { reason: "سبب\u0007" }, "reason:invalid_format"],
  ])("%s", (_label, over, expected) => {
    expect(problems(parse(suspended(over)))).toContain(expected);
  });

  it("a system event needs a label and no identifier; a teacher approval carries no reason", () => {
    expect(problems(parse(systemEvent({ actorLabel: undefined })))).toContain("actorLabel:required");
    expect(problems(parse(systemEvent({ actorId: ADMIN })))).toContain("actorId:invalid_format");
    expect(problems(parse(systemEvent({ actorLabel: "a@b.c" })))).toContain("actorLabel:invalid_format");
    expect(problems(parse(systemEvent({ targetId: STUDENT })))).toContain("targetId:invalid_format");
    expect(problems(parse(teacherDecision("teacher.approved", { reason: "x" })))).toContain("reason:invalid_format");
  });
});

describe("metadata is restricted (03 section 6, P2 contract section 9)", () => {
  const generic = (meta: Record<string, unknown>) => parse({ ...systemEvent(), meta });

  it("at most 10 keys, primitive values only, safe keys, no e-mail-like or control text", () => {
    expect(generic(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, i]))).success).toBe(true);
    expect(problems(generic(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, i]))))).toContain("meta:too_many_items");
    expect(problems(generic({ nested: { a: 1 } }))).toContain("meta.nested:invalid_type");
    expect(problems(generic({ list: [1] }))).toContain("meta.list:invalid_type");
    expect(problems(generic({ none: null }))).toContain("meta.none:invalid_type");
    expect(problems(generic({ nan: Number.NaN }))).toContain("meta.nan:invalid_type");
    expect(problems(generic({ contact: "someone@example.com" }))).toContain("meta.contact:invalid_format");
    expect(problems(generic({ text: "a\u0000b" }))).toContain("meta.text:invalid_format");
    expect(problems(generic({ long: "x".repeat(101) }))).toContain("meta.long:too_long");
    expect(problems(generic({ "bad key": 1 }))).toContain("meta.bad key:invalid_format");
    expect(problems(generic({ constructor: 1 }))).toContain("meta.constructor:invalid_format");
    expect(problems(generic({ snake_case: 1 }))).toContain("meta.snake_case:invalid_format");
  });

  it("a student event accepts only the documented keys, with the documented values", () => {
    expect(parse(suspended({ meta: { sessionsRevoked: 0 } })).success).toBe(true);
    expect(parse(suspended({ meta: { sessionsRevokeFailed: true } })).success).toBe(true);
    expect(problems(parse(suspended({ meta: { email: "x" } })))).toContain("meta.email:unrecognized_key");
    expect(problems(parse(suspended({ meta: { workspaceId: "x" } })))).toContain("meta.workspaceId:unrecognized_key");
    expect(problems(parse(suspended({ meta: { sessionsRevoked: -1 } })))).toContain("meta.sessionsRevoked:invalid_type");
    expect(problems(parse(suspended({ meta: { sessionsRevoked: 1.5 } })))).toContain("meta.sessionsRevoked:invalid_type");
    expect(problems(parse(suspended({ meta: { sessionsRevokeFailed: false } })))).toContain("meta.sessionsRevokeFailed:invalid_format");
    expect(problems(parse(suspended({ meta: { sessionsRevoked: 1, sessionsRevokeFailed: true } })))).toContain("meta.sessionsRevokeFailed:invalid_format");
    expect(problems(parse(reactivated({ meta: { sessionsRevoked: 1 } })))).toContain("meta.sessionsRevoked:unrecognized_key");
  });

  it("a teacher decision carries no metadata at all", () => {
    expect(problems(parse(teacherDecision("teacher.approved", { meta: { count: 1 } })))).toContain("meta.count:unrecognized_key");
    expect(problems(parse(teacherDecision("teacher.rejected", { meta: { x: 1 } })))).toContain("meta.x:unrecognized_key");
  });

  it("a repaired event is marked, bound to its transition, and its reason is never presented as the historical one (A-9)", () => {
    const at = "2026-11-17T10:00:00.123Z";
    expect(parse(suspended({ meta: { sessionsRevoked: 1, repaired: true, transitionAt: at, reasonSource: "repair_request" } })).success).toBe(true);
    expect(parse(reactivated({ meta: { repaired: true, transitionAt: at } })).success).toBe(true); // no note: no reasonSource
    expect(parse(reactivated({ reason: "ملاحظة", meta: { repaired: true, transitionAt: at, reasonSource: "repair_request" } })).success).toBe(true);
    // a repair must say which transition it describes
    expect(problems(parse(reactivated({ meta: { repaired: true } })))).toContain("meta.transitionAt:required");
    // a reason given in a repair must be marked as such
    expect(problems(parse(suspended({ meta: { repaired: true, transitionAt: at } })))).toContain("meta.reasonSource:required");
    // the markers exist only in a repair, and the source only with a reason
    expect(problems(parse(suspended({ meta: { transitionAt: at } })))).toContain("meta.repaired:invalid_format");
    expect(problems(parse(suspended({ meta: { reasonSource: "repair_request" } })))).toContain("meta.repaired:invalid_format");
    expect(problems(parse(reactivated({ meta: { repaired: true, transitionAt: at, reasonSource: "repair_request" } })))).toContain("meta.reasonSource:invalid_format");
    // exact values
    expect(problems(parse(suspended({ meta: { repaired: true, transitionAt: at, reasonSource: "original" } })))).toContain("meta.reasonSource:invalid_format");
    expect(problems(parse(suspended({ meta: { repaired: false } })))).toContain("meta.repaired:invalid_format");
    for (const bad of ["2026-11-17", "2026-11-17T10:00:00+03:00", "2026-11-17 10:00:00Z", "not a date", "2026-13-45T10:00:00Z"]) {
      expect(problems(parse(suspended({ meta: { repaired: true, transitionAt: bad, reasonSource: "repair_request" } }))), bad).toContain("meta.transitionAt:invalid_format");
    }
  });
});

describe("the deduplication key is the identity of the transition (03 section 6)", () => {
  it("a targeted key is exactly <action>:<targetId>:<stamp>", () => {
    expect(parse(suspended()).success).toBe(true);
    for (const key of [
      `student.reactivated:${STUDENT}:${STAMP}`, // another action
      `student.suspended:${TEACHER}:${STAMP}`, // another target
      `student.suspended:${STUDENT}:abc`, // not a stamp
      `student.suspended:${STUDENT}:${STAMP}:x`,
      `student.suspended:${STUDENT}:`,
      "",
      "x".repeat(201),
    ]) {
      expect(problems(parse(suspended({ dedupeKey: key }))).some((p) => p.startsWith("dedupeKey:")), key).toBe(true);
    }
  });

  it("an untargeted key is a run id or a plan hash, never colon-shaped", () => {
    expect(parse(systemEvent({ dedupeKey: "plan-hash.0f3a" })).success).toBe(true);
    expect(problems(parse(systemEvent({ dedupeKey: "a:b" })))).toContain("dedupeKey:invalid_format");
    expect(problems(parse(systemEvent({ dedupeKey: "has space" })))).toContain("dedupeKey:invalid_format");
  });

  it("a key given to `has` is plain text of the allowed characters", () => {
    expect(dedupeKeyLookupSchema.safeParse(`student.suspended:${STUDENT}:${STAMP}`).success).toBe(true);
    for (const bad of ["", " ", "a b", "$ne", "x".repeat(201), "ключ"]) expect(dedupeKeyLookupSchema.safeParse(bad).success, bad).toBe(false);
    expect(dedupeKeyLookupSchema.safeParse({ $ne: null }).success).toBe(false);
  });
});

describe("the read query (04 section Q)", () => {
  const raw = (q: Record<string, unknown>) => auditListQuerySchema.safeParse(q);
  const codes = (q: Record<string, unknown>) => {
    const result = raw(q);
    return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}:${(i as { params?: { code?: string } }).params?.code ?? i.code}`);
  };

  it("defaults, and ONE filter group at most", () => {
    expect(raw({})).toMatchObject({ success: true, data: { page: 1, pageSize: 20 } });
    expect(raw({ targetType: "student", targetId: STUDENT }).success).toBe(true);
    expect(raw({ actorId: ADMIN.toUpperCase() })).toMatchObject({ success: true, data: { actorId: ADMIN } });
    expect(raw({ action: "student.suspended", page: "2", pageSize: "50" })).toMatchObject({ success: true, data: { page: 2, pageSize: 50 } });
    expect(codes({ targetId: STUDENT })).toContain("targetType:invalid_format");
    expect(codes({ targetType: "student" })).toContain("targetId:invalid_format");
    expect(codes({ actorId: ADMIN, action: "student.suspended" })).toContain("actorId:invalid_format");
    expect(codes({ targetType: "student", targetId: STUDENT, actorId: ADMIN })).toContain("actorId:invalid_format");
    expect(codes({ targetType: "student", targetId: STUDENT, action: "student.suspended" })).toContain("action:invalid_format");
  });

  it("strict: unknown, repeated, malformed and out-of-range parameters are refused", () => {
    expect(codes({ sort: "at" })).toEqual(expect.arrayContaining([":unrecognized_keys"]));
    expect(codes({ action: ["student.suspended", "student.reactivated"] })).toEqual(expect.arrayContaining(["action:invalid_value"]));
    expect(codes({ action: "student.deleted" })).toEqual(expect.arrayContaining(["action:invalid_value"]));
    expect(codes({ targetType: "user", targetId: STUDENT })).toEqual(expect.arrayContaining(["targetType:invalid_value"]));
    expect(codes({ actorId: "not-an-id" })).toContain("actorId:invalid_format");
    expect(codes({ actorId: { $ne: null } })).toEqual(expect.arrayContaining(["actorId:invalid_type"]));
    for (const page of ["0", "01", "1.5", "-1", " 2", "1001", "x"]) expect(codes({ page }).some((c) => c.startsWith("page:")), page).toBe(true);
    for (const pageSize of ["0", "51", "2.5"]) expect(codes({ pageSize }).some((c) => c.startsWith("pageSize:")), pageSize).toBe(true);
  });

  it("the parsed query the service accepts is checked again (numbers, bounds, one group)", () => {
    const ok = { page: 1, pageSize: 20 };
    expect(parsedAuditListQuerySchema.safeParse(ok).success).toBe(true);
    for (const bad of [{ page: 0, pageSize: 20 }, { page: 1001, pageSize: 20 }, { page: 1.5, pageSize: 20 }, { page: 1, pageSize: 51 }, { page: "1", pageSize: 20 }, { ...ok, actorId: ADMIN, action: "student.suspended" }, { ...ok, extra: 1 }]) {
      expect(parsedAuditListQuerySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("the outgoing shape (mapper)", () => {
  const row = (over: Partial<AuditEventRow> = {}): AuditEventRow => ({
    _id: new Types.ObjectId(),
    at: new Date("2026-11-17T10:00:00.000Z"),
    actorType: "admin",
    actorId: new Types.ObjectId(ADMIN),
    actorLabel: null,
    action: "student.suspended",
    targetType: "student",
    targetId: new Types.ObjectId(STUDENT),
    before: { status: "approved" },
    after: { status: "suspended" },
    reason: SECRET_REASON,
    meta: { sessionsRevoked: 2 },
    dedupeKey: "secret-internal-key",
    schemaVersion: 1,
    ...over,
  });

  it("the internal reason is NOT part of the object unless it is asked for; nothing internal ever is", () => {
    const names = new Map([[ADMIN, "مسؤول النظام"]]);
    const plain = toAuditEvent(row(), names, { includeReason: false });
    expect("reason" in plain).toBe(false);
    expect(JSON.stringify(plain)).not.toContain(SECRET_REASON);
    expect(Object.keys(plain).sort()).toEqual(["action", "actor", "after", "at", "before", "id", "meta", "target"]);
    expect(JSON.stringify(plain)).not.toMatch(/dedupeKey|secret-internal-key|schemaVersion|passwordHash/);
    const full = toAuditEvent(row(), names, { includeReason: true });
    expect(full.reason).toBe(SECRET_REASON);
    expect(full).toMatchObject({
      at: "2026-11-17T10:00:00.000Z",
      actor: { type: "admin", id: ADMIN, fullName: "مسؤول النظام", label: null },
      target: { type: "student", id: STUDENT },
      before: { status: "approved" },
      after: { status: "suspended" },
      meta: { sessionsRevoked: 2 },
    });
  });

  it("a missing administrator is null, a system actor is its label, a missing reason is null, and meta is a copy", () => {
    expect(toAuditEvent(row(), new Map(), { includeReason: false }).actor.fullName).toBeNull();
    const system = toAuditEvent(row({ actorType: "system", actorId: null, actorLabel: "job", targetType: "system", targetId: null, action: "legacy.proposals.seeded", before: null, after: null, reason: null }), new Map(), { includeReason: true });
    expect(system).toMatchObject({ actor: { type: "system", id: null, fullName: null, label: "job" }, target: { type: "system", id: null }, before: null, after: null, reason: null });
    const source = row();
    const dto = toAuditEvent(source, new Map(), { includeReason: false });
    dto.meta.sessionsRevoked = 99;
    expect(source.meta.sessionsRevoked).toBe(2);
  });
});

describe("the readiness guard of the audit writes (IDX-04)", () => {
  const good: RawAuditIndex = { name: AUDIT_DEDUPE_INDEX, key: { dedupeKey: 1 }, unique: true };

  it("describes exactly what is wrong with an index", () => {
    expect(describeDedupeIndexProblem([good])).toBeNull();
    expect(describeDedupeIndexProblem([])).toBe("missing");
    expect(describeDedupeIndexProblem([{ name: "other_1", key: { x: 1 }, unique: true }])).toBe("missing");
    expect(describeDedupeIndexProblem([{ ...good, key: { dedupeKey: -1 } }])).toBe("wrong_key");
    expect(describeDedupeIndexProblem([{ ...good, key: { dedupeKey: 1, at: 1 } }])).toBe("wrong_key");
    expect(describeDedupeIndexProblem([{ ...good, key: { at: 1 } }])).toBe("wrong_key");
    expect(describeDedupeIndexProblem([{ ...good, unique: false }])).toBe("not_unique");
    expect(describeDedupeIndexProblem([{ name: AUDIT_DEDUPE_INDEX, key: { dedupeKey: 1 } }])).toBe("not_unique");
    expect(describeDedupeIndexProblem([{ ...good, partialFilterExpression: { reason: null } }])).toBe("partial");
    expect(describeDedupeIndexProblem([{ ...good, sparse: true }])).toBe("sparse");
    expect(describeDedupeIndexProblem([{ ...good, expireAfterSeconds: 60 }])).toBe("ttl");
  });

  it("missing or invalid IDX-04 => 503 SERVICE_UNAVAILABLE, every time (a negative answer is never remembered)", async () => {
    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    for (const indexes of [[], [{ ...good, unique: false }], [{ ...good, expireAfterSeconds: 5 }], [{ ...good, partialFilterExpression: { a: 1 } }]]) {
      let calls = 0;
      const guard = createAuditIndexGuard(async () => (calls += 1, indexes));
      for (let i = 0; i < 2; i += 1) {
        await expect(guard()).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
        await expect(guard()).rejects.toBeInstanceOf(AppError);
      }
      expect(calls).toBe(4);
    }
    expect(error.mock.calls.map((call) => String(call[0])).join("\n")).toMatch(/audit\.index_unavailable index=adminAuditLog\.dedupeKey_1 problem=/);
  });

  it("a valid IDX-04 passes and the positive answer is cached; a probe failure is 503 too, logged by its error NAME only", async () => {
    let calls = 0;
    const guard = createAuditIndexGuard(async () => (calls += 1, [good]));
    await guard();
    await guard();
    await guard();
    expect(calls).toBe(1);

    const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
    const broken = createAuditIndexGuard(async () => {
      throw new Error(`connection failed near ${SECRET_REASON}`);
    });
    await expect(broken()).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
    const logged = error.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("audit.readiness_failed error=Error");
    expect(logged).not.toContain(SECRET_REASON);
    expect(logged).not.toContain("connection failed");
  });
});

describe("duplicate-key detection (only the dedupeKey index counts)", () => {
  it("recognises E11000 on dedupeKey, by the key pattern or by the index name; nothing else", () => {
    expect(isDuplicateOnDedupeKey({ code: 11000, keyPattern: { dedupeKey: 1 } })).toBe(true);
    expect(isDuplicateOnDedupeKey({ code: 11000, message: `E11000 duplicate key error collection: x.adminAuditLog index: ${AUDIT_DEDUPE_INDEX} dup key` })).toBe(true);
    expect(isDuplicateOnDedupeKey({ code: 11000, keyPattern: { _id: 1 } })).toBe(false);
    expect(isDuplicateOnDedupeKey({ code: 11000, keyPattern: { dedupeKey: 1, at: 1 } })).toBe(false);
    expect(isDuplicateOnDedupeKey({ code: 11000, message: "duplicate key on index: other_1" })).toBe(false);
    expect(isDuplicateOnDedupeKey({ code: 11001, keyPattern: { dedupeKey: 1 } })).toBe(false);
    expect(isDuplicateOnDedupeKey(new Error("boom"))).toBe(false);
    expect(isDuplicateOnDedupeKey(null)).toBe(false);
    expect(isDuplicateOnDedupeKey("E11000")).toBe(false);
  });
});

describe("the five indexes (IDX-04..08) and the model declaration", () => {
  /** MongoDB's default name of an index: `field_direction` joined by `_`. */
  const defaultName = (key: Record<string, 1 | -1>) => Object.entries(key).map(([field, dir]) => `${field}_${dir}`).join("_");

  it("exactly the five approved indexes, with MongoDB's default names", () => {
    expect(ADMIN_AUDIT_INDEXES.map((i) => [i.name, i.key, i.unique ?? false])).toEqual([
      ["dedupeKey_1", { dedupeKey: 1 }, true],
      ["at_-1__id_-1", { at: -1, _id: -1 }, false],
      ["targetType_1_targetId_1_at_-1__id_-1", { targetType: 1, targetId: 1, at: -1, _id: -1 }, false],
      ["actorId_1_at_-1__id_-1", { actorId: 1, at: -1, _id: -1 }, false],
      ["action_1_at_-1__id_-1", { action: 1, at: -1, _id: -1 }, false],
    ]);
    for (const spec of ADMIN_AUDIT_INDEXES) expect(spec.name).toBe(defaultName(spec.key));
    expect(ADMIN_AUDIT_INDEX_DEFINITIONS).toEqual([{ collection: "adminAuditLog", indexes: ADMIN_AUDIT_INDEXES }]);
  });

  it("only IDX-04 is unique; there is no TTL, no partial filter and no text index", () => {
    expect(ADMIN_AUDIT_INDEXES.filter((i) => i.unique).map((i) => i.name)).toEqual(["dedupeKey_1"]);
    for (const spec of ADMIN_AUDIT_INDEXES) {
      expect(spec.expireAfterSeconds, spec.name).toBeUndefined();
      expect(spec.partialFilterExpression, spec.name).toBeUndefined();
      expect(Object.values(spec.key).every((dir) => dir === 1 || dir === -1), spec.name).toBe(true);
    }
  });

  it("the Mongoose model declares the same indexes, writes one collection, and has no timestamps or version key", () => {
    const declared = AdminAuditEvent.schema.indexes().map(([fields, options]) => ({ fields, name: options?.name, unique: Boolean(options?.unique), ttl: options?.expireAfterSeconds }));
    expect(declared).toEqual(ADMIN_AUDIT_INDEXES.map((i) => ({ fields: i.key, name: i.name, unique: Boolean(i.unique), ttl: undefined })));
    expect(AdminAuditEvent.collection.collectionName).toBe(AUDIT_COLLECTION);
    expect(AdminAuditEvent.schema.options.timestamps).toBe(false);
    expect(AdminAuditEvent.schema.options.versionKey).toBe(false);
    expect(AdminAuditEvent.schema.options.strict).toBe("throw");
    expect(AdminAuditEvent.schema.path("createdAt")).toBeUndefined();
    expect(AdminAuditEvent.schema.path("updatedAt")).toBeUndefined();
  });

  it("the stored fields are exactly the approved ones: no password, token, cookie, session, e-mail, name or phone", () => {
    const paths = Object.keys(AdminAuditEvent.schema.paths).filter((p) => p !== "_id").sort();
    expect(paths).toEqual(["action", "actorId", "actorLabel", "actorType", "after", "at", "before", "dedupeKey", "meta", "reason", "schemaVersion", "targetId", "targetType"].sort());
    const snapshot = Object.keys((AdminAuditEvent.schema.path("before") as unknown as { schema: { paths: Record<string, unknown> } }).schema.paths);
    expect(snapshot).toEqual(["status"]);
    expect([...paths, ...snapshot].join(" ")).not.toMatch(/password|token|cookie|session|secret|email|phone|fullName/i);
  });
});

describe("source hygiene of the audit foundation", () => {
  const dir = join(BACK, "src", "modules", "audit");
  const files = (base: string): string[] => readdirSync(base, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(base, e.name)) : [join(base, e.name)]));
  const sources = files(dir).filter((f) => f.endsWith(".ts"));
  const text = (file: string) => readFileSync(file, "utf8");

  it("the module exists and holds no Arabic letters (AC-LANG-05)", () => {
    expect(sources.length).toBeGreaterThanOrEqual(8);
    for (const file of sources) expect(/[؀-ۿ]/.test(text(file)), file).toBe(false);
  });

  it("it offers no way to change or remove an event: no update/delete/replace/bulk call, no TTL, no drop", () => {
    const forbidden = /\.(updateOne|updateMany|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|findOneAndReplace|replaceOne|bulkWrite|remove|drop|syncIndexes|dropIndex|dropIndexes)\s*\(/;
    for (const file of sources) expect(forbidden.test(text(file)), file).toBe(false);
    for (const file of sources.filter((f) => /audit-indexes\.ts$|admin-audit-event\.model\.ts$|audit\.service\.ts$/.test(f))) expect(/expireAfterSeconds|expires\s*:/.test(text(file)), file).toBe(false);
  });

  // P2-B (student status actions) wires the audit into the admin router, `modules/index.ts` and `app.ts`; everything below is
  // still untouched: teacher approval (best-effort audit is a later, separately approved step), sessions, login, the auth
  // middleware and the memberships service.
  it("it is not wired into teacher approval, sessions, login, the auth middleware or the memberships service", () => {
    const read = (p: string) => readFileSync(join(BACK, "src", p), "utf8");
    for (const file of ["modules/admin/teacher-approval.service.ts", "modules/auth/session.service.ts", "modules/auth/login.service.ts", "modules/auth/auth.middleware.ts", "modules/memberships/memberships.service.ts"]) {
      expect(/audit/i.test(read(file)), file).toBe(false);
    }
  });
});

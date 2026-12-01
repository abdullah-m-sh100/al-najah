import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { executePlan, formatPlan, planIndexes, type IndexWriter } from "../src/maintenance/index-management.js";
import { readOnlyFromConnection } from "../src/maintenance/readonly-db.js";
import { AUDIT_COLLECTION, AUDIT_SCHEMA_VERSION } from "../src/modules/audit/audit.constants.js";
import { AuditInputError, AuditWriteError } from "../src/modules/audit/audit.errors.js";
import { createAuditService, type RecordAuditEventInput } from "../src/modules/audit/audit.service.js";
import { createAuditIndexGuard } from "../src/modules/audit/audit-index-guard.js";
import { ADMIN_AUDIT_INDEX_DEFINITIONS, ADMIN_AUDIT_INDEXES } from "../src/modules/audit/audit-indexes.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import { User } from "../src/modules/auth/models/user.model.js";
import { createUser } from "./helpers/auth-fixtures.js";
import { captureLogs } from "./helpers/auth-api.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { assertTestDatabase, clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P2-A - the audit foundation against `alnajah_test` (the only database these tests may write to): the real
 * indexes, `record` / `has` / `list`, duplicates, the readiness guard, failures, append-only behaviour and the index command.
 */

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reachable = await isTestDatabaseReachable();
const SECRET_REASON = "سبب داخلي سري للمسؤولين فقط";
const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");

const ids = { s1: new Types.ObjectId(), s2: new Types.ObjectId(), s3: new Types.ObjectId(), t1: new Types.ObjectId(), t2: new Types.ObjectId(), t3: new Types.ObjectId() };
const stamp = (n: number) => 1_763_380_000_000 + n;
const T = (n: number) => new Date(Date.UTC(2026, 10, 17, 10, 0, n));

let admin: Types.ObjectId;
const suspendedEvent = (target: Types.ObjectId, n: number, over: Record<string, unknown> = {}): RecordAuditEventInput => ({
  actorType: "admin",
  actorId: admin,
  action: "student.suspended",
  targetType: "student",
  targetId: target,
  before: { status: "approved" },
  after: { status: "suspended" },
  reason: SECRET_REASON,
  meta: { sessionsRevoked: 2 },
  dedupeKey: `student.suspended:${target.toString()}:${stamp(n)}`,
  ...over,
});

const raw = () => mongoose.connection.collection(AUDIT_COLLECTION);
const rawDocs = () => raw().find({}).sort({ _id: 1 }).toArray();
const fingerprint = async () => JSON.stringify(await rawDocs());

/** Names of every index and scan stage in the winning plan of an `explain` (the plan format varies by server version). */
function planStages(node: unknown, acc: { stages: string[]; indexes: string[] } = { stages: [], indexes: [] }) {
  if (Array.isArray(node)) node.forEach((child) => planStages(child, acc));
  else if (typeof node === "object" && node !== null) {
    const record = node as Record<string, unknown>;
    if (typeof record.stage === "string") acc.stages.push(record.stage);
    if (typeof record.indexName === "string") acc.indexes.push(record.indexName);
    Object.values(record).forEach((child) => planStages(child, acc));
  }
  return acc;
}

/** Rebuilds the collection and its indexes exactly as `beforeEach` leaves them (after a test that dropped them). */
async function restoreCollection(): Promise<void> {
  await AdminAuditEvent.createCollection().catch(() => undefined);
  await AdminAuditEvent.createIndexes();
}

describe("the test database is the only one these tests can write to", () => {
  it("a development or unnamed database is refused by the helper that every test goes through (no silent fallback)", () => {
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27017/alnajah_dev")).toThrow(/Refusing to run/);
    expect(() => assertTestDatabase("mongodb://127.0.0.1:27017")).toThrow(/Refusing to run/);
    expect(assertTestDatabase("mongodb://127.0.0.1:27017/alnajah_test")).toBe("alnajah_test");
  });
});

describe.skipIf(!reachable)("the audit service on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), AdminAuditEvent.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await AdminAuditEvent.createIndexes();
    admin = (await createUser({ role: "admin", fullName: "المسؤول الأول", email: "admin.one@example.com" }))._id;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const service = () => createAuditService({ now: () => T(0) });

  // ------------------------------------------------------------------------------------------------ indexes
  it("the connection is a *_test database and the five indexes exist exactly as approved (no TTL, no partial filter)", async () => {
    expect(mongoose.connection.name).toMatch(/_test$/);
    const indexes = await raw().indexes();
    expect(indexes.map((i) => i.name).sort()).toEqual(["_id_", ...ADMIN_AUDIT_INDEXES.map((i) => i.name)].sort());
    for (const spec of ADMIN_AUDIT_INDEXES) {
      const real = indexes.find((i) => i.name === spec.name);
      expect(real?.key, spec.name).toEqual(spec.key);
      expect(Boolean(real?.unique), spec.name).toBe(Boolean(spec.unique));
      expect(real?.expireAfterSeconds, spec.name).toBeUndefined();
      expect(real?.partialFilterExpression, spec.name).toBeUndefined();
    }
    expect(indexes.filter((i) => i.unique && i.name !== "_id_").map((i) => i.name)).toEqual(["dedupeKey_1"]);
    await expect(createAuditIndexGuard()()).resolves.toBeUndefined(); // the real guard accepts the real index
  });

  it("dry-run planning: an absent collection plans five creations, writes nothing, and the writer would create exactly the approved options", async () => {
    try {
      await mongoose.connection.db!.dropCollection(AUDIT_COLLECTION);
      const plan = await planIndexes(readOnlyFromConnection(mongoose.connection), ADMIN_AUDIT_INDEX_DEFINITIONS);
      expect(plan.collections).toMatchObject([{ collection: AUDIT_COLLECTION, exists: false }]);
      expect(plan.counts).toEqual({ exists: 0, missing: 5, conflict: 0 });
      expect(plan.canExecute).toBe(true);
      const text = formatPlan(plan, "preview");
      expect(text).toContain("does not exist yet");
      expect(text).toMatch(/PREVIEW, read-only/);
      // Planning read only: the collection was not created.
      const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      expect(names).not.toContain(AUDIT_COLLECTION);

      // Executing against a recording writer (nothing is created): the exact options of each of the five indexes.
      const calls: Array<{ collection: string; key: Record<string, 1 | -1>; options: Record<string, unknown> }> = [];
      const writer: IndexWriter = { createIndex: async (collection, key, options) => void calls.push({ collection, key, options }) };
      const result = await executePlan(plan, writer, ADMIN_AUDIT_INDEX_DEFINITIONS);
      expect(result.created).toEqual(ADMIN_AUDIT_INDEXES.map((i) => `${AUDIT_COLLECTION}.${i.name}`));
      expect(calls).toHaveLength(5);
      expect(calls.filter((c) => c.options.unique === true).map((c) => c.options.name)).toEqual(["dedupeKey_1"]);
      for (const call of calls) {
        expect(call.collection).toBe(AUDIT_COLLECTION);
        expect(call.options).not.toHaveProperty("expireAfterSeconds");
        expect(call.options).not.toHaveProperty("partialFilterExpression");
      }
    } finally {
      await restoreCollection();
    }
  });

  it("the readiness guard against the real database: absent collection or a non-unique dedupeKey index => 503; the real index => ready", async () => {
    try {
      await mongoose.connection.db!.dropCollection(AUDIT_COLLECTION);
      await expect(createAuditIndexGuard()()).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
      await mongoose.connection.db!.createCollection(AUDIT_COLLECTION);
      await expect(createAuditIndexGuard()()).rejects.toMatchObject({ statusCode: 503 }); // present, but no index at all
      await raw().createIndex({ dedupeKey: 1 }, { name: "dedupeKey_1" }); // right name, NOT unique
      await expect(createAuditIndexGuard()()).rejects.toMatchObject({ statusCode: 503 });
    } finally {
      await mongoose.connection.db!.dropCollection(AUDIT_COLLECTION).catch(() => undefined);
      await restoreCollection();
    }
    await expect(createAuditIndexGuard()()).resolves.toBeUndefined();
  });

  // ------------------------------------------------------------------------------------------------ record / has
  it("record stores one strict document: the approved fields only, real types, the injected time, schema version 1", async () => {
    const result = await service().record(suspendedEvent(ids.s1, 1));
    expect(result.status).toBe("recorded");
    const docs = await rawDocs();
    expect(docs).toHaveLength(1);
    const doc = docs[0]!;
    expect(result).toMatchObject({ id: doc._id.toString() });
    expect(Object.keys(doc).sort()).toEqual(["_id", "action", "actorId", "actorLabel", "actorType", "after", "at", "before", "dedupeKey", "meta", "reason", "schemaVersion", "targetId", "targetType"]);
    expect(doc).toMatchObject({
      actorType: "admin",
      actorLabel: null,
      action: "student.suspended",
      targetType: "student",
      before: { status: "approved" },
      after: { status: "suspended" },
      reason: SECRET_REASON,
      meta: { sessionsRevoked: 2 },
      dedupeKey: `student.suspended:${ids.s1.toString()}:${stamp(1)}`,
      schemaVersion: AUDIT_SCHEMA_VERSION,
    });
    expect(doc.actorId).toBeInstanceOf(Types.ObjectId);
    expect(doc.targetId).toBeInstanceOf(Types.ObjectId);
    expect(doc.at).toEqual(T(0));
    for (const forbidden of ["createdAt", "updatedAt", "__v", "passwordHash", "email", "token"]) expect(doc, forbidden).not.toHaveProperty(forbidden);
  });

  it("a system event and an event without a target are stored; an empty meta stays an empty object", async () => {
    await service().record({ actorType: "system", actorLabel: "workspaces:legacy-proposals", action: "legacy.proposals.seeded", targetType: "system", dedupeKey: "run-2026-11.1", meta: { count: 3 } });
    await service().record({ actorType: "admin", actorId: admin, action: "teacher.approved", targetType: "teacher", targetId: ids.t1, before: { status: "pending_approval" }, after: { status: "approved" }, dedupeKey: `teacher.approved:${ids.t1.toString()}:${stamp(2)}` });
    const [system, teacher] = await rawDocs();
    expect(system).toMatchObject({ actorType: "system", actorId: null, actorLabel: "workspaces:legacy-proposals", targetId: null, before: null, after: null, reason: null, meta: { count: 3 } });
    expect(teacher).toMatchObject({ reason: null, meta: {} });
  });

  it("a repeat of the same transition is `duplicate`, the first event is kept, and the database is the guarantee", async () => {
    const first = await service().record(suspendedEvent(ids.s1, 1));
    expect(first.status).toBe("recorded");
    const again = await service().record(suspendedEvent(ids.s1, 1));
    expect(again).toEqual({ status: "duplicate" });
    // The same key with other content does not replace the first event.
    const different = await service().record(suspendedEvent(ids.s1, 1, { reason: "سبب آخر", meta: { sessionsRevoked: 9 } }));
    expect(different).toEqual({ status: "duplicate" });
    const docs = await rawDocs();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ reason: SECRET_REASON, meta: { sessionsRevoked: 2 } });
    // Below the service: the unique index itself refuses a second document with the key (E11000 on dedupeKey).
    const { _id, ...copy } = docs[0]!;
    void _id;
    await expect(raw().insertOne(copy)).rejects.toMatchObject({ code: 11000, keyPattern: { dedupeKey: 1 } });
    expect(await raw().countDocuments()).toBe(1);
  });

  it("ten concurrent writers of one transition: exactly one `recorded`, nine `duplicate`, one document", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => service().record(suspendedEvent(ids.s2, 5))));
    expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
    expect(results.filter((r) => r.status === "duplicate")).toHaveLength(9);
    expect(await raw().countDocuments()).toBe(1);
    // Different transitions of the same student are different events.
    await service().record(suspendedEvent(ids.s2, 6));
    expect(await raw().countDocuments()).toBe(2);
  });

  it("invalid input is refused before the gate and before any write; the error carries paths and codes, never values", async () => {
    const gate = vi.fn(async () => undefined);
    const guarded = createAuditService({ ensureIndexes: gate });
    const error = await guarded.record(suspendedEvent(ids.s1, 1, { reason: null })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuditInputError);
    expect((error as AuditInputError).issues).toContainEqual({ path: "reason", code: "required" });
    expect(gate).not.toHaveBeenCalled();
    await expect(guarded.record({ ...suspendedEvent(ids.s1, 1), password: "x" } as never)).rejects.toBeInstanceOf(AuditInputError);
    const withSecret = await guarded.record(suspendedEvent(ids.s1, 1, { before: { status: "approved", note: SECRET_REASON } })).catch((e: unknown) => e);
    expect(String((withSecret as Error).message)).not.toContain(SECRET_REASON);
    expect(await raw().countDocuments()).toBe(0);
  });

  it("a missing or invalid IDX-04 => 503 and NOTHING is stored (an unaudited transition cannot slip through)", async () => {
    for (const indexes of [[], [{ name: "dedupeKey_1", key: { dedupeKey: 1 } }]]) {
      const closed = createAuditService({ ensureIndexes: createAuditIndexGuard(async () => indexes) });
      await expect(closed.record(suspendedEvent(ids.s1, 1))).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
      await expect(closed.ensureWritable()).rejects.toMatchObject({ statusCode: 503 });
    }
    expect(await raw().countDocuments()).toBe(0);
    await expect(service().ensureWritable()).resolves.toBeUndefined();
  });

  it("an unavailable storage is a failure (never `duplicate`), carrying the identifiers and the error NAME only", async () => {
    const logs = captureLogs();
    vi.spyOn(AdminAuditEvent, "create").mockRejectedValueOnce(Object.assign(new Error(`connection lost while saving: ${SECRET_REASON}`), { name: "MongoNetworkError" }));
    const error = await service().record(suspendedEvent(ids.s1, 1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuditWriteError);
    expect(error).toMatchObject({ action: "student.suspended", targetType: "student", targetId: ids.s1.toString(), errorName: "MongoNetworkError" });
    const shown = [String((error as Error).message), String(error), JSON.stringify(error), (error as Error).stack ?? ""].join("\n");
    expect(shown).not.toContain(SECRET_REASON);
    expect(shown).not.toContain("connection lost");
    expect(logs.all()).not.toContain(SECRET_REASON);
    expect(await raw().countDocuments()).toBe(0);

    // A duplicate-key error on ANOTHER index is a failure too, not a duplicate transition.
    vi.spyOn(AdminAuditEvent, "create").mockRejectedValueOnce(Object.assign(new Error("E11000"), { code: 11000, keyPattern: { _id: 1 } }));
    await expect(service().record(suspendedEvent(ids.s1, 2))).rejects.toBeInstanceOf(AuditWriteError);
  });

  it("has: true for a recorded key, false otherwise, a bad key is refused, and a storage failure is not `false`", async () => {
    await service().record(suspendedEvent(ids.s1, 1));
    expect(await service().has(`student.suspended:${ids.s1.toString()}:${stamp(1)}`)).toBe(true);
    expect(await service().has(`student.suspended:${ids.s1.toString()}:${stamp(2)}`)).toBe(false);
    expect(await service().has(`student.reactivated:${ids.s1.toString()}:${stamp(1)}`)).toBe(false);
    for (const bad of ["", "a b", "$ne"]) await expect(service().has(bad)).rejects.toBeInstanceOf(AuditInputError);
    await expect(service().has({ $ne: null } as never)).rejects.toBeInstanceOf(AuditInputError);
    vi.spyOn(AdminAuditEvent, "exists").mockRejectedValueOnce(new Error("storage down"));
    await expect(service().has(`student.suspended:${ids.s1.toString()}:${stamp(1)}`)).rejects.toThrow("storage down");
  });

  // ------------------------------------------------------------------------------------------------ list
  /** Eight events: three share one time (the tie-break), one has a vanished administrator, one is a system event. */
  async function seed() {
    const second = (await createUser({ role: "admin", fullName: "المسؤول الثاني", email: "admin.two@example.com" }))._id;
    const gone = new Types.ObjectId();
    let now = T(0);
    const svc = createAuditService({ now: () => now });
    const put = async (at: Date, input: RecordAuditEventInput) => {
      now = at;
      expect((await svc.record(input)).status).toBe("recorded");
    };
    const E: Record<string, RecordAuditEventInput> = {
      E1: suspendedEvent(ids.s1, 1),
      E2: { actorType: "admin", actorId: admin, action: "student.reactivated", targetType: "student", targetId: ids.s1, before: { status: "suspended" }, after: { status: "approved" }, reason: null, meta: {}, dedupeKey: `student.reactivated:${ids.s1.toString()}:${stamp(2)}` },
      E3: suspendedEvent(ids.s2, 3, { actorId: second }),
      E4: { actorType: "admin", actorId: second, action: "teacher.approved", targetType: "teacher", targetId: ids.t1, before: { status: "pending_approval" }, after: { status: "approved" }, dedupeKey: `teacher.approved:${ids.t1.toString()}:${stamp(4)}` },
      E5: { actorType: "admin", actorId: gone, action: "teacher.rejected", targetType: "teacher", targetId: ids.t2, before: { status: "pending_approval" }, after: { status: "rejected" }, reason: "بيانات غير مكتملة", dedupeKey: `teacher.rejected:${ids.t2.toString()}:${stamp(5)}` },
      E6: { actorType: "system", actorLabel: "workspaces:legacy-proposals", action: "legacy.proposals.seeded", targetType: "system", dedupeKey: "run-2026-11.2", meta: { count: 4 } },
      E7: suspendedEvent(ids.s3, 7),
      E8: { actorType: "admin", actorId: admin, action: "teacher.approved", targetType: "teacher", targetId: ids.t3, before: { status: "pending_approval" }, after: { status: "approved" }, dedupeKey: `teacher.approved:${ids.t3.toString()}:${stamp(8)}` },
    };
    const times: Record<string, Date> = { E1: T(1), E2: T(2), E3: T(3), E4: T(3), E5: T(3), E6: T(4), E7: T(5), E8: T(6) };
    for (const name of Object.keys(E)) await put(times[name]!, E[name]!);
    const byKey = new Map((await rawDocs()).map((d) => [d.dedupeKey as string, d._id.toString()]));
    const idOf = (name: string) => byKey.get((E[name] as { dedupeKey: string }).dedupeKey)!;
    return { svc: createAuditService(), E, idOf, second, gone };
  }
  const page = { page: 1, pageSize: 20 };

  it("newest first, stable on equal times (the id breaks the tie), and pages neither overlap nor skip", async () => {
    const { svc, idOf } = await seed();
    const all = await svc.list(page);
    expect(all.events.map((e) => e.id)).toEqual(["E8", "E7", "E6", "E5", "E4", "E3", "E2", "E1"].map(idOf));
    expect(all.pagination).toEqual({ page: 1, pageSize: 20, total: 8, totalPages: 1 });

    const pages = [await svc.list({ page: 1, pageSize: 3 }), await svc.list({ page: 2, pageSize: 3 }), await svc.list({ page: 3, pageSize: 3 }), await svc.list({ page: 4, pageSize: 3 })];
    expect(pages.map((p) => p.events.length)).toEqual([3, 3, 2, 0]);
    expect(pages.map((p) => p.pagination.total)).toEqual([8, 8, 8, 8]);
    expect(pages.map((p) => p.pagination.totalPages)).toEqual([3, 3, 3, 3]);
    expect(pages.flatMap((p) => p.events.map((e) => e.id))).toEqual(all.events.map((e) => e.id));
    expect(new Set(pages.flatMap((p) => p.events.map((e) => e.id))).size).toBe(8);
    // The same answer every time.
    expect((await svc.list({ page: 2, pageSize: 3 })).events.map((e) => e.id)).toEqual(pages[1]!.events.map((e) => e.id));
  });

  it("one filter group: the log of an entity, of an administrator, of an action", async () => {
    const { svc, idOf, second } = await seed();
    expect((await svc.list({ ...page, targetType: "student", targetId: ids.s1.toString() })).events.map((e) => e.id)).toEqual(["E2", "E1"].map(idOf));
    expect((await svc.list({ ...page, targetType: "teacher", targetId: ids.t2.toString() })).events.map((e) => e.id)).toEqual([idOf("E5")]);
    expect((await svc.list({ ...page, actorId: admin.toString() })).events.map((e) => e.id)).toEqual(["E8", "E7", "E2", "E1"].map(idOf));
    expect((await svc.list({ ...page, actorId: second.toString() })).pagination.total).toBe(2);
    expect((await svc.list({ ...page, action: "student.suspended" })).events.map((e) => e.id)).toEqual(["E7", "E3", "E1"].map(idOf));
    expect((await svc.list({ ...page, action: "subject.created" })).events).toEqual([]);
    expect((await svc.list({ ...page, targetType: "student", targetId: new Types.ObjectId().toString() })).pagination.total).toBe(0);
  });

  it("filters are validated again by the service: groups cannot be mixed and no operator can reach the query", async () => {
    const { svc } = await seed();
    const bad: unknown[] = [
      { ...page, actorId: admin.toString(), action: "student.suspended" },
      { ...page, targetType: "student" },
      { ...page, targetId: ids.s1.toString() },
      { ...page, targetType: "student", targetId: ids.s1.toString(), actorId: admin.toString() },
      { ...page, targetType: "student", targetId: { $ne: null } },
      { ...page, actorId: { $ne: null } },
      { ...page, action: { $ne: "x" } },
      { ...page, action: "student.deleted" },
      { ...page, extra: 1 },
      { page: 0, pageSize: 20 },
      { page: 1, pageSize: 51 },
      { page: 1001, pageSize: 20 },
      { page: "1", pageSize: 20 },
    ];
    for (const query of bad) await expect(svc.list(query as never), JSON.stringify(query)).rejects.toBeInstanceOf(AuditInputError);
  });

  it("the internal reason leaves ONLY on request; administrators are named by one batch lookup; vanished and system actors are handled", async () => {
    const { svc, idOf } = await seed();
    const plain = await svc.list(page);
    expect(JSON.stringify(plain)).not.toContain(SECRET_REASON);
    expect(JSON.stringify(plain)).not.toContain("بيانات غير مكتملة");
    for (const event of plain.events) expect(event).not.toHaveProperty("reason");
    expect(JSON.stringify(plain)).not.toMatch(/dedupeKey|schemaVersion|passwordHash|admin\.one@example\.com|admin\.two@example\.com/);

    const full = await svc.list(page, { includeReason: true });
    const byId = new Map(full.events.map((e) => [e.id, e]));
    expect(byId.get(idOf("E1"))).toMatchObject({ reason: SECRET_REASON, actor: { type: "admin", id: admin.toString(), fullName: "المسؤول الأول", label: null }, target: { type: "student", id: ids.s1.toString() } });
    expect(byId.get(idOf("E3"))?.actor.fullName).toBe("المسؤول الثاني");
    expect(byId.get(idOf("E5"))).toMatchObject({ reason: "بيانات غير مكتملة", actor: { type: "admin", fullName: null } }); // administrator gone
    expect(byId.get(idOf("E6"))).toMatchObject({ reason: null, actor: { type: "system", id: null, fullName: null, label: "workspaces:legacy-proposals" }, target: { type: "system", id: null }, meta: { count: 4 } });
    expect(byId.get(idOf("E2"))).toMatchObject({ reason: null, before: { status: "suspended" }, after: { status: "approved" } });
    expect(byId.get(idOf("E1"))?.at).toBe(T(1).toISOString());
  });

  it("an unavailable storage rejects: the log is never silently empty", async () => {
    const { svc } = await seed();
    vi.spyOn(AdminAuditEvent, "countDocuments").mockRejectedValueOnce(new Error("storage down"));
    await expect(svc.list(page)).rejects.toThrow("storage down");
    vi.spyOn(AdminAuditEvent, "find").mockImplementationOnce(() => {
      throw new Error("find failed");
    });
    await expect(svc.list(page)).rejects.toThrow();
  });

  it("every query shape is served by its index: IDX-06 (entity), IDX-07 (actor), IDX-08 (action), IDX-05 (none), never a collection scan", async () => {
    await seed();
    // Enough documents for the planner to prefer the indexes (the plan of a handful of documents is not meaningful).
    const filler = Array.from({ length: 300 }, (_, i) => ({
      at: T(100 + (i % 50)),
      actorType: "admin",
      actorId: i % 7 === 0 ? admin : new Types.ObjectId(),
      actorLabel: null,
      action: i % 3 === 0 ? "teacher.approved" : "student.suspended",
      targetType: i % 3 === 0 ? "teacher" : "student",
      targetId: new Types.ObjectId(),
      before: null,
      after: null,
      reason: null,
      meta: {},
      dedupeKey: `filler-${i}`,
      schemaVersion: 1,
    }));
    await raw().insertMany(filler);
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["entity", { targetType: "student", targetId: ids.s1 }, "targetType_1_targetId_1_at_-1__id_-1"],
      ["actor", { actorId: admin }, "actorId_1_at_-1__id_-1"],
      ["action", { action: "teacher.rejected" }, "action_1_at_-1__id_-1"],
      ["none", {}, "at_-1__id_-1"],
    ];
    for (const [label, filter, expected] of cases) {
      const plan = (await raw().find(filter).sort({ at: -1, _id: -1 }).limit(20).explain("queryPlanner")) as unknown as { queryPlanner: { winningPlan: unknown } };
      const { stages, indexes } = planStages(plan.queryPlanner.winningPlan);
      expect(stages, label).not.toContain("COLLSCAN");
      expect(indexes, label).toContain(expected);
    }
  });

  // ------------------------------------------------------------------------------------------------ append-only
  it("append-only: every update, replace, delete and bulk operation of the model is refused and the log is untouched", async () => {
    await service().record(suspendedEvent(ids.s1, 1));
    const before = await fingerprint();
    const doc = (await AdminAuditEvent.findOne({}))!;
    const attempts: Array<[string, () => Promise<unknown>]> = [
      ["updateOne", () => AdminAuditEvent.updateOne({}, { $set: { reason: null } })],
      ["updateMany", () => AdminAuditEvent.updateMany({}, { $set: { reason: null } })],
      ["findOneAndUpdate", () => AdminAuditEvent.findOneAndUpdate({}, { $set: { reason: null } })],
      ["findOneAndReplace", () => AdminAuditEvent.findOneAndReplace({}, { dedupeKey: "x" } as never)],
      ["replaceOne", () => AdminAuditEvent.replaceOne({}, { dedupeKey: "x" } as never)],
      ["deleteOne", () => AdminAuditEvent.deleteOne({})],
      ["deleteMany", () => AdminAuditEvent.deleteMany({})],
      ["findOneAndDelete", () => AdminAuditEvent.findOneAndDelete({})],
      ["bulkWrite", () => AdminAuditEvent.bulkWrite([{ deleteMany: { filter: {} } }])],
      ["save of an existing event with no change", () => doc.save()],
      ["document.deleteOne", () => doc.deleteOne()],
    ];
    for (const [label, attempt] of attempts) await expect(attempt(), label).rejects.toThrow(/append-only/);
    // A changed field is refused even earlier: every field of an event is immutable (strict mode throws).
    const changed = (await AdminAuditEvent.findOne({}))!;
    changed.set("reason", "changed");
    await expect(changed.save()).rejects.toThrow(/immutable|append-only/);
    expect(await fingerprint()).toBe(before);
    expect(await raw().countDocuments()).toBe(1);
  });

  it("the service offers exactly four operations, none of which changes or removes an event", () => {
    expect(Object.keys(service()).sort()).toEqual(["ensureWritable", "has", "list", "record"]);
  });

  it("the model refuses unknown, secret and malformed content on its own (defence in depth below the service)", async () => {
    const base = { at: T(0), actorType: "admin", actorId: admin, action: "student.suspended", targetType: "student", targetId: ids.s1, dedupeKey: "k1", meta: {}, schemaVersion: 1 };
    await expect(AdminAuditEvent.create({ ...base, passwordHash: "x" } as never)).rejects.toThrow();
    await expect(AdminAuditEvent.create({ ...base, email: "a@b.c" } as never)).rejects.toThrow();
    await expect(AdminAuditEvent.create({ ...base, action: "student.deleted" } as never)).rejects.toThrow();
    await expect(AdminAuditEvent.create({ ...base, meta: { nested: { a: 1 } } } as never)).rejects.toThrow();
    await expect(AdminAuditEvent.create({ ...base, meta: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, i])) } as never)).rejects.toThrow();
    await expect(AdminAuditEvent.create({ ...base, reason: "ع".repeat(501) } as never)).rejects.toThrow();
    expect(await raw().countDocuments()).toBe(0);
    await expect(AdminAuditEvent.create({ ...base, reason: "ع".repeat(500) } as never)).resolves.toBeDefined();
  });
});

// ------------------------------------------------------------------------------------------------------ the index command
describe.skipIf(!reachable)("db:ensure-indexes --scope audit (preview and refusals only: no write)", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [tsx, join(BACK, "src", "maintenance", "ensure-indexes.ts"), ...args], {
      cwd: BACK,
      encoding: "utf8",
      timeout: 90_000,
      env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development", ...env }),
    });

  beforeAll(async () => {
    await connectTestDatabase();
    await AdminAuditEvent.init();
  });
  afterAll(async () => {
    await disconnectTestDatabase();
  });

  it("the default is a read-only preview of exactly the five audit indexes, on the test database", { timeout: 120_000 }, () => {
    const res = run(["--scope", "audit", "--json"]);
    expect(res.status, res.stderr).not.toBe(2);
    const out = JSON.parse(res.stdout);
    expect(out.mode).toBe("preview");
    expect(out.plan.database).toBe("alnajah_test");
    expect(out.plan.collections.map((c: { collection: string }) => c.collection)).toEqual(["adminAuditLog"]);
    expect(out.plan.collections[0].items.map((i: { name: string }) => i.name)).toEqual(ADMIN_AUDIT_INDEXES.map((i) => i.name));
  });

  it("`all` includes the audit scope; an unknown scope names it among the valid ones", { timeout: 120_000 }, () => {
    const all = run(["--scope", "all", "--json"]);
    expect(all.status, all.stderr).not.toBe(2);
    const collections = JSON.parse(all.stdout).plan.collections.map((c: { collection: string }) => c.collection);
    expect(collections).toContain("adminAuditLog");
    expect(collections.filter((c: string) => c === "users")).toHaveLength(1);
    const unknown = run(["--scope", "nope"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/directory, audit, quizzes, assignments, qa, announcements, notifications or all/);
  });

  it("execution is refused on a non-test database without --confirm-database, and in production without --allow-production (before any connection)", { timeout: 120_000 }, () => {
    const dev = run(["--scope", "audit", "--execute"], { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_dev" });
    expect(dev.status).toBe(2);
    expect(dev.stderr).toMatch(/Refusing to create indexes in "alnajah_dev"/);
    expect(dev.stdout).toBe("");
    const wrong = run(["--scope", "audit", "--execute", "--confirm-database", "alnajah_other"], { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_dev" });
    expect(wrong.status).toBe(2);
    const prod = run(["--scope", "audit", "--execute"], { NODE_ENV: "production" });
    expect(prod.status).toBe(2);
    expect(prod.stderr).toMatch(/NODE_ENV=production/);
  });
});

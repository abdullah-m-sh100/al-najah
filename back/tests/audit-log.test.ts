import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { AUDIT_COLLECTION } from "../src/modules/audit/audit.constants.js";
import { createAuditService, type RecordAuditEventInput } from "../src/modules/audit/audit.service.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { createSessionFor, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, captureLogs, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P2-C - `GET /api/v1/admin/audit-log` over the real HTTP stack on `alnajah_test` (contracts 04 section Q, 07 section
 * 7.4, P2 section 13.3, T-P2-15). Every write goes to the test database through fixtures made here.
 */

const reachable = await isTestDatabaseReachable();
const LOG = "/api/v1/admin/audit-log";
/** A recognisable internal reason: admins see it here, nobody else anywhere. */
const REASON = "سبب داخلي للإدارة فقط 4417";

const raw = () => mongoose.connection.collection(AUDIT_COLLECTION);
const collectionNames = async () => (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);

function harness() {
  const clock = fakeClock();
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const audit = createAuditService({ now: clock.now });
  let limiterMs = 0;
  const app = createApp({ auth, adminAudit: audit, adminRateLimiters: createAdminRateLimiters(() => limiterMs) });
  const as = (token: string | null) => (path: string) => {
    const req = request(app).get(path).set("Origin", ORIGIN);
    return token ? req.set("Cookie", cookieHeader(token)) : req;
  };
  return { app, clock, sessions, audit, as, advanceLimiter: (ms: number) => void (limiterMs += ms) };
}
type H = ReturnType<typeof harness>;

describe.skipIf(!reachable)("Sprint 4.5 P2-C - GET /admin/audit-log on alnajah_test", () => {
  let h: H;
  let admin: { user: Awaited<ReturnType<typeof createUser>>; token: string };
  const get = (path: string) => h.as(admin.token)(path);
  let stamp = 1_900_000_000_000;

  /** Records an event through the real service (validated exactly like the status actions' events). */
  async function record(over: Partial<RecordAuditEventInput> & { target?: Types.ObjectId; actor?: Types.ObjectId } = {}) {
    stamp += 1;
    const target = over.target ?? new Types.ObjectId();
    const action = over.action ?? "student.suspended";
    const suspended = action === "student.suspended";
    const input: RecordAuditEventInput = {
      actorType: "admin",
      actorId: over.actor ?? admin.user._id,
      action,
      targetType: action.startsWith("teacher.") ? "teacher" : "student",
      targetId: target,
      before: { status: suspended ? "approved" : action === "student.reactivated" ? "suspended" : "pending_approval" },
      after: { status: suspended ? "suspended" : action === "student.reactivated" ? "approved" : action === "teacher.approved" ? "approved" : "rejected" },
      reason: suspended ? REASON : null,
      meta: suspended ? { sessionsRevoked: 1 } : {},
      dedupeKey: `${action}:${target.toString()}:${stamp}`,
    };
    const result = await h.audit.record(input);
    h.clock.advance(1000);
    return { result, target };
  }

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), StudentProfile.init(), AdminAuditEvent.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await AdminAuditEvent.createCollection().catch(() => undefined);
    await AdminAuditEvent.createIndexes();
    h = harness();
    const user = await createUser({ role: "admin", status: "approved", fullName: "مسؤول السجل" });
    admin = { user, token: (await createSessionFor(h.sessions, user._id)).token };
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("runs on alnajah_test only, with its own fixtures", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
  });

  // ------------------------------------------------------------------------------------------------ authorization
  it("without a session it is 401; a student, a teacher, a pending admin and a suspended admin are 403; nothing leaks", async () => {
    await record();
    expect((await h.as(null)(LOG)).status).toBe(401);
    for (const [role, status] of [["student", "approved"], ["teacher", "approved"], ["admin", "pending_approval"], ["admin", "suspended"]] as const) {
      const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
      const token = (await createSessionFor(h.sessions, user._id)).token;
      const res = await h.as(token)(LOG);
      expect(res.status, `${role}/${status}`).toBe(403);
      expect(JSON.stringify(res.body)).not.toMatch(/4417|events|dedupeKey/);
    }
  });

  it("an approved admin reads the log in the approved envelope, with no-store", async () => {
    await record();
    const res = await get(LOG);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toMatch(/no-store/);
    expect(res.body.success).toBe(true);
    expect(Object.keys(res.body.data).sort()).toEqual(["events", "pagination"]);
    expect(res.body.data.pagination).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
  });

  // ------------------------------------------------------------------------------------------------ shape and privacy
  it("each event has exactly the 04 section Q fields; the reason is there for the admin; no internal field leaves", async () => {
    const { target } = await record();
    const [event] = (await get(LOG)).body.data.events;
    expect(Object.keys(event).sort()).toEqual(["action", "actor", "after", "at", "before", "id", "meta", "reason", "target"]);
    expect(event).toMatchObject({
      action: "student.suspended",
      actor: { type: "admin", id: admin.user._id.toString(), fullName: "مسؤول السجل", label: null },
      target: { type: "student", id: target.toString() },
      before: { status: "approved" },
      after: { status: "suspended" },
      reason: REASON,
      meta: { sessionsRevoked: 1 },
    });
    expect(JSON.stringify(event)).not.toMatch(/dedupeKey|schemaVersion|"_id"|__v|actorLabel|passwordHash|email/);
  });

  it("an actor whose account no longer exists has fullName null; a system actor has its label; names are read in ONE batch", async () => {
    const ghost = new Types.ObjectId();
    await record({ actor: ghost });
    const other = await createUser({ role: "admin", status: "approved", fullName: "مسؤول آخر" });
    await record({ actor: other._id });
    await record();
    stamp += 1;
    await h.audit.record({ actorType: "system", actorLabel: "students-audit-check", action: "legacy.proposals.seeded", targetType: "system", targetId: null, dedupeKey: `run-${stamp}` });

    const ops: string[] = [];
    mongoose.set("debug", (collection: string, method: string) => void ops.push(`${collection}.${method}`));
    let events: Array<{ actor: { type: string; id: string | null; fullName: string | null; label: string | null } }>;
    try {
      events = (await get(LOG)).body.data.events;
    } finally {
      mongoose.set("debug", false);
    }
    expect(ops.filter((op) => op === "users.find"), "one batch lookup of actor names (the session check is a findOne)").toHaveLength(1);
    const byId = new Map(events.map((e) => [e.actor.id, e.actor]));
    expect(byId.get(ghost.toString())?.fullName).toBeNull();
    expect(byId.get(other._id.toString())?.fullName).toBe("مسؤول آخر");
    expect(events.find((e) => e.actor.type === "system")?.actor).toEqual({ type: "system", id: null, fullName: null, label: "students-audit-check" });
  });

  // ------------------------------------------------------------------------------------------------ filters
  it("each filter group alone: (targetType & targetId), actorId, action; no filter is the whole log", async () => {
    const target = new Types.ObjectId();
    const other = await createUser({ role: "admin", status: "approved", fullName: "مسؤول آخر" });
    await record({ target });
    await record({ target, action: "student.reactivated" });
    await record({ actor: other._id });
    await record({ action: "teacher.approved" });

    expect((await get(LOG)).body.data.pagination.total).toBe(4);
    const byTarget = (await get(`${LOG}?targetType=student&targetId=${target.toString()}`)).body.data.events;
    expect(byTarget.map((e: { target: { id: string } }) => e.target.id)).toEqual([target.toString(), target.toString()]);
    const byActor = (await get(`${LOG}?actorId=${other._id.toString()}`)).body.data.events;
    expect(byActor).toHaveLength(1);
    expect(byActor[0].actor.id).toBe(other._id.toString());
    const byAction = (await get(`${LOG}?action=teacher.approved`)).body.data.events;
    expect(byAction.map((e: { action: string }) => e.action)).toEqual(["teacher.approved"]);
    // An upper-case id is the same id.
    expect((await get(`${LOG}?targetType=student&targetId=${target.toString().toUpperCase()}`)).body.data.pagination.total).toBe(2);
    // A target type that does not match the stored one finds nothing.
    expect((await get(`${LOG}?targetType=teacher&targetId=${target.toString()}`)).body.data.events).toEqual([]);
  });

  it("refuses combined groups, half a target, unknown, repeated or object parameters, bad ids and bad enums (400, nothing read)", async () => {
    const id = new Types.ObjectId().toString();
    const bad = [
      `?targetId=${id}`,
      "?targetType=student",
      `?targetType=student&targetId=${id}&actorId=${id}`,
      `?actorId=${id}&action=student.suspended`,
      `?targetType=student&targetId=${id}&action=student.suspended`,
      "?targetType=group",
      "?action=student.deleted",
      "?actorId=nope",
      `?actorId=${id}&actorId=${id}`,
      "?action=student.suspended&action=student.reactivated",
      "?targetId[$ne]=x&targetType=student",
      "?sort=at",
      "?reason=x",
      "?export=csv",
      "?page=1&page=2",
    ];
    for (const query of bad) {
      h.advanceLimiter(61_000);
      const res = await get(`${LOG}${query}`);
      expect(res.status, query).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(Array.isArray(res.body.error.details)).toBe(true);
    }
    expect((await get(`${LOG}?targetId=${id}`)).body.error.details).toEqual([expect.objectContaining({ path: "targetType", code: "invalid_format" })]);
    expect((await get(`${LOG}?actorId=${id}&action=student.suspended`)).body.error.details).toEqual([expect.objectContaining({ code: "invalid_format" })]);
    expect((await get(`${LOG}?sort=at`)).body.error.details).toEqual([expect.objectContaining({ path: "sort", code: "unrecognized_key" })]);
  });

  // ------------------------------------------------------------------------------------------------ pagination and order
  it("pagination: defaults 20, at most 50 per page and page 1000; a page past the end is empty with the true total", async () => {
    for (let i = 0; i < 23; i += 1) await record();
    const first = (await get(LOG)).body.data;
    expect(first.events).toHaveLength(20);
    expect(first.pagination).toEqual({ page: 1, pageSize: 20, total: 23, totalPages: 2 });
    expect((await get(`${LOG}?page=2`)).body.data.events).toHaveLength(3);
    expect((await get(`${LOG}?pageSize=50`)).body.data.events).toHaveLength(23);
    const far = (await get(`${LOG}?page=1000`)).body.data;
    expect(far.events).toEqual([]);
    expect(far.pagination).toEqual({ page: 1000, pageSize: 20, total: 23, totalPages: 2 });
    for (const query of ["?page=0", "?page=-1", "?page=1001", "?page=1.5", "?page=01", "?pageSize=0", "?pageSize=51", "?pageSize=abc"]) {
      expect((await get(`${LOG}${query}`)).status, query).toBe(400);
    }
  });

  it("newest first by at, and _id breaks a tie: equal times keep one deterministic order across pages", async () => {
    const at = new Date("2031-07-01T00:00:00Z");
    const ids = Array.from({ length: 5 }, () => new Types.ObjectId());
    for (const [i, _id] of ids.entries()) {
      await raw().insertOne({
        _id, at, actorType: "admin", actorId: admin.user._id, actorLabel: null, action: "student.suspended", targetType: "student", targetId: new Types.ObjectId(),
        before: { status: "approved" }, after: { status: "suspended" }, reason: REASON, meta: {}, dedupeKey: `tie-${i}`, schemaVersion: 1,
      });
    }
    await raw().insertOne({
      at: new Date("2031-07-02T00:00:00Z"), actorType: "admin", actorId: admin.user._id, actorLabel: null, action: "student.reactivated", targetType: "student", targetId: new Types.ObjectId(),
      before: { status: "suspended" }, after: { status: "approved" }, reason: null, meta: {}, dedupeKey: "newest", schemaVersion: 1,
    });
    const page1 = (await get(`${LOG}?pageSize=3`)).body.data.events.map((e: { id: string }) => e.id);
    const page2 = (await get(`${LOG}?pageSize=3&page=2`)).body.data.events.map((e: { id: string }) => e.id);
    const tied = [...ids].map(String).sort().reverse();
    expect([...page1, ...page2].slice(1)).toEqual(tied);
    expect((await get(`${LOG}?pageSize=3`)).body.data.events[0].action).toBe("student.reactivated");
  });

  // ------------------------------------------------------------------------------------------------ storage states
  it("a missing adminAuditLog is an empty page (no 503), and reading it does not create the collection", async () => {
    await mongoose.connection.db!.dropCollection(AUDIT_COLLECTION);
    const res = await get(LOG);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ events: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
    expect((await get(`${LOG}?action=student.suspended`)).status).toBe(200);
    expect(await collectionNames()).not.toContain(AUDIT_COLLECTION);
  });

  it("a database failure is a generic 500: no driver text, credentials, stack or reason in the answer or the logs", async () => {
    await record();
    const logs = captureLogs();
    vi.spyOn(AdminAuditEvent, "countDocuments").mockRejectedValueOnce(
      Object.assign(new Error(`connection to mongodb://user:secret@db.internal failed near ${REASON}`), { name: "MongoNetworkError" }) as never,
    );
    const res = await get(LOG);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" } });
    expect(JSON.stringify([res.body, res.headers])).not.toMatch(/mongodb:|secret|db\.internal|4417|stack/i);
    expect(logs.all()).not.toMatch(/secret|4417/);
  });

  // ------------------------------------------------------------------------------------------------ read only
  it("there is no write route: POST, PUT, PATCH and DELETE on the log are 404 and the log is unchanged", async () => {
    await record();
    const before = JSON.stringify(await raw().find({}).sort({ _id: 1 }).toArray());
    for (const method of ["post", "put", "patch", "delete"] as const) {
      for (const path of [LOG, `${LOG}/x`, `${LOG}/export`]) {
        const res = await request(h.app)[method](path).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token)).set("Content-Type", "application/json").send("{}");
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
    expect((await get(`${LOG}/export`)).status).toBe(404);
    expect(JSON.stringify(await raw().find({}).sort({ _id: 1 }).toArray())).toBe(before);
  });

  it("each query shape of the route is served by its own index (no collection scan)", async () => {
    const target = new Types.ObjectId();
    for (let i = 0; i < 40; i += 1) await record({ target: i % 4 === 0 ? target : new Types.ObjectId(), action: i % 3 === 0 ? "teacher.approved" : "student.suspended" });
    const plans: Array<[Record<string, unknown>, string]> = [
      [{}, "at_-1__id_-1"],
      [{ targetType: "student", targetId: target }, "targetType_1_targetId_1_at_-1__id_-1"],
      [{ actorId: admin.user._id }, "actorId_1_at_-1__id_-1"],
      [{ action: "teacher.approved" }, "action_1_at_-1__id_-1"],
    ];
    for (const [filter, index] of plans) {
      const text = JSON.stringify(await AdminAuditEvent.find(filter).sort({ at: -1, _id: -1 }).limit(20).explain("queryPlanner"));
      expect(text, index).toContain(index);
      expect(text, index).not.toContain("COLLSCAN");
    }
  });

  it("the read budget applies (120 per minute per admin)", async () => {
    for (let i = 0; i < 120; i += 1) expect((await get(LOG)).status).toBe(200);
    expect((await get(LOG)).status).toBe(429);
  });
});

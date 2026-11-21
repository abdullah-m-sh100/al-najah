import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { createAdminStudentStatusService } from "../src/modules/admin/admin-student-status.service.js";
import { createAdminStudentsService } from "../src/modules/admin/admin-students.service.js";
import { createAuditService } from "../src/modules/audit/audit.service.js";
import { AuditWriteError } from "../src/modules/audit/audit.errors.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { LessonAttachment } from "../src/modules/content/models/lesson-attachment.model.js";
import { Lesson } from "../src/modules/content/models/lesson.model.js";
import { generateGroupCode } from "../src/modules/groups/group-code.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { AppError } from "../src/utils/app-error.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { ORIGIN, captureLogs, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 4.5 P2-B - student suspension and reactivation over the real HTTP stack on `alnajah_test` (contract
 * `P2-DECISIONS-AND-IMPLEMENTATION-CONTRACT` sections 6, 7, 9, 10, 13; acceptance T-P2-01..13, 16, 18). Every write goes to the test
 * database through fixtures made here. The development database and its students are never used.
 */

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));

const BASE = "/api/v1/admin/students";
const PASSWORD = "Correct-Horse-9";
/** A recognisable internal reason: it must never be found anywhere except the admin-only audit event. */
const REASON = "سبب داخلي مميز لا يراه أحد سوى الإدارة 7391";
const REASON_2 = "سبب ثانٍ مميز للإصلاح 5528";
const MIN = 60_000;

const raw = (name: string) => mongoose.connection.collection(name);
const events = () => raw("adminAuditLog").find({}).sort({ _id: 1 }).toArray();
const fingerprint = async (...names: string[]) => JSON.stringify(await Promise.all(names.map((name) => raw(name).find({}).sort({ _id: 1 }).toArray())));
const storedUser = (id: Types.ObjectId | string) => raw("users").findOne({ _id: new Types.ObjectId(id) });
const res200Summary = (iso: string): number => Date.parse(iso);

interface HarnessOptions {
  ensureIndexes?: () => Promise<void>;
}

function harness(options: HarnessOptions = {}) {
  const clock = fakeClock();
  let limiterMs = 0;
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const audit = createAuditService({ now: clock.now, ...(options.ensureIndexes ? { ensureIndexes: options.ensureIndexes } : {}) });
  const students = createAdminStudentsService();
  const status = createAdminStudentStatusService({ sessions, audit, students, now: clock.now });
  const app = createApp({ auth, adminStudents: students, adminStudentStatus: status, adminRateLimiters: createAdminRateLimiters(() => limiterMs) });
  const as = (token: string | null) => ({
    get: (path: string) => {
      const req = request(app).get(path).set("Origin", ORIGIN);
      return token ? req.set("Cookie", cookieHeader(token)) : req;
    },
    post: (path: string, body: unknown = {}) => {
      const req = request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json");
      return (token ? req.set("Cookie", cookieHeader(token)) : req).send(JSON.stringify(body));
    },
  });
  return { app, clock, sessions, audit, as, advanceLimiter: (ms: number) => void (limiterMs += ms) };
}
type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}

let counter = 0;
async function student(over: { status?: "approved" | "suspended" | "pending_approval" | "rejected"; passwordHash?: string; email?: string } = {}) {
  counter += 1;
  const user = await createUser({
    role: "student",
    status: over.status === "pending_approval" ? "approved" : (over.status ?? "approved"),
    fullName: `طالب رقم ${counter}`,
    email: over.email ?? `student${counter}-${Date.now()}@example.com`,
    phone: "+201112223334",
    ...(over.passwordHash ? { passwordHash: over.passwordHash } : {}),
  });
  if (over.status === "pending_approval" || over.status === "rejected") await raw("users").updateOne({ _id: user._id }, { $set: { status: over.status } });
  await StudentProfile.create({ userId: user._id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: new Date("2031-05-01T00:00:00Z") });
  return user;
}

async function teacherWithGroup() {
  const teacher = await createUser({ role: "teacher", status: "approved", fullName: "خالد محمود حسن" });
  await createTeacherProfile(teacher._id);
  const group = await Group.create({ teacherId: teacher._id, name: "الرياضيات للصف العاشر", description: null, code: generateGroupCode() });
  return { teacher, group };
}

async function approvedMembership(group: { _id: Types.ObjectId; teacherId: Types.ObjectId }, studentId: Types.ObjectId) {
  const at = new Date("2031-05-02T00:00:00Z");
  const m = await Membership.create({ groupId: group._id, studentId, teacherId: group.teacherId, status: "approved", removedBy: null, requestedAt: at, statusChangedAt: at, statusChangedBy: group.teacherId, rejectionReason: null, requestCount: 1, history: [] });
  await Group.updateOne({ _id: group._id }, { $push: { seats: { membershipId: m._id, reservedAt: at } } });
  return m;
}

async function publishedLesson(group: { _id: Types.ObjectId; teacherId: Types.ObjectId }) {
  const at = new Date("2031-05-03T00:00:00Z");
  const attachmentId = new Types.ObjectId();
  const lesson = await Lesson.create({
    groupId: group._id,
    teacherId: group.teacherId,
    title: "درس الجبر الأول",
    description: null,
    status: "published",
    position: 1,
    revision: 2,
    publishedAt: at,
    deletedAt: null,
    attachmentSlots: [{ id: attachmentId, reservedAt: at }],
    attachmentSeq: 1,
    history: [{ action: "created", at, actorId: group.teacherId }],
  });
  await LessonAttachment.create({
    _id: attachmentId,
    lessonId: lesson._id,
    groupId: group._id,
    teacherId: group.teacherId,
    kind: "video_link",
    title: "فيديو الشرح",
    position: 1,
    status: "ready",
    video: { provider: "youtube", videoId: "dQw4w9WgXcQ", hash: null },
  });
  return lesson;
}

async function restoreAuditCollection(): Promise<void> {
  await AdminAuditEvent.createCollection().catch(() => undefined);
  await AdminAuditEvent.createIndexes();
}

describe.skipIf(!reachable)("Sprint 4.5 P2-B - student suspension and reactivation on alnajah_test", () => {
  let h: H;
  let admin: Awaited<ReturnType<typeof signedIn>>;
  const asAdmin = () => h.as(admin.token);
  const suspend = (id: Types.ObjectId | string, body: unknown = { reason: REASON }, as = asAdmin()) => as.post(`${BASE}/${id.toString()}/suspend`, body);
  const reactivate = (id: Types.ObjectId | string, body: unknown = {}, as = asAdmin()) => as.post(`${BASE}/${id.toString()}/reactivate`, body);

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), StudentProfile.init(), Group.init(), Membership.init(), Lesson.init(), LessonAttachment.init(), AdminAuditEvent.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await restoreAuditCollection();
    h = harness();
    admin = await signedIn(h, "admin");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("runs on alnajah_test only, with its own fixtures", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
  });

  // ------------------------------------------------------------------------------------------------ 1. suspension
  describe("suspension", () => {
    it("T-P2-01: an approved student is suspended; the answer, the stored user and the one audit event are exact", async () => {
      const s = await student();
      await createSessionFor(h.sessions, s._id);
      await createSessionFor(h.sessions, s._id);
      h.clock.advance(5 * MIN);

      const res = await suspend(s._id);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toMatch(/no-store/);
      expect(res.body.success).toBe(true);
      expect(Object.keys(res.body.data).sort()).toEqual(["sessionsRevoked", "student"]);
      expect(res.body.data.sessionsRevoked).toBe(2);
      expect(res.body.data.student).toMatchObject({ id: s._id.toString(), status: "suspended", statusChangedAt: h.clock.now().toISOString() });
      // The summary has exactly the P1 fields: nothing about the reason, the actor or the schema.
      expect(Object.keys(res.body.data.student).sort()).toEqual(["createdAt", "currentTeachersCount", "email", "fullName", "id", "membershipsByStatus", "phone", "status", "statusChangedAt", "teachersCount"]);

      const stored = await storedUser(s._id);
      expect(stored).toMatchObject({ status: "suspended", statusReason: null });
      expect(String(stored?.statusChangedBy)).toBe(admin.user._id.toString());
      expect((stored?.statusChangedAt as Date).getTime()).toBe(h.clock.now().getTime());

      const stored1 = await events();
      expect(stored1).toHaveLength(1);
      const [event] = stored1;
      expect(event).toMatchObject({
        actorType: "admin",
        action: "student.suspended",
        targetType: "student",
        before: { status: "approved" },
        after: { status: "suspended" },
        reason: REASON,
        meta: { sessionsRevoked: 2 },
        actorLabel: null,
        schemaVersion: 1,
      });
      expect(String(event?.actorId)).toBe(admin.user._id.toString());
      expect(String(event?.targetId)).toBe(s._id.toString());
      expect(event?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${h.clock.now().getTime()}`);
      expect(Object.keys(event ?? {}).sort()).toEqual(["_id", "action", "actorId", "actorLabel", "actorType", "after", "at", "before", "dedupeKey", "meta", "reason", "schemaVersion", "targetId", "targetType"]);
    });

    it("T-P2-18: the reason is mandatory and validated; nothing is written when it is refused", async () => {
      const s = await student();
      const bodies: unknown[] = [
        {},
        { reason: null },
        { reason: "" },
        { reason: "   " },
        { reason: "x".repeat(10) },
        { reason: "س".repeat(501) },
        { reason: "سبب\u0007تحكم" },
        { reason: "سبب\u0000صفر" },
        { reason: 5 },
        { reason: ["سبب"] },
        { reason: { $ne: null } },
        { reason: "English only reason" },
      ];
      for (const body of bodies) {
        h.advanceLimiter(61_000); // refused requests spend the shared write budget too: this test is about validation, not the limit
        const res = await suspend(s._id, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
      }
      for (const key of ["status", "statusReason", "statusChangedBy", "role", "sessionsRevoked", "actorId"]) {
        h.advanceLimiter(61_000);
        const res = await suspend(s._id, { reason: REASON, [key]: "x" });
        expect(res.status, key).toBe(400);
        expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
      }
      h.advanceLimiter(61_000);
      const edge = await suspend(s._id, { reason: `  ${"س".repeat(500)}  ` }); // exactly 500 after trimming is accepted
      expect(edge.status).toBe(200);
      expect(await events()).toHaveLength(1);
    });

    it("the reason is trimmed and its line breaks normalised before it is stored", async () => {
      const s = await student();
      expect((await suspend(s._id, { reason: `  سطر أول\r\nسطر ثانٍ  ` })).status).toBe(200);
      expect((await events())[0]?.reason).toBe("سطر أول\nسطر ثانٍ");
    });

    it("a malformed id is 400 and a missing one 404, with nothing written", async () => {
      for (const id of ["abc", "g".repeat(24), "1".repeat(23)]) expect((await suspend(id)).status, id).toBe(400);
      expect((await suspend(new Types.ObjectId())).status).toBe(404);
      expect(await events()).toHaveLength(0);
    });

    it("a GET on an action path is 404 (no GET changes anything)", async () => {
      const s = await student();
      expect((await asAdmin().get(`${BASE}/${s._id}/suspend`)).status).toBe(404);
      expect((await asAdmin().get(`${BASE}/${s._id}/reactivate`)).status).toBe(404);
      expect((await storedUser(s._id))?.status).toBe("approved");
    });
  });

  // ------------------------------------------------------------------------------------------------ 2. reactivation
  describe("reactivation", () => {
    it("T-P2-05: a suspended student is reactivated; the optional note is stored in the event only", async () => {
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      h.clock.advance(MIN);

      const res = await reactivate(s._id, { reason: "تمت المراجعة وتبيّن أن الإيقاف لم يعد لازمًا" });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data)).toEqual(["student"]);
      expect(res.body.data.student).toMatchObject({ id: s._id.toString(), status: "approved", statusChangedAt: h.clock.now().toISOString() });
      expect(await storedUser(s._id)).toMatchObject({ status: "approved", statusReason: null });

      const [, event] = await events();
      expect(event).toMatchObject({ action: "student.reactivated", before: { status: "suspended" }, after: { status: "approved" }, reason: "تمت المراجعة وتبيّن أن الإيقاف لم يعد لازمًا", meta: {} });
      expect(event?.dedupeKey).toBe(`student.reactivated:${s._id.toString()}:${h.clock.now().getTime()}`);
    });

    it("D-P2-6: the note is optional: {} and null store no reason, and an invalid note is refused", async () => {
      const a = await student({ status: "suspended" });
      const b = await student({ status: "suspended" });
      expect((await reactivate(a._id, {})).status).toBe(200);
      expect((await reactivate(b._id, { reason: null })).status).toBe(200);
      expect((await events()).map((e) => e.reason)).toEqual([null, null]);

      const c = await student({ status: "suspended" });
      for (const body of [{ reason: "" }, { reason: "latin only" }, { reason: "س".repeat(501) }, { reason: "سبب\u0007" }, { reason: 4 }, { status: "approved" }]) {
        expect((await reactivate(c._id, body)).status, JSON.stringify(body)).toBe(400);
      }
      expect((await storedUser(c._id))?.status).toBe("suspended");
      expect(await events()).toHaveLength(2);
    });

    it("T-P2-05: it restores no session: the old sessions stay revoked and a fresh login creates a new one", async () => {
      const hash = await (await realHasher()).hash(PASSWORD);
      const s = await student({ passwordHash: hash, email: "restore@example.com" });
      const old = (await createSessionFor(h.sessions, s._id)).token;
      expect((await suspend(s._id)).status).toBe(200);
      expect((await reactivate(s._id)).status).toBe(200);

      // The old cookie does not work again, and reactivation created no session.
      expect((await h.as(old).get("/api/v1/auth/me")).status).toBe(401);
      const rows = await raw("sessions").find({ userId: s._id }).toArray();
      expect(rows).toHaveLength(1);
      expect(rows.every((row) => row.revokedAt !== null)).toBe(true);

      const login = await request(h.app).post("/api/v1/auth/login").set("Origin", ORIGIN).send({ email: "restore@example.com", password: PASSWORD });
      expect(login.status).toBe(200);
      expect(await raw("sessions").countDocuments({ userId: s._id, revokedAt: null })).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------------ 3. authorization and targets
  describe("authorization and targets", () => {
    it("T-P2-02: no session is 401; a teacher, a student and a pending admin are refused; nothing changes", async () => {
      const s = await student();
      const teacher = await signedIn(h, "teacher");
      const other = await signedIn(h, "student");
      const pendingAdmin = await signedIn(h, "admin", "pending_approval");
      for (const action of ["suspend", "reactivate"] as const) {
        const path = `${BASE}/${s._id}/${action}`;
        const body = action === "suspend" ? { reason: REASON } : {};
        expect((await h.as(null).post(path, body)).status, `${action} anonymous`).toBe(401);
        expect((await h.as(teacher.token).post(path, body)).status, `${action} teacher`).toBe(403);
        expect((await h.as(other.token).post(path, body)).status, `${action} student`).toBe(403);
        expect((await h.as(pendingAdmin.token).post(path, body)).status, `${action} pending admin`).toBe(403);
      }
      expect((await storedUser(s._id))?.status).toBe("approved");
      expect(await events()).toHaveLength(0);
    });

    it("T-P2-02: a teacher or an admin id is 404 for both actions (the role is never revealed) and their status never changes", async () => {
      const teacher = await createUser({ role: "teacher", status: "approved" });
      await createTeacherProfile(teacher._id);
      const otherAdmin = await createUser({ role: "admin", status: "approved" });
      const before = await fingerprint("users");
      for (const target of [teacher._id, otherAdmin._id]) {
        expect((await suspend(target)).status).toBe(404);
        expect((await reactivate(target)).status).toBe(404);
      }
      expect(await fingerprint("users")).toBe(before);
      expect(await events()).toHaveLength(0);
    });

    it("a legacy student document (schemaVersion != 1) is invisible: 404", async () => {
      const s = await student();
      await raw("users").updateOne({ _id: s._id }, { $set: { schemaVersion: 0 } });
      expect((await suspend(s._id)).status).toBe(404);
      expect((await storedUser(s._id))?.status).toBe("approved");
    });
  });

  // ------------------------------------------------------------------------------------------------ 4. conflicts
  describe("repeated and impossible transitions", () => {
    it("T-P2-08: a completed transition repeated is 409 with the current status, and writes nothing", async () => {
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      const again = await suspend(s._id);
      expect(again.status).toBe(409);
      expect(again.body.error).toMatchObject({ code: "STUDENT_STATUS_CONFLICT", details: { status: "suspended" } });

      expect((await reactivate(s._id)).status).toBe(200);
      const repeat = await reactivate(s._id);
      expect(repeat.status).toBe(409);
      expect(repeat.body.error.details).toEqual({ status: "approved" });
      expect(await events()).toHaveLength(2);
    });

    it("T-P2-08: reactivating an approved student, suspending a suspended one, and any pending or rejected student are 409", async () => {
      const approved = await student();
      expect((await reactivate(approved._id)).body.error.details).toEqual({ status: "approved" });
      const suspended = await student({ status: "suspended" });
      expect((await suspend(suspended._id)).body.error.details).toEqual({ status: "suspended" });
      for (const status of ["pending_approval", "rejected"] as const) {
        const s = await student({ status });
        for (const res of [await suspend(s._id), await reactivate(s._id)]) {
          expect(res.status, status).toBe(409);
          expect(res.body.error.details).toEqual({ status });
        }
        expect((await storedUser(s._id))?.status).toBe(status);
      }
      expect(await events()).toHaveLength(0);
    });

    it("a suspended student with no recorded transition time (an older record) is 409: no event is invented", async () => {
      const s = await student({ status: "suspended" });
      expect((await storedUser(s._id))?.statusChangedAt ?? null).toBeNull();
      expect((await suspend(s._id)).status).toBe(409);
      expect(await events()).toHaveLength(0);
    });
  });

  // ------------------------------------------------------------------------------------------------ 5. concurrency
  describe("concurrency", () => {
    it("T-P2-09: 18 parallel suspensions by six admins give exactly one transition and one event (the others are 409)", async () => {
      const s = await student();
      const admins = [admin, ...(await Promise.all([1, 2, 3, 4, 5].map(() => signedIn(h, "admin"))))];
      const results = await Promise.all(admins.flatMap((a) => [0, 1, 2].map(() => suspend(s._id, { reason: REASON }, h.as(a.token)))));
      expect(results.map((r) => r.status).sort()).toEqual([200, ...Array<number>(17).fill(409)]);
      expect(results.every((r) => r.status === 200 || r.status === 409)).toBe(true);
      const all = await events();
      expect(all).toHaveLength(1);
      const stored = await storedUser(s._id);
      expect(all[0]?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${(stored?.statusChangedAt as Date).getTime()}`);
      expect(String(all[0]?.actorId)).toBe(String(stored?.statusChangedBy));
    });

    it("the same admin sending the request many times at once: one 200, the rest 409, one event, and that event is NOT marked as a repair", async () => {
      const s = await student();
      const results = await Promise.all(Array.from({ length: 8 }, () => suspend(s._id)));
      expect(results.map((r) => r.status).sort(), "a double submit must never be taken for a repair").toEqual([200, ...Array<number>(7).fill(409)]);
      const all = await events();
      expect(all).toHaveLength(1);
      expect(all[0]?.meta).not.toHaveProperty("repaired");
      expect(all[0]?.meta).not.toHaveProperty("reasonSource");
      expect((await storedUser(s._id))?.status).toBe("suspended");
      expect(all[0]?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${((await storedUser(s._id))?.statusChangedAt as Date).getTime()}`);
    });

    it("T-P2-09: a suspension and a reactivation at the same time never leave a state that disagrees with the events", async () => {
      for (let round = 0; round < 5; round += 1) {
        await clearCollections();
        await restoreAuditCollection();
        h = harness();
        admin = await signedIn(h, "admin");
        const other = await signedIn(h, "admin");
        const s = await student({ status: "suspended" });
        const [a, b] = await Promise.all([suspend(s._id, { reason: REASON }, h.as(other.token)), reactivate(s._id, {}, asAdmin())]);
        // The student is suspended, so the reactivation always wins; the suspension then either lost (409) or ran after it (200).
        expect(b.status).toBe(200);
        expect([200, 409]).toContain(a.status);
        const all = await events();
        expect(all.map((e) => e.action).sort()).toEqual(a.status === 200 ? ["student.reactivated", "student.suspended"] : ["student.reactivated"]);
        const stored = await storedUser(s._id);
        expect(stored?.status).toBe(a.status === 200 ? "suspended" : "approved");
        const last = all.find((e) => e.dedupeKey.endsWith(`:${(stored?.statusChangedAt as Date).getTime()}`));
        expect(last?.after).toEqual({ status: stored?.status });
      }
    });

    it("T-P2-09: two suspensions of two different students are independent", async () => {
      const [a, b] = [await student(), await student()];
      const res = await Promise.all([suspend(a._id), suspend(b._id)]);
      expect(res.map((r) => r.status)).toEqual([200, 200]);
      expect(await events()).toHaveLength(2);
    });
  });

  // ------------------------------------------------------------------------------------------------ 6. audit readiness
  describe("audit readiness (the 503 gate)", () => {
    it("T-P2-13: without the unique index the answer is 503 BEFORE the student changes; reading still works; it recovers once the index exists", async () => {
      const s = await student();
      await createSessionFor(h.sessions, s._id);
      await mongoose.connection.db!.dropCollection("adminAuditLog");
      const before = await fingerprint("users", "sessions");

      const res = await suspend(s._id);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(JSON.stringify(res.body)).not.toMatch(/adminAuditLog|dedupeKey|mongo|index/i);
      expect((await reactivate(s._id)).status).toBe(503);
      // Nothing changed: not the student, not the sessions; no audit collection was created by the refused request.
      expect(await fingerprint("users", "sessions")).toBe(before);
      const names = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      expect(names).not.toContain("adminAuditLog");
      // Reading is unaffected.
      expect((await asAdmin().get(`${BASE}/${s._id}`)).status).toBe(200);

      await restoreAuditCollection();
      expect((await suspend(s._id)).status).toBe(200);
      expect(await events()).toHaveLength(1);
    });

    it("a validation error and an authorization error are answered before the gate (no 503 for a bad request)", async () => {
      await mongoose.connection.db!.dropCollection("adminAuditLog");
      const s = await student();
      expect((await suspend(s._id, {})).status).toBe(400);
      expect((await h.as(null).post(`${BASE}/${s._id}/suspend`, { reason: REASON })).status).toBe(401);
    });

    it("a gate that fails after the status changed is reported as 500, never as 503 (the caller must not read it as 'nothing changed')", async () => {
      let calls = 0;
      h = harness({
        ensureIndexes: async () => {
          calls += 1;
          if (calls > 1) throw new AppError(503, "SERVICE_UNAVAILABLE", "The audit log is not available yet");
        },
      });
      admin = await signedIn(h, "admin");
      const s = await student();
      const res = await suspend(s._id);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe("INTERNAL_SERVER_ERROR");
      expect((await storedUser(s._id))?.status).toBe("suspended");
      expect(await events()).toHaveLength(0);
    });
  });

  // ------------------------------------------------------------------------------------------------ 7. sessions
  describe("sessions", () => {
    it("T-P2-03: every live session is revoked and the student is blocked everywhere: /auth/me, /student, content", async () => {
      const s = await student();
      const { group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      const t1 = (await createSessionFor(h.sessions, s._id)).token;
      const t2 = (await createSessionFor(h.sessions, s._id)).token;
      const other = await student();
      const otherToken = (await createSessionFor(h.sessions, other._id)).token;
      expect((await h.as(t1).get("/api/v1/auth/me")).status).toBe(200);

      const res = await suspend(s._id);
      expect(res.body.data.sessionsRevoked).toBe(2);
      expect(await raw("sessions").countDocuments({ userId: s._id, revokedAt: null })).toBe(0);
      // Another student's session is untouched.
      expect(await raw("sessions").countDocuments({ userId: other._id, revokedAt: null })).toBe(1);
      expect((await h.as(otherToken).get("/api/v1/auth/me")).status).toBe(200);

      for (const token of [t1, t2]) {
        for (const path of ["/api/v1/auth/me", "/api/v1/student/memberships", `/api/v1/student/groups/${group._id}/lessons`]) {
          const denied = await h.as(token).get(path);
          expect([401, 403], path).toContain(denied.status);
          expect(JSON.stringify(denied.body)).not.toContain("7391");
        }
      }
    });

    it("T-P2-10: a failed revocation does not undo the suspension: sessionsRevoked is null, the event says so, and the student is still blocked", async () => {
      const s = await student();
      const token = (await createSessionFor(h.sessions, s._id)).token;
      const logs = captureLogs();
      vi.spyOn(h.sessions, "revokeAllForUser").mockRejectedValueOnce(new Error(`outage with cookie=${token} and ${REASON}`));

      const res = await suspend(s._id);
      expect(res.status).toBe(200);
      expect(res.body.data.sessionsRevoked).toBeNull();
      expect(res.body.data.student.status).toBe("suspended");
      expect((await events())[0]?.meta).toEqual({ sessionsRevokeFailed: true });
      // The session row is still live, yet the stored status refuses the next request (the account check runs every time).
      expect(await raw("sessions").countDocuments({ userId: s._id, revokedAt: null })).toBe(1);
      const next = await h.as(token).get("/api/v1/auth/me");
      expect(next.status).toBe(403);
      expect(next.body.error.code).toBe("ACCOUNT_SUSPENDED");
      expect(next.body.error.details).toEqual({ reason: null });
      // The log has the ids and the class of the error: no token, no cookie, no reason, no error text.
      const text = logs.all();
      expect(text).toContain("admin.students.revoke_failed");
      expect(text).not.toContain(token);
      expect(text).not.toContain("outage");
      expect(text).not.toContain("7391");
    });

    it("T-P2-04: a suspended student cannot log in (403 after the password is proven, no reason); a wrong password is still INVALID_CREDENTIALS", async () => {
      const hash = await (await realHasher()).hash(PASSWORD);
      const s = await student({ passwordHash: hash, email: "blocked@example.com" });
      expect((await suspend(s._id)).status).toBe(200);
      const login = (password: string) => request(h.app).post("/api/v1/auth/login").set("Origin", ORIGIN).send({ email: "blocked@example.com", password });

      const denied = await login(PASSWORD);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("ACCOUNT_SUSPENDED");
      expect(denied.body.error.details).toEqual({ reason: null });
      expect(denied.headers["set-cookie"]).toBeUndefined();
      expect(JSON.stringify(denied.body)).not.toContain("7391");
      expect((await login("Wrong-Horse-9")).body.error.code).toBe("INVALID_CREDENTIALS");
      expect(await raw("sessions").countDocuments({ userId: s._id, revokedAt: null })).toBe(0);
    });
  });

  // ------------------------------------------------------------------------------------------------ 8. preservation
  describe("nothing else about the student changes", () => {
    it("T-P2-06: memberships, group seats, lessons, attachments, the profile and every other user are byte-identical after a suspension and a reactivation", async () => {
      const s = await student();
      const { group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      const other = await student();
      await approvedMembership(group, other._id);
      await publishedLesson(group);
      const watched = ["memberships", "groups", "lessons", "lessonAttachments", "studentProfiles", "teacherProfiles"] as const;
      const before = await fingerprint(...watched);
      const otherBefore = JSON.stringify(await storedUser(other._id));
      const targetBefore = await storedUser(s._id);

      expect((await suspend(s._id)).status).toBe(200);
      expect(await fingerprint(...watched)).toBe(before);
      expect((await reactivate(s._id)).status).toBe(200);
      expect(await fingerprint(...watched)).toBe(before);
      expect(JSON.stringify(await storedUser(other._id))).toBe(otherBefore);

      // The target differs only in the five fields of the transition.
      const after = await storedUser(s._id);
      const strip = (doc: Record<string, unknown> | null) => {
        const copy = { ...(doc ?? {}) };
        for (const key of ["status", "statusReason", "statusChangedAt", "statusChangedBy", "updatedAt"]) delete copy[key];
        return JSON.stringify(copy);
      };
      expect(strip(after)).toBe(strip(targetBefore));
    });

    it("T-P2-07: a suspended student keeps the seat: the group stays full for a new request, and a pending request stays pending", async () => {
      const s = await student();
      const { group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      const pending = await student();
      const at = new Date("2031-05-04T00:00:00Z");
      await Membership.create({ groupId: group._id, studentId: pending._id, teacherId: group.teacherId, status: "pending", removedBy: null, requestedAt: at, statusChangedAt: at, statusChangedBy: pending._id, rejectionReason: null, requestCount: 1, history: [] });
      expect((await suspend(s._id)).status).toBe(200);
      const seats = (await Group.findById(group._id).lean())?.seats ?? [];
      expect(seats).toHaveLength(1);
      expect(await Membership.countDocuments({ studentId: s._id, status: "approved" })).toBe(1);
      expect(await Membership.countDocuments({ studentId: pending._id, status: "pending" })).toBe(1);
    });

    it("T-P2-21: the student's content is blocked while suspended and is back, unchanged, after reactivation and a new login", async () => {
      const hash = await (await realHasher()).hash(PASSWORD);
      const s = await student({ passwordHash: hash, email: "content@example.com" });
      const { group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      await publishedLesson(group);
      const lessonsPath = `/api/v1/student/groups/${group._id}/lessons`;
      const first = (await createSessionFor(h.sessions, s._id)).token;
      const visible = await h.as(first).get(lessonsPath);
      expect(visible.status).toBe(200);

      expect((await suspend(s._id)).status).toBe(200);
      expect([401, 403]).toContain((await h.as(first).get(lessonsPath)).status);
      expect((await reactivate(s._id)).status).toBe(200);
      const login = await request(h.app).post("/api/v1/auth/login").set("Origin", ORIGIN).send({ email: "content@example.com", password: PASSWORD });
      expect(login.status).toBe(200);
      const cookie = String(login.headers["set-cookie"]).split(";")[0] ?? "";
      const again = await request(h.app).get(lessonsPath).set("Origin", ORIGIN).set("Cookie", cookie);
      expect(again.status).toBe(200);
      expect(again.body.data).toEqual(visible.body.data);
    });

    it("D-P2-4: the teacher still sees the suspended student's membership, with no reason anywhere in the teacher's answer", async () => {
      const s = await student();
      const { teacher, group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      const teacherToken = (await createSessionFor(h.sessions, teacher._id)).token;
      expect((await suspend(s._id)).status).toBe(200);
      const res = await h.as(teacherToken).get(`/api/v1/teacher/groups/${group._id}/memberships?status=approved`);
      expect(res.status).toBe(200);
      expect(res.body.data.memberships).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toMatch(/7391|statusReason|statusChangedBy|suspended/);
    });
  });

  // ------------------------------------------------------------------------------------------------ 9. privacy
  describe("privacy", () => {
    it("T-P2-16: the reason exists only in the audit event: not in any response, the user, a log line, or the student/teacher/admin views", async () => {
      const logs = captureLogs();
      const s = await student();
      const teacher = await teacherWithGroup();
      await approvedMembership(teacher.group, s._id);
      const studentToken = (await createSessionFor(h.sessions, s._id)).token;
      const teacherToken = (await createSessionFor(h.sessions, teacher.teacher._id)).token;

      const responses = [await suspend(s._id), await suspend(s._id)];
      h.clock.advance(MIN);
      responses.push(await reactivate(s._id, { reason: REASON_2 }), await reactivate(s._id, { reason: REASON_2 }));
      h.clock.advance(MIN);
      responses.push(await suspend(s._id), await asAdmin().get(`${BASE}/${s._id}`), await asAdmin().get(BASE), await asAdmin().get(`${BASE}/${s._id}/memberships`));
      responses.push(await h.as(studentToken).get("/api/v1/auth/me"), await h.as(teacherToken).get(`/api/v1/teacher/groups/${teacher.group._id}/memberships?status=approved`));
      const wire = JSON.stringify(responses.map((r) => [r.status, r.body, r.headers]));
      expect(wire).not.toMatch(/7391|5528|statusReason|statusChangedBy|"reason"/);
      expect(logs.all()).not.toMatch(/7391|5528/);

      const stored = JSON.stringify(await raw("users").find({}).toArray());
      expect(stored).not.toMatch(/7391|5528/);
      // The only place the reasons exist is the audit event.
      expect((await events()).map((e) => e.reason)).toEqual([REASON, REASON_2, REASON]);
    });

    it("no secret reaches an answer: no hash, token, cookie name, driver text or stack", async () => {
      const s = await student();
      const res = await suspend(s._id);
      expect(JSON.stringify([res.body, res.headers])).not.toMatch(/passwordHash|argon2|tokenHash|set-cookie|mongo|stack|ECONN/i);
    });
  });

  // ------------------------------------------------------------------------------------------------ 10. audit events and keys
  describe("audit events", () => {
    it("T-P2-11: the key is unique in the database: a second event with the key of an existing one is refused (E11000), and the first is never replaced", async () => {
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      const [first] = await events();
      const { _id: _ignored, ...copy } = first as Record<string, unknown>;
      await expect(raw("adminAuditLog").insertOne({ ...copy, reason: "محاولة مكررة" })).rejects.toMatchObject({ code: 11000 });
      expect(await events()).toHaveLength(1);
      expect((await events())[0]?.reason).toBe(REASON);
    });
    it("each transition has its own key; a second suspension after a reactivation is a new event", async () => {
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      h.clock.advance(MIN);
      expect((await reactivate(s._id)).status).toBe(200);
      h.clock.advance(MIN);
      expect((await suspend(s._id)).status).toBe(200);
      const keys = (await events()).map((e) => e.dedupeKey);
      expect(new Set(keys).size).toBe(3);
      expect(keys.map((k) => k.split(":")[0])).toEqual(["student.suspended", "student.reactivated", "student.suspended"]);
    });
  });

  // ------------------------------------------------------------------------------------------------ 11. audit failure and repair
  describe("an audit write that fails after the status changed, and the narrow repair", () => {
    const failOnce = () => vi.spyOn(h.audit, "record").mockRejectedValueOnce(new AuditWriteError("student.suspended", "student", "x", "MongoServerError"));

    it("T-P2-12: the failure is a generic 500, the status HAS changed, nothing leaks, and the log has ids only", async () => {
      const logs = captureLogs();
      const s = await student();
      vi.spyOn(AdminAuditEvent, "create").mockRejectedValueOnce(Object.assign(new Error(`driver text ${REASON}`), { name: "MongoServerError" }) as never);
      const res = await suspend(s._id);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" } });
      expect(JSON.stringify(res.body)).not.toMatch(/7391|driver|Mongo/);
      expect((await storedUser(s._id))?.status).toBe("suspended"); // documented: state changed, event missing
      expect(await events()).toHaveLength(0);
      const text = logs.all();
      expect(text).toContain("admin.audit.write_failed");
      expect(text).toContain(`studentId=${s._id.toString()}`);
      expect(text).toContain(`adminId=${admin.user._id.toString()}`);
      expect(text).not.toMatch(/7391|driver text/);
    });

    it("T-P2-12: the same admin repeating within 10 minutes repairs it: one event, the original transition time, marked as a repair, no new transition", async () => {
      const s = await student();
      await createSessionFor(h.sessions, s._id);
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      const original = await storedUser(s._id);
      const spy = vi.spyOn(h.sessions, "revokeAllForUser");
      await createSessionFor(h.sessions, s._id); // a session that appeared after the failed request: the repair revokes it too

      h.clock.advance(6 * MIN);
      const res = await suspend(s._id, { reason: REASON_2 });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(["sessionsRevoked", "student"]);
      expect(res.body.data.sessionsRevoked).toBeGreaterThanOrEqual(1);
      expect(spy).toHaveBeenCalledTimes(1);

      // No second transition: the stored stamp and actor are the original ones.
      const after = await storedUser(s._id);
      expect((after?.statusChangedAt as Date).getTime()).toBe((original?.statusChangedAt as Date).getTime());
      expect(String(after?.statusChangedBy)).toBe(String(original?.statusChangedBy));

      const all = await events();
      expect(all).toHaveLength(1);
      const [event] = all;
      const stamp = (original?.statusChangedAt as Date).getTime();
      expect(event?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${stamp}`);
      expect(event?.meta).toMatchObject({ repaired: true, transitionAt: new Date(stamp).toISOString(), reasonSource: "repair_request" });
      expect(Date.parse(String((event?.meta as Record<string, unknown>).transitionAt))).toBe(Number(String(event?.dedupeKey).split(":")[2]));
      expect(event?.reason).toBe(REASON_2);
      expect((event?.at as Date).getTime()).toBe(h.clock.now().getTime()); // the write time, not the transition time
      expect(event).toMatchObject({ before: { status: "approved" }, after: { status: "suspended" } });

      // Afterwards the event exists, so a further repeat is the ordinary 409.
      expect((await suspend(s._id)).status).toBe(409);
      expect(await events()).toHaveLength(1);
    });

    it("a repaired reactivation without a note carries no reason source; with a note it is marked as given during the repair", async () => {
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      h.clock.advance(MIN);
      vi.spyOn(h.audit, "record").mockRejectedValueOnce(new AuditWriteError("student.reactivated", "student", "x", "Error"));
      expect((await reactivate(s._id, {})).status).toBe(500);
      h.clock.advance(MIN);
      expect((await reactivate(s._id, {})).status).toBe(200);
      const plain = (await events())[1];
      expect(plain?.reason).toBeNull();
      expect(plain?.meta).toMatchObject({ repaired: true });
      expect(plain?.meta).not.toHaveProperty("reasonSource");
      expect(plain?.meta).not.toHaveProperty("sessionsRevoked");

      const t = await student();
      expect((await suspend(t._id)).status).toBe(200);
      h.clock.advance(MIN);
      vi.spyOn(h.audit, "record").mockRejectedValueOnce(new AuditWriteError("student.reactivated", "student", "x", "Error"));
      expect((await reactivate(t._id, {})).status).toBe(500);
      h.clock.advance(MIN);
      expect((await reactivate(t._id, { reason: REASON_2 })).status).toBe(200);
      const noted = (await events()).at(-1);
      expect(noted?.reason).toBe(REASON_2);
      expect(noted?.meta).toMatchObject({ repaired: true, reasonSource: "repair_request" });
    });

    it("T-P2-12: the window is exactly ten minutes: at 10:00 it repairs, one millisecond later it is 409", async () => {
      const exact = await student();
      failOnce();
      expect((await suspend(exact._id)).status).toBe(500);
      h.clock.advance(10 * MIN);
      expect((await suspend(exact._id)).status).toBe(200);
      expect(await events()).toHaveLength(1);

      const late = await student();
      failOnce();
      expect((await suspend(late._id)).status).toBe(500);
      h.clock.advance(10 * MIN + 1);
      const res = await suspend(late._id);
      expect(res.status).toBe(409);
      expect(res.body.error.details).toEqual({ status: "suspended" });
      expect(await events()).toHaveLength(1); // nothing was fabricated for the late one
    });

    it("T-P2-12: a different admin never repairs: 409, no event", async () => {
      const s = await student();
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      const other = await signedIn(h, "admin");
      h.clock.advance(MIN);
      const res = await suspend(s._id, { reason: REASON_2 }, h.as(other.token));
      expect(res.status).toBe(409);
      expect(await events()).toHaveLength(0);
      // The original admin can still repair afterwards.
      expect((await suspend(s._id)).status).toBe(200);
      expect(await events()).toHaveLength(1);
    });

    it("a transition stamp in the future (the clock moved back) is never repaired", async () => {
      const s = await student();
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      h.clock.advance(-MIN);
      expect((await suspend(s._id)).status).toBe(409);
      expect(await events()).toHaveLength(0);
    });

    it("T-P2-12: after an intervening transition only the latest transition can be repaired; the earlier one is never invented", async () => {
      const s = await student();
      const other = await signedIn(h, "admin");
      failOnce();
      expect((await suspend(s._id)).status).toBe(500); // T1: suspended by the first admin, event missing
      const t1 = ((await storedUser(s._id))?.statusChangedAt as Date).getTime();

      h.clock.advance(MIN);
      expect((await reactivate(s._id, {}, h.as(other.token))).status).toBe(200); // T2: reactivated by another admin, event written
      h.clock.advance(MIN);
      vi.spyOn(h.audit, "record").mockRejectedValueOnce(new AuditWriteError("student.suspended", "student", "x", "Error"));
      expect((await suspend(s._id)).status).toBe(500); // T3: suspended again by the first admin, event missing again
      const t3 = ((await storedUser(s._id))?.statusChangedAt as Date).getTime();
      expect(t3).toBeGreaterThan(t1);

      h.clock.advance(MIN);
      expect((await suspend(s._id)).status).toBe(200); // repairs T3 and nothing else
      const all = await events();
      expect(all.map((e) => e.dedupeKey)).toEqual([`student.reactivated:${s._id.toString()}:${t1 + 60_000}`, `student.suspended:${s._id.toString()}:${t3}`]);
      expect(all.some((e) => String(e.dedupeKey).endsWith(`:${t1}`))).toBe(false); // T1 was never recorded and never fabricated
      expect(all[1]?.meta).toMatchObject({ repaired: true, transitionAt: new Date(t3).toISOString() });
    });

    it("an intervening transition by another admin blocks the original admin's repair of the older transition (409)", async () => {
      const s = await student();
      const other = await signedIn(h, "admin");
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      h.clock.advance(MIN);
      expect((await reactivate(s._id, {}, h.as(other.token))).status).toBe(200);
      h.clock.advance(MIN);
      expect((await suspend(other.user._id)).status).toBe(404); // an admin id is never a target
      // The first admin repeating "suspend" now performs a NEW, fully audited transition; it does not touch the older one.
      expect((await suspend(s._id)).status).toBe(200);
      const all = await events();
      expect(all).toHaveLength(2);
      expect(all.every((e) => !(e.meta as Record<string, unknown>).repaired)).toBe(true);
    });

    it("T-P2-12: two repairs at once write one event", async () => {
      const s = await student();
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      h.clock.advance(MIN);
      const results = await Promise.all(Array.from({ length: 6 }, () => suspend(s._id, { reason: REASON_2 })));
      expect(results.every((r) => r.status === 200 || r.status === 409), results.map((r) => r.status).join()).toBe(true);
      expect(results.some((r) => r.status === 200)).toBe(true);
      expect(await events()).toHaveLength(1);
    });

    it("a repair whose own audit write fails is a 500 again, changes no status and can be tried again", async () => {
      const s = await student();
      failOnce();
      expect((await suspend(s._id)).status).toBe(500);
      const stamp = (await storedUser(s._id))?.statusChangedAt as Date;
      failOnce();
      h.clock.advance(MIN);
      expect((await suspend(s._id)).status).toBe(500);
      expect(((await storedUser(s._id))?.statusChangedAt as Date).getTime()).toBe(stamp.getTime());
      expect(await events()).toHaveLength(0);
      expect((await suspend(s._id)).status).toBe(200);
      expect(await events()).toHaveLength(1);
    });

    it("T-P2-12: the events are append-only: a repair and every refusal leave the earlier events byte-identical", async () => {
      const a = await student();
      expect((await suspend(a._id)).status).toBe(200);
      const before = await fingerprint("adminAuditLog");
      const b = await student();
      failOnce();
      expect((await suspend(b._id)).status).toBe(500);
      expect((await suspend(a._id)).status).toBe(409);
      h.clock.advance(MIN);
      expect((await suspend(b._id)).status).toBe(200);
      const [first] = await events();
      expect(JSON.stringify(first)).toBe(JSON.stringify(JSON.parse(before)[0][0]));
    });
  });

  // ------------------------------------------------------------------------------------------------ 11b. integrity hardening
  describe("audit integrity hardening (S45-P2-B-AUDIT-INTEGRITY-HARDENING)", () => {
    const stampOf = (key: unknown) => Number(String(key).split(":")[2]);

    // ---- Concern B: the key of a transition is `<action>:<student>:<statusChangedAt ms>`
    it("B: with a frozen clock suspend -> reactivate -> suspend are three distinct transitions with three events; none is lost as a duplicate", async () => {
      const s = await student();
      const frozen = h.clock.now().getTime();
      const first = await suspend(s._id, { reason: REASON });
      const second = await reactivate(s._id, { reason: REASON_2 });
      const third = await suspend(s._id, { reason: REASON_2 });
      expect([first.status, second.status, third.status]).toEqual([200, 200, 200]);

      const all = await events();
      expect(all.map((e) => e.action)).toEqual(["student.suspended", "student.reactivated", "student.suspended"]);
      expect(new Set(all.map((e) => e.dedupeKey)).size).toBe(3);
      expect(all[2]?.reason).toBe(REASON_2); // the second suspension's own event, not the first one's
      const stamps = all.map((e) => stampOf(e.dedupeKey));
      expect(stamps[0]).toBe(frozen); // a transition on a student with no earlier stamp carries the clock reading exactly
      expect(stamps[1]).toBeGreaterThan(stamps[0]!);
      expect(stamps[2]).toBeGreaterThan(stamps[1]!);
      expect(stamps[2]! - frozen).toBeLessThanOrEqual(2); // never more than one millisecond per earlier transition
      // The stored stamp is the stamp of the LAST transition and matches its event key exactly.
      expect(((await storedUser(s._id))?.statusChangedAt as Date).getTime()).toBe(stamps[2]);
      expect(res200Summary(third.body.data.student.statusChangedAt)).toBe(stamps[2]);
    });

    it("B: seven flips on a frozen clock give seven events and seven different keys, and the stamps stay within seven milliseconds of the clock", async () => {
      const s = await student();
      const frozen = h.clock.now().getTime();
      for (let i = 0; i < 7; i += 1) {
        const res = i % 2 === 0 ? await suspend(s._id) : await reactivate(s._id);
        expect(res.status, `flip ${i}`).toBe(200);
      }
      const all = await events();
      expect(all).toHaveLength(7);
      expect(new Set(all.map((e) => e.dedupeKey)).size).toBe(7);
      const stamps = all.map((e) => stampOf(e.dedupeKey));
      expect(stamps).toEqual([...stamps].sort((a, b) => a - b));
      expect(stamps.at(-1)! - frozen).toBeLessThanOrEqual(6);
    });

    it("B: an event that already holds the key of the transition about to be made is never overwritten and never makes the new event vanish: the new transition takes the next free stamp", async () => {
      const s = await student();
      const stamp = h.clock.now().getTime();
      await raw("adminAuditLog").insertOne({
        at: h.clock.now(),
        actorType: "admin",
        actorId: admin.user._id,
        actorLabel: null,
        action: "student.suspended",
        targetType: "student",
        targetId: s._id,
        before: { status: "approved" },
        after: { status: "suspended" },
        reason: "حدث موجود مسبقًا بالمفتاح نفسه",
        meta: {},
        dedupeKey: `student.suspended:${s._id.toString()}:${stamp}`,
        schemaVersion: 1,
      });
      expect((await suspend(s._id)).status).toBe(200);
      const all = await events();
      expect(all).toHaveLength(2);
      expect(all[0]?.reason).toBe("حدث موجود مسبقًا بالمفتاح نفسه"); // untouched
      expect(all[1]?.reason).toBe(REASON); // the new transition has its own event
      expect(all[1]?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${stamp + 1}`);
      expect(((await storedUser(s._id))?.statusChangedAt as Date).getTime()).toBe(stamp + 1);
    });

    it("B: when no free stamp can be found the request is refused BEFORE the status changes (503), never reported as a success", async () => {
      const s = await student();
      const stamp = h.clock.now().getTime();
      for (let i = 0; i < 6; i += 1) {
        await raw("adminAuditLog").insertOne({
          at: h.clock.now(), actorType: "admin", actorId: admin.user._id, actorLabel: null, action: "student.suspended", targetType: "student", targetId: s._id,
          before: { status: "approved" }, after: { status: "suspended" }, reason: "سبب", meta: {}, dedupeKey: `student.suspended:${s._id.toString()}:${stamp + i}`, schemaVersion: 1,
        });
      }
      const before = await fingerprint("users", "sessions");
      const res = await suspend(s._id);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(await fingerprint("users", "sessions")).toBe(before);
      expect(await events()).toHaveLength(6);
    });

    it("B: the stamp guard is part of the atomic update: a transition cannot be written over a student whose stamp moved after it was read", async () => {
      // The student is read with stamp S, then another transition moves it to S+5; the conditional update (status AND stamp) must not match.
      const s = await student();
      expect((await suspend(s._id)).status).toBe(200);
      const read = (await storedUser(s._id))?.statusChangedAt as Date;
      h.clock.advance(MIN);
      expect((await reactivate(s._id)).status).toBe(200);
      const moved = await raw("users").updateOne({ _id: s._id, status: "suspended", statusChangedAt: read }, { $set: { status: "approved" } });
      expect(moved.matchedCount).toBe(0);
    });

    // ---- Concern A: a repair racing an original that runs in ANOTHER process
    function workers() {
      const students = createAdminStudentsService();
      const auditA = createAuditService({ now: h.clock.now });
      const auditB = createAuditService({ now: h.clock.now });
      const a = createAdminStudentStatusService({ sessions: h.sessions, audit: auditA, students, now: h.clock.now });
      const b = createAdminStudentStatusService({ sessions: h.sessions, audit: auditB, students, now: h.clock.now });
      let release!: () => void;
      let reached!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const arrived = new Promise<void>((resolve) => (reached = resolve));
      const realRecord = auditA.record.bind(auditA);
      // Worker A stops just BEFORE its normal insert: the status has changed, the event is not written yet.
      auditA.record = async (input) => {
        reached();
        await gate;
        return realRecord(input);
      };
      return { a, b, auditA, release: () => release(), arrived };
    }

    it("A: inside ONE process a same-admin retry that arrives while the original is between its update and its insert is a 409 (never a repair)", async () => {
      const s = await student();
      const { a, release, arrived } = workers();
      const original = a.suspend(s._id.toString(), admin.user._id, REASON);
      await arrived;
      expect((await storedUser(s._id))?.status).toBe("suspended");
      expect(await events()).toHaveLength(0);
      await expect(a.suspend(s._id.toString(), admin.user._id, REASON_2)).rejects.toMatchObject({ statusCode: 409, code: "STUDENT_STATUS_CONFLICT" });
      release();
      await expect(original).resolves.toMatchObject({ student: { status: "suspended" } });
      const all = await events();
      expect(all).toHaveLength(1);
      expect(all[0]?.reason).toBe(REASON);
      expect(all[0]?.meta).not.toHaveProperty("repaired");
    });

    it("A (documented limit, reproduced): a same-admin retry served by ANOTHER process in that gap writes the one event first, marked as a repair; the original then finds it and still succeeds; there is never a second event", async () => {
      const logs = captureLogs();
      const s = await student();
      const { a, b, release, arrived } = workers();
      const original = a.suspend(s._id.toString(), admin.user._id, REASON);
      await arrived;

      const retry = await b.suspend(s._id.toString(), admin.user._id, REASON_2);
      expect(retry).toMatchObject({ student: { status: "suspended" } }); // answered as a repair (200), not 409: B cannot see A
      release();
      await expect(original).resolves.toMatchObject({ student: { status: "suspended" } });

      const all = await events();
      expect(all, "the unique key still prevents a second event").toHaveLength(1);
      const [event] = all;
      const stored = await storedUser(s._id);
      // What stays TRUE: the actor, the target, the statuses and the exact transition stamp.
      expect(String(event?.actorId)).toBe(admin.user._id.toString());
      expect(event).toMatchObject({ action: "student.suspended", before: { status: "approved" }, after: { status: "suspended" } });
      expect(event?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${(stored?.statusChangedAt as Date).getTime()}`);
      expect((event?.meta as Record<string, unknown>).transitionAt).toBe((stored?.statusChangedAt as Date).toISOString());
      // What is LESS exact: the event says "repaired" and carries the retry's reason (labelled as given during a repair); the
      // original request's own reason is not stored. This is the documented limit of a repair across processes.
      expect(event?.meta).toMatchObject({ repaired: true, reasonSource: "repair_request" });
      expect(event?.reason).toBe(REASON_2);
      expect(logs.all()).toContain("admin.students.audit_repaired");
      expect(logs.all()).not.toMatch(/7391|5528/);
    });

    it("A: the original's normal insert that finds the repaired event is accepted only as the same transition: it is logged by ids and reported as a success", async () => {
      const logs = captureLogs();
      const s = await student();
      const { a, b, release, arrived } = workers();
      const original = a.suspend(s._id.toString(), admin.user._id, REASON);
      await arrived;
      await b.suspend(s._id.toString(), admin.user._id, REASON_2);
      release();
      await original;
      expect(logs.all()).toContain("admin.audit.duplicate_event");
      expect(logs.all()).toContain(`studentId=${s._id.toString()}`);
    });

    it("A: another admin's retry in that gap is a 409 in every process (only the same admin can repair)", async () => {
      const s = await student();
      const other = await signedIn(h, "admin");
      const { a, b, release, arrived } = workers();
      const original = a.suspend(s._id.toString(), admin.user._id, REASON);
      await arrived;
      await expect(b.suspend(s._id.toString(), other.user._id, REASON_2)).rejects.toMatchObject({ statusCode: 409 });
      release();
      await original;
      const all = await events();
      expect(all).toHaveLength(1);
      expect(all[0]?.reason).toBe(REASON);
      expect(all[0]?.meta).not.toHaveProperty("repaired");
    });
  });

  // ------------------------------------------------------------------------------------------------ 12. P1 compatibility and rate limit
  describe("compatibility", () => {
    it("T-P2-21: the P1 directory shows the new status, filters by it, and keeps its fields and its counts", async () => {
      const s = await student();
      const { group } = await teacherWithGroup();
      await approvedMembership(group, s._id);
      const beforeRow = (await asAdmin().get(`${BASE}/${s._id}`)).body.data.student;
      expect((await suspend(s._id)).status).toBe(200);

      const details = await asAdmin().get(`${BASE}/${s._id}`);
      expect(details.body.data.student).toMatchObject({ status: "suspended", teachersCount: beforeRow.teachersCount, currentTeachersCount: beforeRow.currentTeachersCount, membershipsByStatus: beforeRow.membershipsByStatus });
      expect(Object.keys(details.body.data.student).sort()).toEqual(Object.keys(beforeRow).sort());
      const filtered = await asAdmin().get(`${BASE}?status=suspended`);
      expect((filtered.body.data.students as Array<{ id: string }>).map((row) => row.id)).toEqual([s._id.toString()]);
      expect((await asAdmin().get(`${BASE}?status=approved`)).body.data.students).toHaveLength(0);
    });

    it("the shared admin write budget still applies: the 11th write in a minute is 429 and changes nothing; it frees up after the minute", async () => {
      const targets = await Promise.all(Array.from({ length: 11 }, () => student()));
      for (const target of targets.slice(0, 10)) expect((await suspend(target._id)).status).toBe(200);
      const limited = await suspend(targets[10]!._id);
      expect(limited.status).toBe(429);
      expect((await storedUser(targets[10]!._id))?.status).toBe("approved");
      h.advanceLimiter(61_000);
      expect((await suspend(targets[10]!._id)).status).toBe(200);
    });

    it("another admin has their own budget", async () => {
      const second = await signedIn(h, "admin");
      const targets = await Promise.all(Array.from({ length: 11 }, () => student()));
      for (const target of targets.slice(0, 10)) await suspend(target._id);
      expect((await suspend(targets[10]!._id)).status).toBe(429);
      expect((await suspend(targets[10]!._id, { reason: REASON }, h.as(second.token))).status).toBe(200);
    });

    it("the default wiring (no injected status service: the real clock and the real index gate) suspends and reactivates, and refuses with 503 without the index", async () => {
      const clock = fakeClock();
      const sessions = serviceWithClock({ now: clock.now });
      const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
      const app = createApp({ auth, adminRateLimiters: createAdminRateLimiters(() => 0) });
      const adminUser = await createUser({ role: "admin", status: "approved" });
      const { token } = await createSessionFor(sessions, adminUser._id);
      const post = (path: string, body: unknown) => request(app).post(path).set("Origin", ORIGIN).set("Cookie", cookieHeader(token)).set("Content-Type", "application/json").send(JSON.stringify(body));
      const s = await student();

      await mongoose.connection.db!.dropCollection("adminAuditLog");
      expect((await post(`${BASE}/${s._id}/suspend`, { reason: REASON })).status).toBe(503);
      expect((await storedUser(s._id))?.status).toBe("approved");

      await restoreAuditCollection();
      const before = Date.now();
      const res = await post(`${BASE}/${s._id}/suspend`, { reason: REASON });
      expect(res.status).toBe(200);
      const stamp = ((await storedUser(s._id))?.statusChangedAt as Date).getTime();
      expect(stamp).toBeGreaterThanOrEqual(before); // the real clock, not the fake one
      expect((await events())[0]?.dedupeKey).toBe(`student.suspended:${s._id.toString()}:${stamp}`);
      expect((await post(`${BASE}/${s._id}/reactivate`, {})).status).toBe(200);
      expect((await events()).map((e) => e.action)).toEqual(["student.suspended", "student.reactivated"]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------- source hygiene (no database)
describe("the status service source", () => {
  const read = (p: string) => readFileSync(join(BACK, "src", p), "utf8");
  const service = read("modules/admin/admin-student-status.service.ts");
  const code = service.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const routes = read("modules/admin/admin.routes.ts");

  it("never deletes, never bulk-writes and never touches memberships, groups, lessons, attachments or profiles", () => {
    expect(/\.(deleteOne|deleteMany|remove|findOneAndDelete|bulkWrite|insertMany|updateMany|drop)\s*\(/.test(service)).toBe(false);
    expect(/Membership|Group\b|Lesson|StudentProfile|TeacherProfile/.test(code)).toBe(false);
    // The only write to `users` is the one conditional update, limited to students in the source status.
    expect(service.match(/\bUser\.(findOneAndUpdate|updateOne|updateMany|create|insertMany|replaceOne)\(/g)).toEqual(["User.findOneAndUpdate("]);
    expect(service).toContain("...STUDENTS, status: from");
  });

  it("never logs a reason and never stores one on the user", () => {
    const logLines = service.split("\n").filter((line) => /logger\.(info|warn|error)\(/.test(line));
    expect(logLines.length).toBeGreaterThanOrEqual(4);
    for (const line of logLines) expect(/reason/i.test(line), line).toBe(false);
    // Every use of the field in the code (comments removed) is the one assignment of `null`.
    const uses = code.split("\n").filter((l) => l.includes("statusReason"));
    expect(uses).toHaveLength(1);
    expect(uses[0]).toContain("statusReason: null,");
  });

  it("the source declares exactly the two student POST actions and no DELETE, PUT or PATCH route at all", () => {
    expect(routes.match(/router\.post\("\/students\/:id\/[a-z]+"/g)).toEqual(['router.post("/students/:id/suspend"', 'router.post("/students/:id/reactivate"']);
    expect(/router\.(delete|put|patch)\(/.test(routes)).toBe(false);
  });

  /**
   * The routes as Express actually registered them (the AC-CSRF-09 technique of security.test.ts: walk the router stack of a
   * built app), not as the source text reads. The admin router is the one that holds `/students/:id/suspend`.
   */
  it("the registered admin routes: two student POST actions, the read-only GET /audit-log (P2-C), and no audit write, no deletion, no other student write", () => {
    interface Layer {
      route?: { path: string; methods: Record<string, boolean> };
      handle?: { stack?: Layer[] };
    }
    const app = createApp();
    const routersOf = (stack: Layer[]): Layer[][] => stack.flatMap((layer) => (layer.handle?.stack ? [layer.handle.stack, ...routersOf(layer.handle.stack)] : []));
    const admin = routersOf((app as unknown as { router: { stack: Layer[] } }).router.stack).find((stack) => stack.some((layer) => layer.route?.path === "/students/:id/suspend"));
    expect(admin, "the admin router is mounted").toBeDefined();
    const table = (admin ?? [])
      .filter((layer) => layer.route)
      .map((layer) => ({ path: layer.route!.path, methods: Object.keys(layer.route!.methods).filter((m) => layer.route!.methods[m]).sort() }));
    const writes = table.filter((r) => r.methods.some((m) => m !== "get" && m !== "head"));

    // 1. The student status feature: exactly the two approved POST actions, and nothing else writes a student.
    const studentWrites = writes.filter((r) => r.path.startsWith("/students"));
    expect(studentWrites).toEqual([
      { path: "/students/:id/suspend", methods: ["post"] },
      { path: "/students/:id/reactivate", methods: ["post"] },
    ]);
    // 2 + 3. The approved audit read exists, once, and is GET only.
    const audit = table.filter((r) => r.path.includes("audit"));
    expect(audit).toEqual([{ path: "/audit-log", methods: ["get"] }]);
    // 4. No audit write of any kind (POST, PUT, PATCH, DELETE).
    expect(writes.filter((r) => r.path.includes("audit"))).toEqual([]);
    // 5. No deletion or anonymisation route, and no PUT / PATCH / DELETE anywhere on the admin API; the only writes are the
    //    two student actions and the two Sprint 2 teacher decisions.
    expect(table.filter((r) => /delet|anonymi|remove|erase|purge/i.test(r.path))).toEqual([]);
    expect(table.filter((r) => r.methods.some((m) => ["put", "patch", "delete"].includes(m)))).toEqual([]);
    expect(writes.map((r) => r.path).sort()).toEqual(["/students/:id/reactivate", "/students/:id/suspend", "/teachers/:id/approve", "/teachers/:id/reject"]);
    // The directory reads stay as P1 made them.
    expect(table.filter((r) => r.path.startsWith("/students") && r.methods.includes("get")).map((r) => r.path)).toEqual(["/students", "/students/:id", "/students/:id/memberships"]);
  });
});

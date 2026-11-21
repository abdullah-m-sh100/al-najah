import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import express from "express";
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { env } from "../src/config/env.js";
import { createTeacherApprovalService } from "../src/modules/admin/teacher-approval.service.js";
import { createAuthMiddleware } from "../src/modules/auth/auth.middleware.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { logger } from "../src/utils/logger.js";
import { AppError } from "../src/utils/app-error.js";
import { AuditInputError, AuditWriteError } from "../src/modules/audit/audit.errors.js";
import { createAuditService, type AuditService } from "../src/modules/audit/audit.service.js";
import { AdminAuditEvent } from "../src/modules/audit/models/admin-audit-event.model.js";
import { captureLogs } from "./helpers/auth-api.js";
import { CLOCK_START, HOUR, createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { LOGIN, ME, ORIGIN, cookieHeader, realHasher, tokenOf } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * S2-UNIFIED-03 — admin teacher approval (docs/contracts/sprint2-teacher-approval-contract.md).
 * Every write goes to `alnajah_test` (the suite refuses any other database). The fixtures are created here; the real
 * development admin is never used, read or touched.
 */

const reachable = await isTestDatabaseReachable();

const BASE = "/api/v1/admin/teachers";
const PASSWORD = "Teach3r-Pass-2031";
const SECRET_KEYS = /passwordHash|passwordChangedAt|emailVerification|tokenHash|statusChangedBy|schemaVersion|"_id"|"__v"|updatedAt|\$argon2|revokedAt|sessions?Id/;

function harness() {
  const clock = fakeClock();
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const teachers = createTeacherApprovalService({ sessions, now: clock.now });
  const app = createApp({ auth, adminTeachers: teachers });
  // A stand-in for the protected teacher features of later sprints, on the SAME middleware the API uses.
  const mw = createAuthMiddleware(sessions);
  const features = express();
  features.get("/teacher-feature", mw.requireAuth, mw.requireRole("teacher"), mw.requireApproved, (_req, res) => void res.json({ ok: true }));
  const as = (token: string | null) => ({
    get: (path: string) => {
      const req = request(app).get(path).set("Origin", ORIGIN);
      return token ? req.set("Cookie", cookieHeader(token)) : req;
    },
    post: (path: string, body: unknown = {}) => {
      const req = request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json");
      return (token ? req.set("Cookie", cookieHeader(token)) : req).send(JSON.stringify(body));
    },
    feature: () => {
      const req = request(features).get("/teacher-feature");
      return token ? req.set("Cookie", cookieHeader(token)) : req;
    },
  });
  return { app, clock, sessions, teachers, as };
}

type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}

async function teacher(fixture: { status?: "pending_approval" | "approved" | "rejected" | "suspended"; email?: string; createdAt?: Date; profile?: boolean } = {}) {
  const user = await createUser({ role: "teacher", status: fixture.status ?? "pending_approval", ...(fixture.email ? { email: fixture.email } : {}) });
  if (fixture.createdAt) await mongoose.connection.collection("users").updateOne({ _id: user._id }, { $set: { createdAt: fixture.createdAt } });
  if (fixture.profile !== false) await createTeacherProfile(user._id);
  return user;
}

const rawUser = (id: Types.ObjectId | string) => mongoose.connection.collection("users").findOne({ _id: new Types.ObjectId(String(id)) });

describe.skipIf(!reachable)("S2-UNIFIED-03 admin teacher approval on alnajah_test", () => {
  let h: H;
  let admin: Awaited<ReturnType<typeof signedIn>>;
  const asAdmin = () => h.as(admin.token);

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    h = harness();
    admin = await signedIn(h, "admin");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("(25) runs on alnajah_test only, with its own fixtures — never on the development database or its admin", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
    expect(env.MONGODB_URI).toMatch(/\/alnajah_test$/);
    const dir = fileURLToPath(new URL("../src/modules/admin/", import.meta.url));
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), "utf8")).not.toMatch(/alnajah_dev|000000000000000000000001/);
  });

  // ------------------------------------------------------------------ authorization
  describe("authorization (15–18)", () => {
    const routes = (id: string) => [
      ["get", BASE],
      ["get", `${BASE}/${id}`],
      ["post", `${BASE}/${id}/approve`],
      ["post", `${BASE}/${id}/reject`],
    ] as const;

    it("(15) without a session every route answers 401 UNAUTHENTICATED and changes nothing", async () => {
      const t = await teacher();
      for (const [method, path] of routes(t._id.toString())) {
        const res = await h.as(null)[method](path);
        expect(res.status, path).toBe(401);
        expect(res.body.error.code).toBe("UNAUTHENTICATED");
      }
      expect((await rawUser(t._id))?.status).toBe("pending_approval");
    });

    it("(16, 17) a student, an approved teacher and a pending teacher get 403 FORBIDDEN on every route; nothing changes", async () => {
      const t = await teacher();
      const others = [await signedIn(h, "student"), await signedIn(h, "teacher"), await signedIn(h, "teacher", "pending_approval")];
      for (const other of others) {
        for (const [method, path] of routes(t._id.toString())) {
          const res = await h.as(other.token)[method](path);
          expect(res.status, `${other.user.role}/${other.user.status} ${path}`).toBe(403);
          expect(res.body.error.code).toBe("FORBIDDEN");
        }
      }
      expect((await rawUser(t._id))?.status).toBe("pending_approval");
    });

    it("a teacher cannot approve ITSELF: its own id on the approve route is 403 and its status stays pending", async () => {
      const self = await signedIn(h, "teacher", "pending_approval");
      await createTeacherProfile(self.user._id);
      const res = await h.as(self.token).post(`${BASE}/${self.user._id.toString()}/approve`);
      expect(res.status).toBe(403);
      expect((await rawUser(self.user._id))?.status).toBe("pending_approval");
    });

    it("(18) the admin is authorized; a revoked or expired admin session is not", async () => {
      expect((await asAdmin().get(BASE)).status).toBe(200);
      h.clock.advance(8 * 24 * HOUR); // past the 7-day idle lifetime
      expect((await asAdmin().get(BASE)).status).toBe(401);
    });

    it("the role comes from the database, not the client: a forged role header, query or cookie value changes nothing", async () => {
      const student = await signedIn(h, "student");
      const res = await request(h.app).get(`${BASE}?role=admin`).set("Origin", ORIGIN).set("X-Role", "admin").set("Cookie", `${cookieHeader(student.token)}; role=admin`);
      expect(res.status).toBe(403);
    });

    it("CSRF and request guards stay in force: foreign Origin → 403, no JSON → 415, big body → 413, GET on an action → 404, no-store", async () => {
      const t = await teacher();
      const approve = `${BASE}/${t._id.toString()}/approve`;
      const foreign = await request(h.app).post(approve).set("Origin", "https://evil.example").set("Content-Type", "application/json").set("Cookie", cookieHeader(admin.token)).send("{}");
      expect([foreign.status, foreign.body.error.code]).toEqual([403, "ORIGIN_NOT_ALLOWED"]);
      const noOrigin = await request(h.app).post(approve).set("Content-Type", "application/json").set("Cookie", cookieHeader(admin.token)).send("{}");
      expect(noOrigin.status).toBe(403);
      const form = await request(h.app).post(approve).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token)).type("form").send("status=approved");
      expect([form.status, form.body.error.code]).toEqual([415, "UNSUPPORTED_MEDIA_TYPE"]);
      const big = await asAdmin().post(`${BASE}/${t._id.toString()}/reject`, { reason: "س".repeat(20_000) });
      expect([big.status, big.body.error.code]).toEqual([413, "PAYLOAD_TOO_LARGE"]);
      const viaGet = await asAdmin().get(approve);
      expect([viaGet.status, viaGet.body.error.code]).toEqual([404, "NOT_FOUND"]);
      expect((await asAdmin().get(BASE)).headers["cache-control"]).toBe("no-store");
      expect((await rawUser(t._id))?.status).toBe("pending_approval");
    });
  });

  // ------------------------------------------------------------------ list
  describe("GET /admin/teachers (1–5, 19)", () => {
    it("(1–3) filters pending, approved and rejected teachers; without a filter it lists every teacher and nobody else", async () => {
      const p = await teacher({ status: "pending_approval" });
      const a = await teacher({ status: "approved" });
      const r = await teacher({ status: "rejected" });
      await signedIn(h, "student");
      const ids = async (query: string) => ((await asAdmin().get(`${BASE}${query}`)).body.data.teachers as Array<{ id: string }>).map((t) => t.id);
      expect(await ids("?status=pending_approval")).toEqual([p._id.toString()]);
      expect(await ids("?status=approved")).toEqual([a._id.toString()]);
      expect(await ids("?status=rejected")).toEqual([r._id.toString()]);
      expect((await ids("")).sort()).toEqual([p, a, r].map((t) => t._id.toString()).sort());
    });

    it("(4) paginates with a stable order (newest first, ties broken by id) and exact totals", async () => {
      const same = new Date(CLOCK_START.getTime() - HOUR);
      const created = [];
      for (let i = 0; i < 7; i += 1) created.push(await teacher({ createdAt: i < 4 ? same : new Date(CLOCK_START.getTime() - (i + 2) * HOUR) }));
      const expected = [...created]
        .map((t, i) => ({ id: t._id.toString(), at: i < 4 ? same.getTime() : CLOCK_START.getTime() - (i + 2) * HOUR }))
        .sort((x, y) => y.at - x.at || (y.id > x.id ? 1 : -1))
        .map((t) => t.id);
      const seen: string[] = [];
      for (const page of [1, 2, 3]) {
        const res = await asAdmin().get(`${BASE}?status=pending_approval&page=${page}&pageSize=3`);
        expect(res.status).toBe(200);
        expect(res.body.data.pagination).toEqual({ page, pageSize: 3, total: 7, totalPages: 3 });
        seen.push(...res.body.data.teachers.map((t: { id: string }) => t.id));
      }
      expect(seen).toEqual(expected);
      const again = await asAdmin().get(`${BASE}?status=pending_approval&page=1&pageSize=3`);
      expect(again.body.data.teachers.map((t: { id: string }) => t.id)).toEqual(expected.slice(0, 3));
      const beyond = await asAdmin().get(`${BASE}?page=9&pageSize=3`);
      expect(beyond.body.data).toEqual({ teachers: [], pagination: { page: 9, pageSize: 3, total: 7, totalPages: 3 } });
      expect((await asAdmin().get(BASE)).body.data.pagination.pageSize).toBe(20);
    });

    it("(5) refuses invalid filters and pagination with 400 VALIDATION_ERROR — no unlimited result set", async () => {
      const cases: Array<[string, string, string]> = [
        ["?status=unknown", "status", "invalid_enum"],
        ["?status=pending_verification", "status", "invalid_enum"],
        ["?status=approved&status=rejected", "status", "invalid_enum"],
        ["?page=0", "page", "invalid_format"],
        ["?page=-1", "page", "invalid_format"],
        ["?page=1.5", "page", "invalid_format"],
        ["?page=abc", "page", "invalid_format"],
        ["?page=1001", "page", "out_of_range"],
        ["?pageSize=51", "pageSize", "out_of_range"],
        ["?pageSize=100000", "pageSize", "out_of_range"],
        ["?limit=1000", "limit", "unrecognized_key"],
        ["?role=admin", "role", "unrecognized_key"],
      ];
      for (const [query, path, code] of cases) {
        const res = await asAdmin().get(`${BASE}${query}`);
        expect(res.status, query).toBe(400);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
        expect(res.body.error.details.map((d: { path: string; code: string }) => [d.path, d.code]), query).toContainEqual([path, expect.any(String)]);
        if (!query.includes("&status")) expect(res.body.error.details[0]).toMatchObject({ path, code });
      }
    });

    it("(19) rows carry only the safe summary; a missing profile shows as null; legacy documents are invisible", async () => {
      const t = await teacher({ email: "row@example.com" });
      const orphan = await teacher({ profile: false });
      await mongoose.connection.collection("users").insertOne({ fullName: "مستخدم قديم", email: "legacy@example.com", role: "teacher", status: "pending_approval", createdAt: new Date() });
      const res = await asAdmin().get(`${BASE}?status=pending_approval`);
      expect(res.body.data.pagination.total).toBe(2);
      const row = res.body.data.teachers.find((x: { id: string }) => x.id === t._id.toString());
      expect(Object.keys(row).sort()).toEqual(["createdAt", "email", "fullName", "id", "status", "statusChangedAt", "teacherProfile"]);
      expect(row).toMatchObject({ email: "row@example.com", status: "pending_approval", statusChangedAt: null, teacherProfile: { subjects: ["الرياضيات", "الفيزياء"], gradeLevels: ["grade_10", "grade_11", "grade_12"], yearsOfExperience: 8 } });
      expect(res.body.data.teachers.find((x: { id: string }) => x.id === orphan._id.toString()).teacherProfile).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(SECRET_KEYS);
      expect(JSON.stringify(res.body)).not.toMatch(/legacy@example\.com|phone|bio/);
    });
  });

  // ------------------------------------------------------------------ details
  describe("GET /admin/teachers/:id (6–9, 19)", () => {
    it("(6, 19) returns the safe profile details and no secret", async () => {
      const t = await teacher({ email: "detail@example.com" });
      const res = await asAdmin().get(`${BASE}/${t._id.toString()}`);
      expect(res.status).toBe(200);
      expect(res.body.data.teacher).toEqual({
        id: t._id.toString(),
        fullName: t.fullName,
        email: "detail@example.com",
        phone: "+201012345678",
        status: "pending_approval",
        emailVerified: true,
        createdAt: t.createdAt.toISOString(),
        lastLoginAt: null,
        statusChangedAt: null,
        statusReason: null,
        teacherProfile: {
          subjects: ["الرياضيات", "الفيزياء"],
          gradeLevels: ["grade_10", "grade_11", "grade_12"],
          yearsOfExperience: 8,
          bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
        },
      });
      expect(JSON.stringify(res.body)).not.toMatch(SECRET_KEYS);
      // Ids in any letter case address the same teacher.
      expect((await asAdmin().get(`${BASE}/${t._id.toString().toUpperCase()}`)).body.data.teacher.id).toBe(t._id.toString());
    });

    it("(7, 8) unknown id, an admin, a student and a legacy teacher are all 404 NOT_FOUND; a malformed id is 400", async () => {
      const student = await signedIn(h, "student");
      const legacy = await mongoose.connection.collection("users").insertOne({ fullName: "مستخدم قديم", email: "legacy2@example.com", role: "teacher", status: "pending_approval", createdAt: new Date() });
      for (const id of [new Types.ObjectId().toString(), admin.user._id.toString(), student.user._id.toString(), legacy.insertedId.toString()]) {
        const res = await asAdmin().get(`${BASE}/${id}`);
        expect([res.status, res.body.error.code]).toEqual([404, "NOT_FOUND"]);
      }
      for (const bad of ["123", "zzzzzzzzzzzzzzzzzzzzzzzz", "%24where", "000000000000000000000001x"]) {
        const res = await asAdmin().get(`${BASE}/${bad}`);
        expect(res.status, bad).toBe(400);
        expect(res.body.error.details[0]).toMatchObject({ path: "id", code: "invalid_format" });
      }
    });

    it("(9) a teacher without a profile is shown with teacherProfile null (detail is read-only)", async () => {
      const t = await teacher({ profile: false });
      const res = await asAdmin().get(`${BASE}/${t._id.toString()}`);
      expect(res.status).toBe(200);
      expect(res.body.data.teacher.teacherProfile).toBeNull();
    });
  });

  // ------------------------------------------------------------------ approve / reject
  describe("decisions (8–14, 20)", () => {
    it("(10) approves a pending teacher: status, timestamp and actor recorded atomically; no session revoked", async () => {
      const t = await signedIn(h, "teacher", "pending_approval");
      await createTeacherProfile(t.user._id);
      h.clock.advance(HOUR);
      const res = await asAdmin().post(`${BASE}/${t.user._id.toString()}/approve`);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe("Teacher approved");
      expect(res.body.data.teacher).toMatchObject({ id: t.user._id.toString(), status: "approved", statusReason: null, statusChangedAt: new Date(CLOCK_START.getTime() + HOUR).toISOString() });
      expect(JSON.stringify(res.body)).not.toMatch(SECRET_KEYS);
      const stored = await rawUser(t.user._id);
      expect(stored).toMatchObject({ status: "approved", statusReason: null, statusChangedAt: new Date(CLOCK_START.getTime() + HOUR), role: "teacher", schemaVersion: 1 });
      expect(String(stored?.statusChangedBy)).toBe(admin.user._id.toString());
      expect(await Session.countDocuments({ userId: t.user._id, revokedAt: null })).toBe(1);
    });

    it("(11) rejects a pending teacher with a reason: recorded, every session revoked", async () => {
      const t = await signedIn(h, "teacher", "pending_approval");
      await createSessionFor(h.sessions, t.user._id); // a second device
      await createTeacherProfile(t.user._id);
      const res = await asAdmin().post(`${BASE}/${t.user._id.toString()}/reject`, { reason: "  البيانات المقدمة غير مكتملة.\r\nيرجى التواصل مع الإدارة.  " });
      expect(res.status).toBe(200);
      expect(res.body.message).toBe("Teacher rejected");
      expect(res.body.data.teacher).toMatchObject({ status: "rejected", statusReason: "البيانات المقدمة غير مكتملة.\nيرجى التواصل مع الإدارة." });
      const stored = await rawUser(t.user._id);
      expect(stored).toMatchObject({ status: "rejected", statusReason: "البيانات المقدمة غير مكتملة.\nيرجى التواصل مع الإدارة." });
      expect(String(stored?.statusChangedBy)).toBe(admin.user._id.toString());
      expect(await Session.countDocuments({ userId: t.user._id, revokedAt: null })).toBe(0);
      expect(await Session.countDocuments({ userId: admin.user._id, revokedAt: null })).toBe(1);
    });

    it("rejects without a reason ({} or null) → statusReason null", async () => {
      const a = await teacher();
      const b = await teacher();
      expect((await asAdmin().post(`${BASE}/${a._id.toString()}/reject`, {})).body.data.teacher.statusReason).toBeNull();
      expect((await asAdmin().post(`${BASE}/${b._id.toString()}/reject`, { reason: null })).body.data.teacher.statusReason).toBeNull();
      expect((await rawUser(b._id))?.statusReason).toBeNull();
    });

    it("validates the reason: empty, too long, no Arabic letter, control characters, wrong type → 400, nothing changes", async () => {
      const t = await teacher();
      const cases: Array<[unknown, string]> = [
        ["   ", "too_short"],
        ["س".repeat(501), "too_long"],
        ["Your data is incomplete", "invalid_format"],
        ["بيانات\u0000ناقصة", "invalid_format"],
        ["بيانات\tناقصة", "invalid_format"],
        [42, "invalid_type"],
        [["سبب"], "invalid_type"],
      ];
      for (const [reason, code] of cases) {
        const res = await asAdmin().post(`${BASE}/${t._id.toString()}/reject`, { reason });
        expect(res.status, String(reason).slice(0, 20)).toBe(400);
        expect(res.body.error.details[0]).toMatchObject({ path: "reason", code });
      }
      expect((await asAdmin().post(`${BASE}/${t._id.toString()}/reject`, { reason: "س".repeat(500) })).status).toBe(200);
    });

    it("(20) status, actor and other fields cannot be injected through the body: unrecognized_key, nothing changes", async () => {
      const t = await teacher();
      const id = t._id.toString();
      const bodies: Array<[string, unknown]> = [
        ["approve", { status: "rejected" }],
        ["approve", { status: "approved" }],
        ["approve", { reason: "سبب" }],
        ["approve", { statusChangedBy: new Types.ObjectId().toString() }],
        ["reject", { status: "approved" }],
        ["reject", { reason: "سبب", role: "admin" }],
        ["reject", { reason: "سبب", statusChangedAt: "2000-01-01T00:00:00.000Z" }],
      ];
      for (const [action, body] of bodies) {
        const res = await asAdmin().post(`${BASE}/${id}/${action}`, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.error.details.some((d: { code: string }) => d.code === "unrecognized_key")).toBe(true);
      }
      const arrayBody = await asAdmin().post(`${BASE}/${id}/approve`, []);
      expect(arrayBody.status).toBe(400);
      expect(await rawUser(t._id)).toMatchObject({ status: "pending_approval", statusChangedBy: null, statusChangedAt: null });
    });

    it("(12, 13) a repeated decision is 409 TEACHER_STATUS_CONFLICT with the current status, and the first record is kept", async () => {
      const a = await teacher();
      const r = await teacher();
      expect((await asAdmin().post(`${BASE}/${a._id.toString()}/approve`)).status).toBe(200);
      expect((await asAdmin().post(`${BASE}/${r._id.toString()}/reject`, { reason: "غير مستوفٍ للشروط" })).status).toBe(200);
      const [firstA, firstR] = [await rawUser(a._id), await rawUser(r._id)];
      h.clock.advance(HOUR);
      const second = await signedIn(h, "admin");
      const cases: Array<[string, string, unknown, string]> = [
        [a._id.toString(), "approve", {}, "approved"],
        [a._id.toString(), "reject", {}, "approved"],
        [r._id.toString(), "reject", { reason: "سبب آخر" }, "rejected"],
        [r._id.toString(), "approve", {}, "rejected"],
      ];
      for (const [id, action, body, status] of cases) {
        for (const token of [admin.token, second.token]) {
          const res = await h.as(token).post(`${BASE}/${id}/${action}`, body);
          expect([res.status, res.body.error.code, res.body.error.details], `${action} ${status}`).toEqual([409, "TEACHER_STATUS_CONFLICT", { status }]);
        }
      }
      expect(await rawUser(a._id)).toEqual(firstA);
      expect(await rawUser(r._id)).toEqual(firstR);
    });

    it("approved → rejected, rejected → approved, suspended → anything are not allowed (409), legacy/unknown/non-teacher → 404", async () => {
      const s = await teacher({ status: "suspended" });
      for (const action of ["approve", "reject"]) {
        const res = await asAdmin().post(`${BASE}/${s._id.toString()}/${action}`);
        expect([res.status, res.body.error.details]).toEqual([409, { status: "suspended" }]);
      }
      const student = await signedIn(h, "student");
      const legacy = await mongoose.connection.collection("users").insertOne({ fullName: "مستخدم قديم", email: "legacy3@example.com", role: "teacher", status: "pending_approval", createdAt: new Date() });
      for (const id of [new Types.ObjectId(), admin.user._id, student.user._id, legacy.insertedId]) {
        for (const action of ["approve", "reject"]) {
          const res = await asAdmin().post(`${BASE}/${id.toString()}/${action}`);
          expect([res.status, res.body.error.code]).toEqual([404, "NOT_FOUND"]);
        }
      }
      expect(await mongoose.connection.collection("users").findOne({ _id: legacy.insertedId })).toMatchObject({ status: "pending_approval" });
      expect((await rawUser(admin.user._id))?.status).toBe("approved");
    });

    it("(9) a teacher whose profile is missing cannot be decided: 409 TEACHER_PROFILE_MISSING, nothing written, logged by id", async () => {
      const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const t = await signedIn(h, "teacher", "pending_approval");
      for (const action of ["approve", "reject"]) {
        const res = await asAdmin().post(`${BASE}/${t.user._id.toString()}/${action}`);
        expect([res.status, res.body.error.code]).toEqual([409, "TEACHER_PROFILE_MISSING"]);
      }
      expect(await rawUser(t.user._id)).toMatchObject({ status: "pending_approval", statusChangedAt: null, statusChangedBy: null });
      expect(await Session.countDocuments({ userId: t.user._id, revokedAt: null })).toBe(1);
      expect(errors.mock.calls.map(String).join()).toContain(`missing_profile teacherId=${t.user._id.toString()}`);
    });

    it("logs the decision by ids only: never the reason, the email or the name", async () => {
      const info = vi.spyOn(logger, "info").mockImplementation(() => undefined);
      const t = await teacher({ email: "private@example.com" });
      await asAdmin().post(`${BASE}/${t._id.toString()}/reject`, { reason: "سبب خاص جدًا" });
      const lines = info.mock.calls.map((call) => String(call[0]));
      expect(lines).toContain(`admin.teachers.rejected teacherId=${t._id.toString()} adminId=${admin.user._id.toString()}`);
      expect(lines.join("\n")).not.toMatch(/private@example|سبب خاص|أحمد/);
    });
  });

  // ------------------------------------------------------------------ concurrency
  describe("concurrency (14)", () => {
    const race = async (id: string, actions: Array<"approve" | "reject">) => {
      const admins = await Promise.all(actions.map(() => signedIn(h, "admin")));
      return Promise.all(actions.map((action, i) => h.as((admins[i] as { token: string }).token).post(`${BASE}/${id}/${action}`, action === "reject" ? { reason: "سبب الرفض" } : {})));
    };
    const winners = (results: request.Response[]) => results.filter((res) => res.status === 200);

    it.each([
      ["approve vs approve", Array<"approve">(10).fill("approve")],
      ["reject vs reject", Array<"reject">(10).fill("reject")],
      ["approve vs reject", ["approve", "reject", "approve", "reject", "approve", "reject", "approve", "reject"] as Array<"approve" | "reject">],
      ["reject vs approve", ["reject", "approve", "reject", "approve", "reject", "approve", "reject", "approve"] as Array<"approve" | "reject">],
    ])("%s: exactly one request succeeds, the others are 409, and the stored status is the winner's", async (_name, actions) => {
      const t = await teacher();
      const results = await race(t._id.toString(), actions);
      expect(winners(results)).toHaveLength(1);
      expect(results.filter((res) => res.status === 409)).toHaveLength(actions.length - 1);
      const won = (winners(results)[0] as request.Response).body.data.teacher.status;
      const stored = await rawUser(t._id);
      expect(stored?.status).toBe(won);
      for (const res of results.filter((x) => x.status === 409)) expect(res.body.error.details).toEqual({ status: won });
    });

    it("with every pre-check passed at once (blinded), the atomic filter still lets exactly one decision through", async () => {
      const t = await teacher();
      const real = await TeacherProfile.findOne({ userId: t._id }).lean();
      const n = 8;
      let arrived = 0;
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => (release = resolve));
      // Every request reaches the profile read only after its own status pre-check saw "pending_approval"; the barrier
      // holds them all there, so ALL of them have passed the pre-checks before any update runs.
      vi.spyOn(TeacherProfile, "findOne").mockImplementation((() => ({
        select: () => ({
          lean: async () => {
            arrived += 1;
            if (arrived === n) release();
            await barrier;
            return real;
          },
        }),
      })) as never);
      const actions = Array.from({ length: n }, (_, i) => (i % 2 ? "reject" : "approve") as "approve" | "reject");
      const results = await race(t._id.toString(), actions);
      expect(arrived).toBe(n);
      expect(winners(results)).toHaveLength(1);
      expect(results.filter((res) => res.status === 409)).toHaveLength(n - 1);
    });
  });

  // ------------------------------------------------------------------ sessions after a decision
  describe("teacher sessions after a decision (21–24)", () => {
    it("(23, 21) pending → 403 ACCOUNT_NOT_APPROVED on teacher features; after approval the SAME session passes and /auth/me says approved", async () => {
      const t = await signedIn(h, "teacher", "pending_approval");
      await createTeacherProfile(t.user._id);
      const before = await h.as(t.token).feature();
      expect([before.status, before.body.error.code, before.body.error.details]).toEqual([403, "ACCOUNT_NOT_APPROVED", { status: "pending_approval" }]);
      expect((await h.as(t.token).get(ME)).body.data.user.status).toBe("pending_approval");

      expect((await asAdmin().post(`${BASE}/${t.user._id.toString()}/approve`)).status).toBe(200);

      const me = await h.as(t.token).get(ME);
      expect(me.status).toBe(200);
      expect(me.body.data.user).toMatchObject({ status: "approved", teacherProfile: { yearsOfExperience: 8 } });
      expect(JSON.stringify(me.body)).not.toMatch(/statusChangedBy|statusChangedAt|statusReason/);
      expect((await h.as(t.token).feature()).status).toBe(200);
    });

    it("(21) an approved teacher logs in with its existing password and reaches teacher features", async () => {
      const user = await createUser({ role: "teacher", status: "pending_approval", email: "login@example.com", passwordHash: await (await realHasher()).hash(PASSWORD) });
      await createTeacherProfile(user._id);
      await asAdmin().post(`${BASE}/${user._id.toString()}/approve`);
      const login = await request(h.app).post(LOGIN).set("Origin", ORIGIN).send({ email: "login@example.com", password: PASSWORD });
      expect([login.status, login.body.data.user.status]).toEqual([200, "approved"]);
      expect((await h.as(tokenOf(login)).feature()).status).toBe(200);
    });

    it("(22) after rejection the existing session is dead (revoked → 401 SESSION_EXPIRED), features refused, login → 403 ACCOUNT_REJECTED with the reason", async () => {
      const user = await createUser({ role: "teacher", status: "pending_approval", email: "rejected@example.com", passwordHash: await (await realHasher()).hash(PASSWORD) });
      await createTeacherProfile(user._id);
      const { token } = await createSessionFor(h.sessions, user._id);
      await asAdmin().post(`${BASE}/${user._id.toString()}/reject`, { reason: "المؤهلات غير كافية" });

      const me = await h.as(token).get(ME);
      expect([me.status, me.body.error.code]).toEqual([401, "SESSION_EXPIRED"]);
      const feature = await h.as(token).feature();
      expect([feature.status, feature.body.error.code]).toEqual([401, "SESSION_EXPIRED"]);
      const login = await request(h.app).post(LOGIN).set("Origin", ORIGIN).send({ email: "rejected@example.com", password: PASSWORD });
      expect([login.status, login.body.error.code, login.body.error.details, tokenOf(login)]).toEqual([403, "ACCOUNT_REJECTED", { reason: "المؤهلات غير كافية" }, null]);
    });

    it("(22) even if session revocation FAILS after a rejection, the decision stands and requireAuth still refuses the session", async () => {
      const errors = vi.spyOn(logger, "error").mockImplementation(() => undefined);
      const t = await signedIn(h, "teacher", "pending_approval");
      await createTeacherProfile(t.user._id);
      vi.spyOn(h.sessions, "revokeAllForUser").mockRejectedValueOnce(new Error("simulated outage"));
      const res = await asAdmin().post(`${BASE}/${t.user._id.toString()}/reject`);
      expect(res.status).toBe(200);
      expect((await rawUser(t.user._id))?.status).toBe("rejected");
      expect(await Session.countDocuments({ userId: t.user._id, revokedAt: null })).toBe(1); // revocation failed
      expect(errors.mock.calls.map(String).join()).toContain(`revoke_failed teacherId=${t.user._id.toString()} error=Error`);
      const me = await h.as(t.token).get(ME);
      expect([me.status, me.body.error.code]).toEqual([403, "ACCOUNT_REJECTED"]);
      expect(await Session.countDocuments({ userId: t.user._id, revokedAt: null })).toBe(0); // requireAuth revoked it
    });

    it("(22) a rejected teacher cannot regain access with client-side state: a remembered status or role is ignored", async () => {
      const t = await signedIn(h, "teacher", "pending_approval");
      await createTeacherProfile(t.user._id);
      await asAdmin().post(`${BASE}/${t.user._id.toString()}/reject`);
      const res = await request(h.app).get(ME).set("Cookie", `${cookieHeader(t.token)}; status=approved; role=admin`).set("X-Status", "approved");
      expect(res.status).toBe(401);
      expect((await h.as(t.token).feature()).status).toBe(401);
      expect((await request(h.app).get(BASE).set("Origin", ORIGIN).set("Cookie", cookieHeader(t.token))).status).toBe(401);
    });

    it("(24) Sprint 1 flows are unchanged: admin /auth/me, teacher /auth/me and logout behave as before", async () => {
      const me = await asAdmin().get(ME);
      expect([me.status, me.body.data.user.role]).toEqual([200, "admin"]);
      const logout = await asAdmin().post("/api/v1/auth/logout");
      expect(logout.status).toBe(200);
      expect((await asAdmin().get(BASE)).status).toBe(401);
    });
  });

  it("the admin module only reads, and writes users through one conditional findOneAndUpdate (no delete, no unconditional update)", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/modules/admin/teacher-approval.service.ts", import.meta.url)), "utf8");
    expect(source).not.toMatch(/deleteOne|deleteMany|findOneAndDelete|findByIdAndUpdate|updateMany|replaceOne|\.save\(|insertMany|\.create\(/);
    expect(source.match(/findOneAndUpdate\(/g)).toHaveLength(1);
    expect(source).toMatch(/status: "pending_approval" \}/);
  });
});

// ==================================================================================================================== P2-C
/**
 * Sprint 4.5 P2-C - the best-effort audit of teacher decisions (D-P2-1, owner decisions O-6 and O-8). The decision, its answer,
 * its errors, its sessions and its email are exactly those of Sprint 2 whatever happens to the audit; the audit block has its own
 * error boundary. Diagnostics hold ids and a `category` only. Writes go to `alnajah_test` only.
 */
describe.skipIf(!reachable)("P2-C best-effort teacher decision audit on alnajah_test", () => {
  const REJECTION = "المؤهلات المرفقة غير كافية حاليًا 6603";

  function auditedHarness(audit?: AuditService) {
    const clock = fakeClock();
    const sessions = serviceWithClock({ now: clock.now });
    const mail = new InMemoryMailService();
    const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
    const teachers = createTeacherApprovalService({ sessions, now: clock.now, mail, ...(audit ? { audit } : {}) });
    const app = createApp({ auth, adminTeachers: teachers });
    const post = (token: string, path: string, body: unknown = {}) =>
      request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json").set("Cookie", cookieHeader(token)).send(JSON.stringify(body));
    return { app, clock, sessions, mail, post };
  }

  async function adminOf(x: ReturnType<typeof auditedHarness>) {
    const user = await createUser({ role: "admin", status: "approved" });
    return { user, token: (await createSessionFor(x.sessions, user._id)).token };
  }
  async function pendingTeacher(email?: string) {
    const user = await createUser({ role: "teacher", status: "pending_approval", ...(email ? { email } : {}) });
    await createTeacherProfile(user._id);
    return user;
  }
  const events = () => mongoose.connection.collection("adminAuditLog").find({}).sort({ _id: 1 }).toArray();
  const collectionNames = async () => (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  /** The answer without what differs between two fixtures (ids, email, creation time): the rest must be identical. */
  const shape = (body: unknown): string =>
    JSON.stringify(body, (key, value) => (key === "id" || key === "email" || key === "createdAt" || key === "userId" ? "<x>" : value));

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), AdminAuditEvent.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await AdminAuditEvent.createCollection().catch(() => undefined);
    await AdminAuditEvent.createIndexes();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("approval with the audit index: one teacher.approved event keyed by the decision stamp; no reason", async () => {
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    const res = await x.post(admin.token, `${BASE}/${t._id}/approve`);
    expect(res.status).toBe(200);
    const stored = await rawUser(t._id);
    const all = await events();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      actorType: "admin",
      action: "teacher.approved",
      targetType: "teacher",
      before: { status: "pending_approval" },
      after: { status: "approved" },
      reason: null,
      meta: {},
      dedupeKey: `teacher.approved:${t._id.toString()}:${(stored?.statusChangedAt as Date).getTime()}`,
    });
    expect(String(all[0]?.actorId)).toBe(admin.user._id.toString());
    expect(String(all[0]?.targetId)).toBe(t._id.toString());
  });

  it("rejection with the audit index: one teacher.rejected event with the STORED reason (trimmed); sessions revoked as before", async () => {
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    await createSessionFor(x.sessions, t._id);
    const res = await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: `  ${REJECTION}  ` });
    expect(res.status).toBe(200);
    const [event] = await events();
    expect(event).toMatchObject({ action: "teacher.rejected", before: { status: "pending_approval" }, after: { status: "rejected" }, reason: REJECTION });
    expect((await rawUser(t._id))?.statusReason).toBe(REJECTION);
    expect(await mongoose.connection.collection("sessions").countDocuments({ userId: t._id, revokedAt: null })).toBe(0);
  });

  it("a rejection without a reason records reason null", async () => {
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    expect((await x.post(admin.token, `${BASE}/${t._id}/reject`, {})).status).toBe(200);
    expect((await events())[0]).toMatchObject({ action: "teacher.rejected", reason: null });
  });

  it("O-6: without IDX-04 the decision succeeds (never 503), nothing is written, the collection is not created, and the skip is logged by ids", async () => {
    await mongoose.connection.db!.dropCollection("adminAuditLog");
    const logs = captureLogs();
    const x = auditedHarness();
    const admin = await adminOf(x);
    const a = await pendingTeacher();
    const r = await pendingTeacher();
    expect((await x.post(admin.token, `${BASE}/${a._id}/approve`)).status).toBe(200);
    expect((await x.post(admin.token, `${BASE}/${r._id}/reject`, { reason: REJECTION })).status).toBe(200);
    expect((await rawUser(a._id))?.status).toBe("approved");
    expect((await rawUser(r._id))?.status).toBe("rejected");
    expect(await collectionNames()).not.toContain("adminAuditLog");
    const text = logs.lines().join("\n");
    expect(text).toContain(`admin.audit.skipped category=index_unavailable action=teacher.approved teacherId=${a._id.toString()} adminId=${admin.user._id.toString()}`);
    expect(text).toContain(`admin.audit.skipped category=index_unavailable action=teacher.rejected teacherId=${r._id.toString()}`);
    expect(logs.all()).not.toMatch(/6603|reason=|@example\.com/);
  });

  it("O-6: the answer, the sessions and the email are identical with and without a working audit", async () => {
    // With the audit.
    const ok = auditedHarness();
    const okAdmin = await adminOf(ok);
    const t1 = await pendingTeacher("same@example.com");
    await createSessionFor(ok.sessions, t1._id);
    const approvedOk = await ok.post(okAdmin.token, `${BASE}/${t1._id}/approve`);
    const t2 = await pendingTeacher("other@example.com");
    await createSessionFor(ok.sessions, t2._id);
    const rejectedOk = await ok.post(okAdmin.token, `${BASE}/${t2._id}/reject`, { reason: REJECTION });
    const sessionsOk = [await mongoose.connection.collection("sessions").countDocuments({ userId: t1._id, revokedAt: null }), await mongoose.connection.collection("sessions").countDocuments({ userId: t2._id, revokedAt: null })];
    const mailOk = ok.mail.decisions.map((d) => [d.decision, d.reason]);
    expect(await events()).toHaveLength(2);

    // Without it (every audit write fails).
    await clearCollections();
    const failing: AuditService = { ...createAuditService(), ensureWritable: async () => undefined, record: async () => { throw new AuditWriteError("teacher.approved", "teacher", null, "MongoServerError"); } };
    const bad = auditedHarness(failing);
    const badAdmin = await adminOf(bad);
    const u1 = await pendingTeacher("same@example.com");
    await createSessionFor(bad.sessions, u1._id);
    const approvedBad = await bad.post(badAdmin.token, `${BASE}/${u1._id}/approve`);
    const u2 = await pendingTeacher("other@example.com");
    await createSessionFor(bad.sessions, u2._id);
    const rejectedBad = await bad.post(badAdmin.token, `${BASE}/${u2._id}/reject`, { reason: REJECTION });

    expect([approvedBad.status, rejectedBad.status]).toEqual([approvedOk.status, rejectedOk.status]);
    expect(shape(approvedBad.body)).toBe(shape(approvedOk.body));
    expect(shape(rejectedBad.body)).toBe(shape(rejectedOk.body));
    expect([await mongoose.connection.collection("sessions").countDocuments({ userId: u1._id, revokedAt: null }), await mongoose.connection.collection("sessions").countDocuments({ userId: u2._id, revokedAt: null })]).toEqual(sessionsOk);
    expect(bad.mail.decisions.map((d) => [d.decision, d.reason])).toEqual(mailOk);
    expect(await events()).toHaveLength(0);
  });

  it("O-8: a storage write failure is logged as write_failed with the error class only (no driver text, no reason)", async () => {
    const logs = captureLogs();
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    vi.spyOn(AdminAuditEvent, "create").mockRejectedValueOnce(Object.assign(new Error(`write failed near ${REJECTION} at mongodb://u:p@h`), { name: "MongoServerError" }) as never);
    const res = await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: REJECTION });
    expect(res.status).toBe(200);
    expect(res.body.data.teacher.status).toBe("rejected");
    expect(x.mail.decisions).toHaveLength(1);
    const text = logs.lines().join("\n");
    expect(text).toContain(`admin.audit.write_failed category=write_failed action=teacher.rejected teacherId=${t._id.toString()} adminId=${admin.user._id.toString()} error=MongoServerError`);
    expect(logs.all()).not.toMatch(/6603|mongodb:|u:p@|write failed near/);
    expect(await events()).toHaveLength(0);
  });

  it("O-8: every other audit outcome is contained and categorised: invalid event, unexpected error, unexpected gate error, duplicate, gate refusal inside record", async () => {
    const cases: Array<[string, Partial<AuditService>]> = [
      ["admin.audit.write_failed category=invalid_event", { ensureWritable: async () => undefined, record: async () => { throw new AuditInputError([{ path: "reason", code: "too_long" }]); } }],
      ["admin.audit.write_failed category=unexpected", { ensureWritable: async () => undefined, record: async () => { throw new Error(`boom ${REJECTION}`); } }],
      ["admin.audit.skipped category=unexpected", { ensureWritable: async () => { throw new TypeError(`probe ${REJECTION}`); } }],
      ["admin.audit.skipped category=duplicate", { ensureWritable: async () => undefined, record: async () => ({ status: "duplicate" as const }) }],
      ["admin.audit.skipped category=index_unavailable", { ensureWritable: async () => undefined, record: async () => { throw new AppError(503, "SERVICE_UNAVAILABLE", "The audit log is not available yet"); } }],
    ];
    for (const [expected, override] of cases) {
      await clearCollections();
      const logs = captureLogs();
      const x = auditedHarness({ ...createAuditService(), ...override });
      const admin = await adminOf(x);
      const t = await pendingTeacher();
      const res = await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: REJECTION });
      expect(res.status, expected).toBe(200);
      expect((await rawUser(t._id))?.status, expected).toBe("rejected");
      expect(x.mail.decisions, expected).toHaveLength(1);
      expect(logs.lines().join("\n"), expected).toContain(`${expected} action=teacher.rejected teacherId=${t._id.toString()}`);
      expect(logs.all(), expected).not.toMatch(/6603|boom|probe/);
      vi.restoreAllMocks();
    }
  });

  it("the audit boundary covers only the audit: a failing decision (409, 404, 400, 403) still fails as before and writes no event", async () => {
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    expect((await x.post(admin.token, `${BASE}/${t._id}/approve`)).status).toBe(200);
    const again = await x.post(admin.token, `${BASE}/${t._id}/approve`);
    expect([again.status, again.body.error.code]).toEqual([409, "TEACHER_STATUS_CONFLICT"]);
    expect((await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: REJECTION })).status).toBe(409);
    expect((await x.post(admin.token, `${BASE}/${new Types.ObjectId()}/approve`)).status).toBe(404);
    expect((await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: "latin only" })).status).toBe(400);
    const noProfile = await createUser({ role: "teacher", status: "pending_approval" });
    expect((await x.post(admin.token, `${BASE}/${noProfile._id}/approve`)).body.error.code).toBe("TEACHER_PROFILE_MISSING");
    const student = await createUser({ role: "student", status: "approved" });
    const studentToken = (await createSessionFor(x.sessions, student._id)).token;
    expect((await x.post(studentToken, `${BASE}/${noProfile._id}/approve`)).status).toBe(403);
    expect(await events()).toHaveLength(1); // only the one committed decision
  });

  it("concurrent decisions on one teacher: one wins, one event", async () => {
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    const res = await Promise.all([x.post(admin.token, `${BASE}/${t._id}/approve`), x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: REJECTION }), x.post(admin.token, `${BASE}/${t._id}/approve`)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await events()).toHaveLength(1);
  });

  it("no historical backfill: teachers decided before (or decided while the audit was unavailable) never get an event later", async () => {
    await mongoose.connection.db!.dropCollection("adminAuditLog");
    const x = auditedHarness();
    const admin = await adminOf(x);
    const early = await pendingTeacher();
    expect((await x.post(admin.token, `${BASE}/${early._id}/approve`)).status).toBe(200); // skipped: no index
    const legacyApproved = await createUser({ role: "teacher", status: "approved" });
    await createTeacherProfile(legacyApproved._id);

    // The index arrives; reading and listing teachers, and a new decision, write only the new decision's event.
    await AdminAuditEvent.createCollection().catch(() => undefined);
    await AdminAuditEvent.createIndexes();
    const later = await pendingTeacher();
    await request(x.app).get(BASE).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token));
    await request(x.app).get(`${BASE}/${early._id}`).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token));
    expect((await x.post(admin.token, `${BASE}/${later._id}/approve`)).status).toBe(200);
    const all = await events();
    expect(all.map((e) => String(e.targetId))).toEqual([later._id.toString()]);
  });

  it("the teacher-visible answers and logs never carry the rejection reason as a diagnostic; the event is the only audit copy", async () => {
    const logs = captureLogs();
    const x = auditedHarness();
    const admin = await adminOf(x);
    const t = await pendingTeacher();
    expect((await x.post(admin.token, `${BASE}/${t._id}/reject`, { reason: REJECTION })).status).toBe(200);
    expect(logs.all()).not.toContain("6603");
    expect((await events()).map((e) => e.reason)).toEqual([REJECTION]);
  });

  it("the teacher service source keeps the audit inside its own boundary and logs no reason", () => {
    const source = readFileSync(fileURLToPath(new URL("../src/modules/admin/teacher-approval.service.ts", import.meta.url)), "utf8");
    const logLines = source.split("\n").filter((line) => /logger\.(info|warn|error)\(/.test(line));
    for (const line of logLines.filter((l) => l.includes("admin.audit."))) expect(/reason|statusReason|email/i.test(line), line).toBe(false);
    expect(source).not.toMatch(/admin\.audit\.[a-z_]+ reason=/);
    // The decision itself (the conditional update) is outside the audit helper.
    const helper = source.slice(source.indexOf("async function recordDecision"), source.indexOf("async function notify"));
    expect(helper).not.toContain("findOneAndUpdate");
    expect(helper).not.toContain("revokeAllForUser");
    expect(helper).not.toContain("sendTeacherDecisionEmail");
  });
});

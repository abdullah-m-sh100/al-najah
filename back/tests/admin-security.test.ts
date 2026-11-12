import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { createAdminRateLimiters } from "../src/middlewares/rate-limit.js";
import { createTeacherApprovalService } from "../src/modules/admin/teacher-approval.service.js";
import { createAuthServices } from "../src/modules/auth/auth.routes.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { InMemoryMailService } from "../src/modules/mail/index.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { LOGIN, ORIGIN, cookieHeader, realHasher } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * S2-UNIFIED-06 — admin security controls: per-admin rate limits (TA-D-12), the last-admin invariant, and the admin
 * authentication / authorization regressions. `alnajah_test` only; the limiters run on an injected clock (no sleeping).
 */

const reachable = await isTestDatabaseReachable();
const BASE = "/api/v1/admin/teachers";


function harness() {
  const clock = fakeClock();
  let limiterMs = Date.parse("2031-06-01T00:00:00.000Z");
  const sessions = serviceWithClock({ now: clock.now });
  const auth = createAuthServices({ mail: new InMemoryMailService(), now: clock.now, getPasswordHasher: realHasher, sessions });
  const app = createApp({
    auth,
    adminTeachers: createTeacherApprovalService({ sessions, now: clock.now }),
    adminRateLimiters: createAdminRateLimiters(() => limiterMs),
  });
  const withCookie = (req: request.Test, token: string | null) => (token ? req.set("Cookie", cookieHeader(token)) : req);
  return {
    app,
    sessions,
    advance: (ms: number) => void (limiterMs += ms),
    get: (path: string, token: string | null, headers: Record<string, string> = {}) => {
      const req = withCookie(request(app).get(path).set("Origin", ORIGIN), token);
      for (const [k, v] of Object.entries(headers)) req.set(k, v);
      return req;
    },
    post: (path: string, token: string | null, body: unknown = {}, headers: Record<string, string> = {}) => {
      const req = withCookie(request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json"), token);
      for (const [k, v] of Object.entries(headers)) req.set(k, v);
      return req.send(JSON.stringify(body));
    },
  };
}
type H = ReturnType<typeof harness>;

async function signedIn(h: H, role: "admin" | "teacher" | "student", status: "approved" | "pending_approval" = "approved") {
  const user = await createUser({ role, status, phone: role === "teacher" ? "+201012345678" : null });
  const { token } = await createSessionFor(h.sessions, user._id);
  return { user, token };
}

async function pendingTeacher() {
  const user = await createUser({ role: "teacher", status: "pending_approval" });
  await createTeacherProfile(user._id);
  return user;
}

const statusOf = async (id: Types.ObjectId) => (await mongoose.connection.collection("users").findOne({ _id: id }))?.status;

/** Sends `n` requests one after the other and returns their statuses. */
async function burst(n: number, send: (i: number) => request.Test): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push((await send(i)).status);
  return out;
}

describe.skipIf(!reachable)("S2-UNIFIED-06 admin security controls on alnajah_test", () => {
  let h: H;
  let admin: Awaited<ReturnType<typeof signedIn>>;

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

  // ------------------------------------------------------------------ rate limits
  describe("admin rate limits (TA-D-12)", () => {
    it("(10, 12, 16, 17) reads: 120 per minute per admin; the 121st is 429 RATE_LIMITED with Retry-After and the standard envelope", async () => {
      const t = await pendingTeacher();
      const statuses = await burst(120, (i) => h.get(i % 2 ? BASE : `${BASE}/${t._id.toString()}`, admin.token));
      expect(statuses.every((s) => s === 200)).toBe(true);
      const limited = await h.get(BASE, admin.token);
      expect(limited.status).toBe(429);
      expect(limited.headers["retry-after"]).toBe("60");
      expect(limited.headers["cache-control"]).toBe("no-store");
      expect(limited.body).toEqual({ success: false, error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later.", details: { retryAfterSeconds: 60 } } });
      expect(JSON.stringify(limited.body)).not.toMatch(/admin-read|user:|[0-9a-f]{24}/);
    });

    it("(11, 12, 18) decisions: 10 per minute per admin, every attempt counts; the 11th is 429 and changes NOTHING", async () => {
      const t = await pendingTeacher();
      const statuses = await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { status: "approved" }));
      expect(statuses).toEqual(Array(10).fill(400)); // invalid attempts still use the budget
      const limited = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
      expect([limited.status, limited.body.error.code, limited.body.error.details.retryAfterSeconds]).toEqual([429, "RATE_LIMITED", 60]);
      expect(await statusOf(t._id)).toBe("pending_approval");
      const reject = await h.post(`${BASE}/${t._id.toString()}/reject`, admin.token, { reason: "سبب" });
      expect(reject.status).toBe(429); // approve and reject share the decision budget
      expect(await statusOf(t._id)).toBe("pending_approval");
      expect(await mongoose.connection.collection("users").findOne({ _id: t._id })).toMatchObject({ statusChangedAt: null, statusChangedBy: null });
    });

    it("(13) the window expires: Retry-After counts down and the budget comes back after a minute (injected clock)", async () => {
      const t = await pendingTeacher();
      await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { bad: 1 }));
      h.advance(45_000);
      const limited = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
      expect([limited.status, limited.headers["retry-after"]]).toEqual([429, "15"]);
      h.advance(14_999);
      expect((await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token)).status).toBe(429);
      h.advance(1);
      const after = await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token);
      expect(after.status).toBe(200);
      expect(await statusOf(t._id)).toBe("approved");
    });

    it("reads and decisions have SEPARATE budgets", async () => {
      const t = await pendingTeacher();
      await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { bad: 1 }));
      expect((await h.get(BASE, admin.token)).status).toBe(200);
      const other = await signedIn(h, "admin");
      await burst(120, () => h.get(BASE, other.token));
      expect((await h.get(BASE, other.token)).status).toBe(429);
      expect((await h.post(`${BASE}/${t._id.toString()}/approve`, other.token)).status).toBe(200);
    });

    it("(14) independent admins: one admin's exhausted budget does not limit another", async () => {
      const t = await pendingTeacher();
      const other = await signedIn(h, "admin");
      await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { bad: 1 }));
      expect((await h.post(`${BASE}/${t._id.toString()}/approve`, admin.token)).status).toBe(429);
      expect((await h.post(`${BASE}/${t._id.toString()}/approve`, other.token)).status).toBe(200);
    });

    it("(15) the budget key is the validated admin, not client input: forged ids, roles and IPs neither reset nor move it", async () => {
      const t = await pendingTeacher();
      await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { bad: 1 }));
      const forged = {
        "X-Forwarded-For": "203.0.113.9",
        "X-Real-IP": "203.0.113.10",
        "X-Admin-Id": new Types.ObjectId().toString(),
        "X-User-Id": new Types.ObjectId().toString(),
        "X-Role": "admin",
      };
      expect((await h.post(`${BASE}/${t._id.toString()}/approve?adminId=x&role=admin`, admin.token, {}, forged)).status).toBe(429);
      expect((await h.get(`${BASE}?status=pending_approval`, admin.token, forged)).status).toBe(200); // reads are separate
      expect(await statusOf(t._id)).toBe("pending_approval");
    });

    it("(2, 4, 5, 6) authentication and roles still answer FIRST: anonymous 401, student/teacher 403 — never 429, never a consumed admin budget", async () => {
      const t = await pendingTeacher();
      await burst(10, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token, { bad: 1 }));
      const student = await signedIn(h, "student");
      const teacher = await signedIn(h, "teacher");
      const pending = await signedIn(h, "teacher", "pending_approval");
      for (let i = 0; i < 15; i += 1) {
        expect((await h.post(`${BASE}/${t._id.toString()}/approve`, null)).status).toBe(401);
        expect((await h.post(`${BASE}/${t._id.toString()}/approve`, student.token)).status).toBe(403);
        expect((await h.post(`${BASE}/${t._id.toString()}/approve`, teacher.token)).status).toBe(403);
        expect((await h.post(`${BASE}/${t._id.toString()}/approve`, pending.token)).status).toBe(403);
      }
      const revoked = await signedIn(h, "admin");
      await mongoose.connection.collection("sessions").updateMany({ userId: revoked.user._id }, { $set: { revokedAt: new Date() } });
      expect((await h.get(BASE, revoked.token)).status).toBe(401); // (4) invalid session
      expect((await h.get(BASE, "x".repeat(43))).status).toBe(401);
      expect(await statusOf(t._id)).toBe("pending_approval");
    });

    it("(22, 23, 24) CSRF, Origin and JSON guards still run before the limiter and the handler", async () => {
      const t = await pendingTeacher();
      const path = `${BASE}/${t._id.toString()}/approve`;
      const foreign = await request(h.app).post(path).set("Origin", "https://evil.example").set("Content-Type", "application/json").set("Cookie", cookieHeader(admin.token)).send("{}");
      expect([foreign.status, foreign.body.error.code]).toEqual([403, "ORIGIN_NOT_ALLOWED"]);
      const noOrigin = await request(h.app).post(path).set("Content-Type", "application/json").set("Cookie", cookieHeader(admin.token)).send("{}");
      expect(noOrigin.status).toBe(403);
      const form = await request(h.app).post(path).set("Origin", ORIGIN).set("Cookie", cookieHeader(admin.token)).type("form").send("a=1");
      expect([form.status, form.body.error.code]).toEqual([415, "UNSUPPORTED_MEDIA_TYPE"]);
      // None of those consumed the budget: ten real attempts are still available.
      expect(await burst(9, () => h.post(path, admin.token, { bad: 1 }))).toEqual(Array(9).fill(400));
      expect((await h.post(path, admin.token)).status).toBe(200);
    });

    it("(19) concurrent decisions stay atomic under the limiter: 15 parallel approvals by one admin → exactly one 200, 9 conflicts, 5 limited", async () => {
      const t = await pendingTeacher();
      const results = await Promise.all(Array.from({ length: 15 }, () => h.post(`${BASE}/${t._id.toString()}/approve`, admin.token)));
      const count = (s: number) => results.filter((r) => r.status === s).length;
      expect([count(200), count(409), count(429)]).toEqual([1, 9, 5]);
      expect(await statusOf(t._id)).toBe("approved");
      const stored = await mongoose.connection.collection("users").findOne({ _id: t._id });
      expect(String(stored?.statusChangedBy)).toBe(admin.user._id.toString());
    });

    it("normal use is never limited: browsing 6 filters × 10 pages and 5 details twice stays well under 120", async () => {
      const teachers = await Promise.all(Array.from({ length: 5 }, () => pendingTeacher()));
      const paths = ["", "?status=approved", "?status=rejected", "?status=pending_approval", "?page=2", "?status=approved&page=2"].flatMap((q) => Array(10).fill(`${BASE}${q}`));
      for (const t of [...teachers, ...teachers]) paths.push(`${BASE}/${t._id.toString()}`);
      expect((await burst(paths.length, (i) => h.get(paths[i] as string, admin.token))).every((s) => s === 200)).toBe(true);
      expect(paths.length).toBe(70);
    });
  });

  // ------------------------------------------------------------------ last admin / admin accounts
  describe("last-admin invariant and admin accounts (20, 7, 8, 1, 3)", () => {
    const SRC = fileURLToPath(new URL("../src/", import.meta.url));
    const sourceFiles = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith(".ts") ? [full] : [];
      });

    it("(20) no route can delete, demote, suspend or re-status anyone: no DELETE/PUT/PATCH route exists, and the admin API is exactly four routes", () => {
      interface Layer { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } }
      const routes: string[] = [];
      const walk = (stack: Layer[], depth: number) => {
        for (const layer of stack) {
          if (layer.route) routes.push(`${depth}:${Object.keys(layer.route.methods).sort().join(",")}:${layer.route.path}`);
          else if (layer.handle?.stack) walk(layer.handle.stack, depth + 1);
        }
      };
      walk((h.app as unknown as { router: { stack: Layer[] } }).router.stack, 0);
      expect(routes.filter((r) => /delete|put|patch/.test(r.split(":")[1] as string))).toEqual([]);
      expect(routes.filter((r) => r.includes("teachers")).sort()).toEqual([
        "2:get:/teachers",
        "2:get:/teachers/:id",
        "2:post:/teachers/:id/approve",
        "2:post:/teachers/:id/reject",
      ]);
      for (const file of sourceFiles(SRC)) {
        const text = readFileSync(file, "utf8");
        expect(text, file).not.toMatch(/router\.(delete|put|patch)\(|app\.(delete|put|patch)\(/);
        expect(text, file).not.toMatch(/User\.(deleteOne|deleteMany|findOneAndDelete|findByIdAndDelete|updateMany|replaceOne)\(/);
      }
    });

    it("(20) an admin cannot be approved, rejected or otherwise targeted through the teacher API — even the only admin", async () => {
      expect(await User.countDocuments({ role: "admin" })).toBe(1); // the last (only) admin
      for (const action of ["approve", "reject"]) {
        const res = await h.post(`${BASE}/${admin.user._id.toString()}/${action}`, admin.token, action === "reject" ? { reason: "سبب" } : {});
        expect([res.status, res.body.error.code]).toEqual([404, "NOT_FOUND"]);
      }
      expect(await mongoose.connection.collection("users").findOne({ _id: admin.user._id })).toMatchObject({ role: "admin", status: "approved", statusChangedAt: null });
      expect(await Session.countDocuments({ userId: admin.user._id, revokedAt: null })).toBe(1);
    });

    it("(20) `role` is immutable in the model: an update that tries to demote an admin is stripped by Mongoose", async () => {
      await User.updateOne({ _id: admin.user._id }, { $set: { role: "teacher" } });
      await User.findOneAndUpdate({ _id: admin.user._id }, { $set: { role: "student" } });
      expect((await mongoose.connection.collection("users").findOne({ _id: admin.user._id }))?.role).toBe("admin");
    });

    it("(7) there is no public admin registration: no such route, and public registration refuses role/status", async () => {
      for (const path of ["/api/v1/auth/admin/register", "/api/v1/admin/register", "/api/v1/admin/admins", "/api/v1/auth/register"]) {
        const res = await request(h.app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json").send('{"email":"x@example.com"}');
        expect([401, 404], path).toContain(res.status); // /admin/* requires a session first; nothing creates an account
      }
      const res = await request(h.app).post("/api/v1/auth/teacher/register").set("Origin", ORIGIN).send({ email: "x@example.com", role: "admin", status: "approved" });
      expect(res.status).toBe(400);
      expect(res.body.error.details.map((d: { code: string }) => d.code)).toEqual(["unrecognized_key", "unrecognized_key"]);
      expect(await User.countDocuments({ role: "admin" })).toBe(1);
    });

    it("(8, 1, 3) admin passwords are Argon2id hashes, never returned; an approved admin logs in through the normal login", async () => {
      const hash = await (await realHasher()).hash("Adm1n-Pass-2031");
      expect(hash).toMatch(/^\$argon2id\$/);
      const second = await createUser({ role: "admin", status: "approved", email: "second.admin@example.com", phone: null, passwordHash: hash });
      expect((await User.findById(second._id).lean())?.passwordHash).toBeUndefined(); // select: false
      const login = await request(h.app).post(LOGIN).set("Origin", ORIGIN).send({ email: "second.admin@example.com", password: "Adm1n-Pass-2031" });
      expect([login.status, login.body.data.user.role, login.body.data.user.status]).toEqual([200, "admin", "approved"]);
      expect(JSON.stringify(login.body)).not.toMatch(/argon2|passwordHash|Adm1n-Pass/);
      const wrong = await request(h.app).post(LOGIN).set("Origin", ORIGIN).send({ email: "second.admin@example.com", password: "Wrong-Pass-2031" });
      expect([wrong.status, wrong.body.error.code]).toEqual([401, "INVALID_CREDENTIALS"]);
    });

    it("(3) a non-approved admin document (not creatable through any route) would still be refused by requireApproved", async () => {
      const odd = await createUser({ role: "admin", status: "pending_approval", phone: null });
      const { token } = await createSessionFor(h.sessions, odd._id);
      const res = await h.get(BASE, token);
      expect([res.status, res.body.error.code]).toEqual([403, "ACCOUNT_NOT_APPROVED"]);
    });

    it("(21) every write of this file goes to alnajah_test (the real accounts are checked read-only outside the suite)", () => {
      expect(mongoose.connection.name).toBe("alnajah_test");
    });
  });
});

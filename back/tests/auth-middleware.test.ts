import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import express, { type Express } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { env } from "../src/config/env.js";
import { errorHandler } from "../src/middlewares/error-handler.js";
import { createAuthMiddleware } from "../src/modules/auth/auth.middleware.js";
import { Session, User } from "../src/modules/auth/models/index.js";
import { sendSuccess } from "../src/utils/api-response.js";
import { serializeClearedSessionCookie } from "../src/utils/cookies.js";
import { CLOCK_START, DAY, HOUR, createSessionFor, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reachable = await isTestDatabaseReachable();
const ORIGIN = env.FRONTEND_URL;
const COOKIE = env.SESSION_COOKIE_NAME;

describe.skipIf(!reachable)("requireAuth / requireRole / requireApproved on throw-away routes (contract §5.2, §8.5)", () => {
  const clock = fakeClock();
  let app: Express;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), Session.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    clock.set(CLOCK_START);
    const service = serviceWithClock(clock);
    const { requireAuth, requireRole, requireApproved } = createAuthMiddleware(service, ORIGIN);
    app = express();
    const ok = (req: express.Request, res: express.Response) => sendSuccess(res, { id: req.auth?.user._id.toString(), role: req.auth?.user.role });
    app.get("/t/any", requireAuth, ok);
    app.get("/t/teacher", requireAuth, requireRole("teacher"), requireApproved, ok);
    app.get("/t/student", requireAuth, requireRole("student"), requireApproved, ok);
    app.get("/t/admin", requireAuth, requireRole("admin"), ok);
    app.get("/t/teacher-or-admin", requireAuth, requireRole("teacher", "admin"), ok);
    app.get("/t/role-without-auth", requireRole("teacher"), ok);
    app.get("/t/approved-without-auth", requireApproved, ok);
    app.use(errorHandler);
    (app as Express & { service: typeof service }).service = service;
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const service = () => (app as Express & { service: ReturnType<typeof serviceWithClock> }).service;
  async function sessionFor(fixture: Parameters<typeof createUser>[0] = {}) {
    const user = await createUser(fixture);
    return { user, ...(await createSessionFor(service(), user._id)) };
  }
  const get = (path: string, token?: string, headers: Record<string, string> = {}) => {
    const req = request(app).get(path);
    if (token !== undefined) req.set("Cookie", `${COOKIE}=${token}`);
    for (const [name, value] of Object.entries(headers)) req.set(name, value);
    return req;
  };

  it("AC-RBAC-01 no session → 401 UNAUTHENTICATED in the standard envelope, no Set-Cookie", async () => {
    const res = await get("/t/any");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ success: false, error: { code: "UNAUTHENTICATED", message: expect.any(String) } });
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("AC-ME-03 a garbage cookie → 401 UNAUTHENTICATED and the cookie is cleared with the same attributes", async () => {
    const res = await get("/t/any").set("Cookie", `${COOKIE}=not a valid token!`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
    expect(res.headers["set-cookie"]).toEqual([serializeClearedSessionCookie()]);
  });

  it("an unknown but well-formed token → 401 UNAUTHENTICATED and the cookie is cleared", async () => {
    const res = await get("/t/any", "A".repeat(43));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
    expect(res.headers["set-cookie"]).toEqual([serializeClearedSessionCookie()]);
  });

  it("AC-ME-04 an expired session → 401 SESSION_EXPIRED, cookie cleared, no user data", async () => {
    const { token } = await sessionFor();
    clock.advance(8 * DAY);
    const res = await get("/t/any", token);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ success: false, error: { code: "SESSION_EXPIRED", message: "Your session has expired. Please log in again." } });
    expect(res.headers["set-cookie"]).toEqual([serializeClearedSessionCookie()]);
  });

  it("a valid session reaches the route with the user attached; the cookie is untouched", async () => {
    const { user, token } = await sessionFor({ status: "approved" });
    const res = await get("/t/any", token);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: user.id, role: "teacher" });
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  describe("AC-RBAC: roles and approval", () => {
    it("RBAC-02 a pending teacher: 403 ACCOUNT_NOT_APPROVED with details.status; the same session still reaches the any-session route", async () => {
      const { token } = await sessionFor({ status: "pending_approval" });
      const blocked = await get("/t/teacher", token);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error).toMatchObject({ code: "ACCOUNT_NOT_APPROVED", details: { status: "pending_approval" } });
      expect((await get("/t/any", token)).status).toBe(200);
    });

    it("RBAC-03 an approved teacher passes", async () => {
      const { token } = await sessionFor({ status: "approved" });
      expect((await get("/t/teacher", token)).status).toBe(200);
    });

    it("RBAC-04 a student and an admin on a teacher route → 403 FORBIDDEN; a teacher on an admin route → 403 FORBIDDEN", async () => {
      const student = await sessionFor({ role: "student" });
      const admin = await sessionFor({ role: "admin" });
      const teacher = await sessionFor({ role: "teacher" });
      for (const token of [student.token, admin.token]) {
        const res = await get("/t/teacher", token);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("FORBIDDEN");
      }
      const res = await get("/t/admin", teacher.token);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    });

    it("RBAC-05 order: a pending teacher on a student-only route gets FORBIDDEN (role is checked before approval)", async () => {
      const { token } = await sessionFor({ role: "teacher", status: "pending_approval" });
      const res = await get("/t/student", token);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    });

    it("RBAC-06 an approved admin passes requireRole('admin'); requireRole accepts several roles", async () => {
      const admin = await sessionFor({ role: "admin" });
      const teacher = await sessionFor({ role: "teacher" });
      const student = await sessionFor({ role: "student" });
      expect((await get("/t/admin", admin.token)).status).toBe(200);
      expect((await get("/t/teacher-or-admin", teacher.token)).status).toBe(200);
      expect((await get("/t/teacher-or-admin", admin.token)).status).toBe(200);
      expect((await get("/t/teacher-or-admin", student.token)).status).toBe(403);
    });

    it("wiring mistakes fail closed: requireRole / requireApproved without requireAuth → 401", async () => {
      expect((await get("/t/role-without-auth")).status).toBe(401);
      expect((await get("/t/approved-without-auth")).status).toBe(401);
    });

    it("a client cannot claim a role: nothing in the request (header, cookie, query) changes the role the server uses", async () => {
      const { token } = await sessionFor({ role: "student" });
      const res = await get("/t/admin?role=admin", token, { "X-Role": "admin", "X-User-Role": "admin" });
      expect(res.status).toBe(403);
    });
  });

  describe("status changes take effect on the very next request (S-6, AC-ME-06)", () => {
    it.each([
      ["rejected", "ACCOUNT_REJECTED", "Documents could not be verified."],
      ["suspended", "ACCOUNT_SUSPENDED", null],
    ] as const)("approval changed to %s → 403 %s with details.reason, cookie cleared, session revoked", async (status, code, reason) => {
      const { user, token, sessionId } = await sessionFor({ status: "approved" });
      expect((await get("/t/any", token)).status).toBe(200);

      await User.updateOne({ _id: user._id }, { $set: { status, statusReason: reason } });
      const res = await get("/t/any", token);
      expect(res.status).toBe(403);
      expect(res.body.error).toEqual({ code, message: expect.any(String), details: { reason } });
      expect(res.headers["set-cookie"]).toEqual([serializeClearedSessionCookie()]);
      expect((await Session.findById(sessionId).lean())?.revokedAt).not.toBeNull();
    });

    it("approval takes effect immediately: a pending teacher becomes approved and passes with the same cookie", async () => {
      const { user, token } = await sessionFor({ status: "pending_approval" });
      expect((await get("/t/teacher", token)).status).toBe(403);
      await User.updateOne({ _id: user._id }, { $set: { status: "approved" } });
      expect((await get("/t/teacher", token)).status).toBe(200);
    });

    it("a changed role is honoured on the next request too (loaded from the database each time)", async () => {
      const { user, token } = await sessionFor({ role: "student" });
      expect((await get("/t/student", token)).status).toBe(200);
      // `role` is immutable through Mongoose; a direct write models a database administrator's change.
      await User.collection.updateOne({ _id: user._id }, { $set: { role: "teacher" } });
      expect((await get("/t/student", token)).status).toBe(403);
    });
  });

  describe("renewal re-sends the cookie only for Frontend-originated requests (S-2, AC-SES-07/09, AC-DEV-02)", () => {
    const flags = (cookie: string) => cookie.split("; ").map((part) => part.split("=")[0]);

    it("allowed Origin, more than an hour since last use → the same token is re-sent with a fresh Max-Age", async () => {
      const { token } = await sessionFor();
      clock.advance(2 * HOUR);
      const res = await get("/t/any", token, { Origin: ORIGIN });
      expect(res.status).toBe(200);
      const [cookie] = res.headers["set-cookie"] as unknown as string[];
      expect(cookie).toContain(`${COOKIE}=${token}`);
      expect(cookie).toContain("Max-Age=604800");
      expect(flags(cookie as string)).toEqual(expect.arrayContaining(["Path", "HttpOnly", "SameSite", "Max-Age"]));
      expect(cookie).toContain("SameSite=Lax");
      expect(cookie).not.toMatch(/Domain=/i);
    });

    it("the same-origin proxy topology: no Origin, Sec-Fetch-Site same-origin and an allowed Referer → renewed", async () => {
      const { token } = await sessionFor();
      clock.advance(2 * HOUR);
      const res = await get("/t/any", token, { "Sec-Fetch-Site": "same-origin", Referer: `${ORIGIN}/teacher` });
      expect(res.headers["set-cookie"]).toHaveLength(1);
    });

    it.each([
      ["no Origin or Referer", {}],
      ["a foreign Origin", { Origin: "http://evil.example" }],
      ["Origin null", { Origin: "null" }],
      ["a cross-site navigation (Sec-Fetch-Site cross-site, allowed Referer)", { "Sec-Fetch-Site": "cross-site", Referer: `${ORIGIN}/` }],
      ["same-origin with a foreign Referer", { "Sec-Fetch-Site": "same-origin", Referer: "http://evil.example/" }],
      ["same-origin with no Referer", { "Sec-Fetch-Site": "same-origin" }],
    ])("%s → the request succeeds but the session is NOT renewed", async (_label, headers) => {
      const { token, sessionId } = await sessionFor();
      clock.advance(2 * HOUR);
      const res = await get("/t/any", token, headers);
      expect(res.status).toBe(200);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect((await Session.findById(sessionId).lean())?.lastUsedAt).toEqual(CLOCK_START);
    });

    it("within the hour nothing is re-sent even for the Frontend", async () => {
      const { token } = await sessionFor();
      clock.advance(30 * 60 * 1000);
      expect((await get("/t/any", token, { Origin: ORIGIN })).headers["set-cookie"]).toBeUndefined();
    });
  });

  describe("no secret ever reaches a response or a log", () => {
    it("no response contains the token, its hash or any password hash", async () => {
      const { token, stored } = await sessionFor();
      clock.advance(2 * HOUR);
      const bodies: string[] = [];
      for (const [path, headers] of [["/t/any", { Origin: ORIGIN }], ["/t/teacher", {}], ["/t/admin", {}]] as const) {
        const res = await get(path, token, headers);
        bodies.push(JSON.stringify(res.body), JSON.stringify(res.headers).replace(token, "<cookie>"));
      }
      const all = bodies.join("\n");
      expect(all).not.toContain(stored.tokenHash);
      expect(all).not.toMatch(/passwordHash|\$argon2|emailVerification|schemaVersion/);
      expect(all.split(token).length).toBe(1); // the token appears only in the Set-Cookie header, which was masked above
    });

    it("the middleware and the service never hand the token, cookie or password to a logger", () => {
      for (const file of ["auth.middleware.ts", "session.service.ts"]) {
        const source = readFileSync(join(BACK, "src", "modules", "auth", file), "utf8");
        const calls = source.match(/logger\.\w+\([^)]*\)/g) ?? [];
        for (const call of calls) expect(call, file).not.toMatch(/token|cookie|password|hash/i);
      }
    });
  });
});

import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { createSessionService } from "../src/modules/auth/session.service.js";
import { serializeClearedSessionCookie } from "../src/utils/cookies.js";
import { CLOCK_START, DAY, HOUR, createTeacherProfile, createUser } from "./helpers/auth-fixtures.js";
import {
  COMPLETE,
  LOGIN,
  LOGOUT,
  ME,
  ORIGIN,
  REGISTER,
  VERIFY,
  captureLogs,
  completionBody,
  cookieHeader,
  createHarness,
  rawSessions,
  rawUsers,
  realHasher,
  requestLink,
  setCookieOf,
  snapshot,
  tokenOf,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const EMAIL = "ahmed@example.com";
const PASSWORD = "Correct-Horse-9";
const CLEARED = serializeClearedSessionCookie();

describe.skipIf(!reachable)("POST /auth/logout and GET /auth/me (contract §4.5, §4.6, §2.6.1, T-9)", () => {
  let h: Harness;
  let hash: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
    hash = await (await realHasher()).hash(PASSWORD);
  });
  beforeEach(async () => {
    await clearCollections();
    h = await createHarness();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  async function account(fixture: Parameters<typeof createUser>[0] = {}, withProfile = true) {
    const user = await createUser({ email: EMAIL, passwordHash: hash, ...fixture });
    if ((fixture.role ?? "teacher") === "teacher" && withProfile) await createTeacherProfile(user._id);
    return user;
  }
  /** Logs in through the real endpoint and returns the session token. */
  async function signIn(email = EMAIL, harness: Harness = h): Promise<string> {
    const res = await harness.post(LOGIN, { email, password: PASSWORD });
    expect(res.status).toBe(200);
    return tokenOf(res) as string;
  }
  const me = (token?: string, headers: Record<string, string> = {}) => h.get(ME, { ...(token ? { Cookie: cookieHeader(token) } : {}), ...headers });
  const logout = (token?: string, headers: Record<string, string> = {}) => {
    const req = h.post(LOGOUT, {});
    if (token) req.set("Cookie", cookieHeader(token));
    for (const [name, value] of Object.entries(headers)) req.set(name, value);
    return req;
  };

  describe("POST /auth/logout", () => {
    it("revokes the current session, answers 200 { data: null } and clears the cookie with the same attributes", async () => {
      const user = await account();
      const token = await signIn();
      h.clock.advance(60_000);

      const res = await logout(token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: null, message: "Logged out" });
      expect(res.headers["set-cookie"]).toEqual([CLEARED]);
      expect(res.headers["cache-control"]).toBe("no-store");

      const [stored] = await Session.find({ userId: user._id }).lean();
      expect(stored?.revokedAt).toEqual(new Date(CLOCK_START.getTime() + 60_000));
    });

    it("AC-LOG-08: afterwards the old cookie is dead — /auth/me answers 401 SESSION_EXPIRED and clears it", async () => {
      await account();
      const token = await signIn();
      await logout(token);
      const after = await me(token);
      expect(after.status).toBe(401);
      expect(after.body.error.code).toBe("SESSION_EXPIRED");
      expect(after.headers["set-cookie"]).toEqual([CLEARED]);
    });

    it("revokes ONLY the current session: the same user's other session and other users' sessions stay valid", async () => {
      await account();
      await account({ email: "other@example.com" });
      const first = await signIn();
      const second = await signIn();
      const stranger = await signIn("other@example.com");
      await logout(first);
      expect((await me(first)).status).toBe(401);
      expect((await me(second)).status).toBe(200);
      expect((await me(stranger)).status).toBe(200);
    });

    it("AC-LOG-09: idempotent — a second logout, no cookie, an unknown, expired, revoked or malformed cookie all answer 200 and the clearing cookie", async () => {
      await account();
      const token = await signIn();
      expect((await logout(token)).status).toBe(200);
      for (const cookie of [token, undefined, "A".repeat(43)]) {
        const res = await logout(cookie);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: null, message: "Logged out" });
        expect(res.headers["set-cookie"]).toEqual([CLEARED]);
      }
      const malformed = await h.post(LOGOUT, {}).set("Cookie", `${env.SESSION_COOKIE_NAME}=not a valid token!`);
      expect(malformed.status).toBe(200);
      expect(malformed.headers["set-cookie"]).toEqual([CLEARED]);

      const expired = await signIn();
      h.clock.advance(8 * DAY);
      expect((await logout(expired)).status).toBe(200);
    });

    it("keeps the first revocation time on repeated logouts", async () => {
      await account();
      const token = await signIn();
      await logout(token);
      h.clock.advance(HOUR);
      await logout(token);
      expect((await Session.findOne().lean())?.revokedAt).toEqual(CLOCK_START);
    });

    it("AC-LOG-10: a foreign Origin → 403 and the session stays valid; wrong Content-Type → 415 and the session stays valid; no Origin/Referer with a cookie → 403", async () => {
      await account();
      const token = await signIn();
      const foreign = await request(h.app).post(LOGOUT).set("Origin", "http://evil.example").set("Cookie", cookieHeader(token)).send({});
      expect(foreign.status).toBe(403);
      expect(foreign.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
      const noType = await request(h.app).post(LOGOUT).set("Origin", ORIGIN).set("Cookie", cookieHeader(token));
      expect(noType.status).toBe(415);
      const plain = await request(h.app).post(LOGOUT).set("Origin", ORIGIN).set("Cookie", cookieHeader(token)).set("Content-Type", "text/plain").send("x");
      expect(plain.status).toBe(415);
      const bare = await request(h.app).post(LOGOUT).set("Cookie", cookieHeader(token)).send({});
      expect(bare.status).toBe(403);
      expect((await me(token)).status).toBe(200);
    });

    it("malformed JSON → 400 INVALID_JSON and the session is not revoked; unknown body fields are rejected", async () => {
      await account();
      const token = await signIn();
      const bad = await request(h.app).post(LOGOUT).set("Origin", ORIGIN).set("Cookie", cookieHeader(token)).set("Content-Type", "application/json").send("{bad");
      expect(bad.body.error.code).toBe("INVALID_JSON");
      const extra = await h.post(LOGOUT, { everywhere: true }).set("Cookie", cookieHeader(token));
      expect(extra.status).toBe(400);
      expect((await me(token)).status).toBe(200);
    });

    it("the 121st logout in a minute from one IP → 429", async () => {
      for (let i = 0; i < 120; i++) await h.post(LOGOUT, {});
      expect((await h.post(LOGOUT, {})).status).toBe(429);
    });

    it("never exposes the token: not in the body or in any header except the (clearing) Set-Cookie", async () => {
      await account();
      const token = await signIn();
      const res = await logout(token);
      expect(JSON.stringify(res.body) + JSON.stringify(res.headers)).not.toContain(token);
    });

    it("GET /auth/logout does not exist (no GET aliases)", async () => {
      expect((await h.get(LOGOUT)).status).toBe(404);
    });
  });

  describe("GET /auth/me", () => {
    it("AC-ME-02: no cookie → 401 UNAUTHENTICATED, no Set-Cookie", async () => {
      const res = await me();
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ success: false, error: { code: "UNAUTHENTICATED", message: expect.any(String) } });
      expect(res.headers["set-cookie"]).toBeUndefined();
    });

    it("AC-ME-03: a garbage cookie → 401 UNAUTHENTICATED and the response clears it", async () => {
      for (const cookie of [`${env.SESSION_COOKIE_NAME}=not a valid token!`, cookieHeader("A".repeat(43)), `${env.SESSION_COOKIE_NAME}=`]) {
        const res = await h.get(ME, { Cookie: cookie });
        expect(res.status, cookie).toBe(401);
        expect(res.body.error.code).toBe("UNAUTHENTICATED");
        expect(res.headers["set-cookie"]).toEqual([CLEARED]);
      }
    });

    it("AC-ME-01: a valid session → 200 with the AuthUser (teacher with profile), nothing sensitive", async () => {
      await account({ status: "approved" });
      const token = await signIn();
      const res = await me(token);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          user: {
            id: expect.stringMatching(/^[0-9a-f]{24}$/),
            fullName: "أحمد محمد علي",
            email: EMAIL,
            phone: "+201012345678",
            role: "teacher",
            status: "approved",
            emailVerified: true,
            createdAt: expect.any(String),
            lastLoginAt: CLOCK_START.toISOString(),
            teacherProfile: { subjects: ["الرياضيات", "الفيزياء"], gradeLevels: ["grade_10", "grade_11", "grade_12"], yearsOfExperience: 8, bio: expect.any(String) },
          },
        },
        message: "Success",
      });
      const text = JSON.stringify(res.body) + JSON.stringify(res.headers);
      expect(text).not.toMatch(/passwordHash|\$argon2|emailVerification|tokenHash|"_id"|schemaVersion|statusReason|statusChangedBy|passwordChangedAt|__v/);
      expect(text).not.toContain(token);
      expect(text).not.toContain(sha256(token));
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("a pending_approval teacher is authenticated and can read /me; roles admin and student too (no teacherProfile)", async () => {
      await account({ status: "pending_approval" });
      await account({ email: "admin@example.com", role: "admin", status: "approved", phone: null });
      await account({ email: "student@example.com", role: "student", status: "approved", phone: null });
      expect((await me(await signIn())).body.data.user.status).toBe("pending_approval");
      for (const email of ["admin@example.com", "student@example.com"]) {
        const res = await me(await signIn(email));
        expect(res.status).toBe(200);
        expect(res.body.data.user).not.toHaveProperty("teacherProfile");
      }
    });

    it("AC-ME-04: an idle-expired, absolute-expired or revoked session → 401 SESSION_EXPIRED and the cookie is cleared (the document still exists)", async () => {
      await account();
      const idle = await signIn();
      h.clock.advance(7 * DAY + 1000);
      const expired = await me(idle);
      expect(expired.status).toBe(401);
      expect(expired.body.error.code).toBe("SESSION_EXPIRED");
      expect(expired.headers["set-cookie"]).toEqual([CLEARED]);
      expect(await Session.countDocuments()).toBe(1);

      h.clock.set(CLOCK_START);
      const absolute = await signIn();
      await Session.updateOne({ _id: (await Session.findOne({}).sort({ createdAt: -1 }).lean())?._id }, { $set: { expiresAt: new Date(CLOCK_START.getTime() + 60 * DAY) } });
      h.clock.set(new Date(CLOCK_START.getTime() + 31 * DAY));
      expect((await me(absolute)).body.error.code).toBe("SESSION_EXPIRED");

      h.clock.set(CLOCK_START);
      const revoked = await signIn();
      await Session.updateMany({}, { $set: { revokedAt: CLOCK_START } });
      expect((await me(revoked)).body.error.code).toBe("SESSION_EXPIRED");
    });

    it.each([
      ["suspended", "ACCOUNT_SUSPENDED", "Reported by a student."],
      ["rejected", "ACCOUNT_REJECTED", null],
    ] as const)("AC-ME-06: the account became %s mid-session → 403 %s with details.reason, the session is revoked, the cookie cleared", async (status, code, reason) => {
      const user = await account();
      const token = await signIn();
      expect((await me(token)).status).toBe(200);
      await User.updateOne({ _id: user._id }, { $set: { status, statusReason: reason } });

      const res = await me(token);
      expect(res.status).toBe(403);
      expect(res.body.error).toEqual({ code, message: expect.any(String), details: { reason } });
      expect(res.headers["set-cookie"]).toEqual([CLEARED]);
      expect((await Session.findOne({ userId: user._id }).lean())?.revokedAt).not.toBeNull();
      expect((await me(token)).body.error.code).toBe("SESSION_EXPIRED");
    });

    it("an approval takes effect on the very next /me (an admin approved the teacher meanwhile)", async () => {
      const user = await account({ status: "pending_approval" });
      const token = await signIn();
      expect((await me(token)).body.data.user.status).toBe("pending_approval");
      await User.updateOne({ _id: user._id }, { $set: { status: "approved" } });
      expect((await me(token)).body.data.user.status).toBe("approved");
    });

    it("AC-ME-07: the user was deleted → 401 UNAUTHENTICATED and the orphan session is removed", async () => {
      const user = await account();
      const token = await signIn();
      await User.deleteOne({ _id: user._id });
      const res = await me(token);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("UNAUTHENTICATED");
      expect(await Session.countDocuments()).toBe(0);
    });

    it("nothing the client sends decides role or status: headers, query and cookies named like them are ignored", async () => {
      await account({ role: "student", status: "pending_approval", phone: null });
      const token = await signIn();
      const res = await h.get(`${ME}?role=admin&status=approved`, { Cookie: `${cookieHeader(token)}; role=admin; status=approved`, "X-Role": "admin", "X-User-Status": "approved" });
      expect(res.body.data.user).toMatchObject({ role: "student", status: "pending_approval" });
    });

    it("AC-SES-07/09: renewal re-sends the same token only to a Frontend-originated request, after an hour", async () => {
      await account();
      const token = await signIn();
      h.clock.advance(2 * HOUR);

      const foreign = await me(token, { Origin: "http://evil.example" });
      expect(foreign.status).toBe(200);
      expect(foreign.headers["set-cookie"]).toBeUndefined();
      expect(foreign.headers["access-control-allow-origin"]).toBeUndefined();
      const bare = await me(token);
      expect(bare.headers["set-cookie"]).toBeUndefined();

      const renewed = await me(token, { Origin: ORIGIN });
      const cookie = setCookieOf(renewed);
      expect(cookie).toContain(`${env.SESSION_COOKIE_NAME}=${token}`);
      expect(cookie).toContain("Max-Age=604800");
      expect(cookie).toContain("HttpOnly");
      expect(cookie).toContain("SameSite=Lax");
      expect((await Session.findOne().lean())?.lastUsedAt).toEqual(new Date(CLOCK_START.getTime() + 2 * HOUR));
      expect(renewed.headers["access-control-allow-origin"]).toBe(ORIGIN);
      expect(renewed.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("the renewed session lives on: used every 6 days it outlives the 7-day idle window (until the 30-day cap)", async () => {
      await account();
      const token = await signIn();
      for (let day = 6; day <= 24; day += 6) {
        h.clock.set(new Date(CLOCK_START.getTime() + day * DAY));
        expect((await me(token, { Origin: ORIGIN })).status, `day ${day}`).toBe(200);
      }
      h.clock.set(new Date(CLOCK_START.getTime() + 31 * DAY));
      expect((await me(token, { Origin: ORIGIN })).body.error.code).toBe("SESSION_EXPIRED");
    });

    it("AC-CSRF-10: a /me without renewal writes nothing to users, teacherProfiles, sessions or pending registrations", async () => {
      await account();
      const token = await signIn();
      const before = await snapshot();
      await me(token);
      await me(token, { Origin: ORIGIN }); // inside the hour: no renewal write either
      await me(undefined, { Origin: "http://evil.example" });
      expect(await snapshot()).toBe(before);
    });

    it("a teacher without a profile (corrupt data) → 500 and one auth.integrity.missing_profile event", async () => {
      const user = await account({}, false);
      const token = (await createSessionService({ now: h.clock.now, idleTtlMs: 7 * DAY, absoluteTtlMs: 30 * DAY }).createSession(user._id)).token;
      const logs = captureLogs();
      const res = await me(token);
      expect(res.status).toBe(500);
      expect(logs.lines()).toContain(`auth.integrity.missing_profile userId=${user.id}`);
    });

    it("GET sends no body and no Content-Type: it is a CORS simple request (no preflight header is needed)", async () => {
      await account();
      const token = await signIn();
      const res = await request(h.app).get(ME).set("Cookie", cookieHeader(token)).set("Origin", ORIGIN);
      expect(res.status).toBe(200);
      expect((res.request as unknown as { header: Record<string, string> }).header["Content-Type"]).toBeUndefined();
    });

    it("the 121st /auth/me in a minute from one IP → 429", async () => {
      for (let i = 0; i < 120; i++) await h.get(ME);
      expect((await h.get(ME)).status).toBe(429);
    });

    it("POST and other methods on /auth/me do not exist", async () => {
      expect((await h.post(ME, {})).status).toBe(404);
    });
  });

  describe("the whole API flow over HTTP: request → verify → complete → login → me → logout → me", () => {
    it("works end to end, and no step before login creates a session or a cookie", async () => {
      const logs = captureLogs();
      const token = await requestLink(h, "flow@example.com");
      expect((await h.post(VERIFY, { token })).status).toBe(200);
      const done = await h.post(COMPLETE, completionBody(token, { password: "FlowPassw0rd-55" }));
      expect(done.status).toBe(201);
      expect(done.headers["set-cookie"]).toBeUndefined();
      expect(await rawSessions()).toHaveLength(0);

      // a wrong password first, then the real one
      expect((await h.post(LOGIN, { email: "flow@example.com", password: "Not-The-Password-1" })).status).toBe(401);
      const login = await h.post(LOGIN, { email: "flow@example.com", password: "FlowPassw0rd-55" });
      expect(login.status).toBe(200);
      expect(login.body.data.user).toMatchObject({ email: "flow@example.com", status: "pending_approval", emailVerified: true });
      const session = tokenOf(login) as string;

      const current = await me(session, { Origin: ORIGIN });
      expect(current.body.data.user.email).toBe("flow@example.com");
      expect((await logout(session)).status).toBe(200);
      expect((await me(session)).status).toBe(401);

      const everything = logs.all();
      for (const secret of ["FlowPassw0rd-55", "Not-The-Password-1", "flow@example.com", session, token]) expect(everything, secret).not.toContain(secret);
      expect((await rawUsers()).length).toBe(1);
    });

    it("an attacker's password from before verification cannot log in (RB-1 end to end)", async () => {
      await h.post(REGISTER, { email: "victim@example.com", password: "AttackerPw-123" }); // rejected: unrecognized_key
      const token = await requestLink(h, "victim@example.com");
      await h.post(COMPLETE, completionBody(token, { password: "VictimOwnPw-456" }));
      expect((await h.post(LOGIN, { email: "victim@example.com", password: "AttackerPw-123" })).status).toBe(401);
      expect((await h.post(LOGIN, { email: "victim@example.com", password: "VictimOwnPw-456" })).status).toBe(200);
    });

    it("no session exists for an email that has only a pending registration: login answers like an unknown account", async () => {
      await requestLink(h, "pending@example.com");
      const res = await h.post(LOGIN, { email: "pending@example.com", password: "Whatever-Pw-1" });
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    });
  });
});

import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { PASSWORD_HASH_PARAMS } from "../src/modules/auth/password-hasher.js";
import { serializeClearedSessionCookie } from "../src/utils/cookies.js";
import * as argon2 from "argon2";
import { CLOCK_START, DAY, createTeacherProfile, createUser } from "./helpers/auth-fixtures.js";
import {
  LOGIN,
  ME,
  ORIGIN,
  captureLogs,
  cookieHeader,
  createHarness,
  rawSessions,
  rawUsers,
  realHasher,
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

describe.skipIf(!reachable)("POST /auth/login and the failure-based limits (contract §4.4, §2.10, F-5, T-9)", () => {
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

  /** A teacher (with a profile) or another role with the known password. */
  async function account(fixture: Parameters<typeof createUser>[0] = {}) {
    const user = await createUser({ email: EMAIL, passwordHash: hash, ...fixture });
    if ((fixture.role ?? "teacher") === "teacher") await createTeacherProfile(user._id);
    return user;
  }
  const sibling = () => createHarness({ now: h.clock.now });
  const login = (email = EMAIL, password = PASSWORD, extra: Record<string, string> = {}, harness: Harness = h) => {
    const req = harness.post(LOGIN, { email, password });
    for (const [name, value] of Object.entries(extra)) req.set(name, value);
    return req;
  };

  describe("AC-LOG-01 / 02: success", () => {
    it("an approved teacher: 200, the AuthUser, the session cookie with the contract's attributes, no-store", async () => {
      await account({ status: "approved" });
      h.clock.advance(5 * 60_000);
      const res = await login();

      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe("no-store");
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
            lastLoginAt: new Date(CLOCK_START.getTime() + 5 * 60_000).toISOString(),
            teacherProfile: {
              subjects: ["الرياضيات", "الفيزياء"],
              gradeLevels: ["grade_10", "grade_11", "grade_12"],
              yearsOfExperience: 8,
              bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
            },
          },
        },
        message: "Logged in successfully",
      });

      const cookie = setCookieOf(res);
      expect(cookie).toMatch(new RegExp(`^${env.SESSION_COOKIE_NAME}=[A-Za-z0-9_-]{43}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800$`));
      expect(cookie).not.toMatch(/Domain=/i);
      expect(cookie).not.toMatch(/Secure/); // plain http in development and tests (§2.4)
    });

    it("the session in the database holds only the SHA-256 of the cookie value, with the clock's expiry; lastLoginAt is updated", async () => {
      const user = await account();
      const res = await login();
      const token = tokenOf(res) as string;

      const [stored] = await Session.find({ userId: user._id }).select("+tokenHash").lean();
      expect(stored?.tokenHash).toBe(sha256(token));
      expect(stored?.createdAt).toEqual(CLOCK_START);
      expect(stored?.expiresAt).toEqual(new Date(CLOCK_START.getTime() + 7 * DAY));
      expect(stored?.absoluteExpiresAt).toEqual(new Date(CLOCK_START.getTime() + 30 * DAY));
      expect(stored?.revokedAt).toBeNull();
      expect(JSON.stringify(await rawSessions())).not.toContain(token);
      expect((await User.findById(user._id).lean())?.lastLoginAt).toEqual(CLOCK_START);
    });

    it("never returns a hash, the token, verification data or any internal field", async () => {
      await account();
      const res = await login();
      const token = tokenOf(res) as string;
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/passwordHash|\$argon2|emailVerification|tokenHash|"_id"|schemaVersion|statusReason|statusChangedBy|__v|passwordChangedAt/);
      expect(text).not.toContain(token);
      expect(text).not.toContain(sha256(token));
      expect(Object.keys(res.body.data.user).sort()).toEqual(["createdAt", "email", "emailVerified", "fullName", "id", "lastLoginAt", "phone", "role", "status", "teacherProfile"]);
    });

    it("a pending_approval teacher gets 200 and a session (the restricted session of OD-18)", async () => {
      await account({ status: "pending_approval" });
      const res = await login();
      expect(res.status).toBe(200);
      expect(res.body.data.user.status).toBe("pending_approval");
      expect(tokenOf(res)).not.toBeNull();
      expect(await Session.countDocuments()).toBe(1);
    });

    it.each(["admin", "student"] as const)("an approved %s (a test fixture) gets 200 without a teacherProfile", async (role) => {
      await account({ role, status: "approved", phone: null });
      const res = await login();
      expect(res.status).toBe(200);
      expect(res.body.data.user.role).toBe(role);
      expect(res.body.data.user).not.toHaveProperty("teacherProfile");
      expect(res.body.data.user.phone).toBeNull();
    });

    it("the email is matched in any letter case and with surrounding spaces", async () => {
      await account();
      expect((await login("  AHMED@Example.COM ")).status).toBe(200);
    });

    it("each login creates its own session and concurrent sessions are allowed (S-7)", async () => {
      await account();
      const a = tokenOf(await login());
      const b = tokenOf(await login());
      expect(a).not.toBe(b);
      expect(await Session.countDocuments()).toBe(2);
    });
  });

  describe("AC-LOG-03: bad credentials are indistinguishable", () => {
    it("a wrong password and an unknown email give the same status, code, message, body and headers, and no cookie", async () => {
      await account();
      const wrong = await login(EMAIL, "Wrong-Password-1");
      const unknown = await login("nobody@example.com", PASSWORD);

      expect(wrong.status).toBe(401);
      expect(wrong.body).toEqual({ success: false, error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } });
      expect(unknown.text).toBe(wrong.text);
      expect(unknown.status).toBe(wrong.status);
      expect(unknown.headers["content-type"]).toBe(wrong.headers["content-type"]);
      expect(wrong.headers["set-cookie"]).toBeUndefined();
      expect(unknown.headers["set-cookie"]).toBeUndefined();
      expect(await rawSessions()).toHaveLength(0);
    });

    it("an unknown email runs a dummy verification (timing), a known one runs a real verification", async () => {
      await account();
      await login("nobody@example.com", "Whatever-1");
      expect(h.verifyCalls).toEqual({ verify: 0, dummy: 1 });
      await login(EMAIL, "Wrong-Password-1");
      expect(h.verifyCalls).toEqual({ verify: 1, dummy: 1 });
    });

    it("an unknown email takes a comparable time to a wrong password (no enumeration through timing)", async () => {
      await account();
      const time = async (email: string) => {
        const start = performance.now();
        await login(email, "Wrong-Password-1", {}, await sibling());
        return performance.now() - start;
      };
      await time("warm@example.com");
      const known = await time(EMAIL);
      const unknown = await time("nobody@example.com");
      // Not a timing proof (noise): it only rules out an unknown-email path that skips the Argon2 work entirely.
      expect(unknown).toBeGreaterThan(known / 5);
    });
  });

  describe("AC-LOG-04: status gates apply only after the password is proven", () => {
    it.each([
      ["pending_verification", 403, "EMAIL_NOT_VERIFIED", undefined],
      ["rejected", 403, "ACCOUNT_REJECTED", { reason: "Could not verify teaching credentials." }],
      ["suspended", 403, "ACCOUNT_SUSPENDED", { reason: "Reported by a student." }],
    ] as const)("%s + correct password → %i %s, no cookie, no session", async (status, http, code, details) => {
      await account({ status, statusReason: details?.reason ?? null, emailVerifiedAt: status === "pending_verification" ? null : undefined });
      const res = await login();
      expect(res.status).toBe(http);
      expect(res.body.error.code).toBe(code);
      expect(res.body.error.details).toEqual(details);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(await rawSessions()).toHaveLength(0);
    });

    it("a rejected or suspended account without a reason gets details.reason null", async () => {
      await account({ status: "rejected", statusReason: null });
      expect((await login()).body.error.details).toEqual({ reason: null });
    });

    it.each(["pending_verification", "rejected", "suspended"] as const)("%s + WRONG password → 401 INVALID_CREDENTIALS (the status is not leaked)", async (status) => {
      await account({ status });
      const res = await login(EMAIL, "Wrong-Password-1");
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
      expect(res.body.error).not.toHaveProperty("details");
    });
  });

  describe("AC-LOG-06: validation", () => {
    it.each<[string, Record<string, unknown>, string, string]>([
      ["no email", { password: PASSWORD }, "email", "required"],
      ["a malformed email", { email: "nope", password: PASSWORD }, "email", "invalid_email"],
      ["a non-string email", { email: 5, password: PASSWORD }, "email", "invalid_type"],
      ["no password", { email: EMAIL }, "password", "required"],
      ["an empty password", { email: EMAIL, password: "" }, "password", "too_short"],
      ["a non-string password", { email: EMAIL, password: 12345678 }, "password", "invalid_type"],
      ["a 129-character password", { email: EMAIL, password: "a".repeat(129) }, "password", "too_long"],
      ["an unknown field", { email: EMAIL, password: PASSWORD, role: "admin" }, "role", "unrecognized_key"],
    ])("%s → 400 VALIDATION_ERROR (%s %s), nothing hashed or created", async (_label, body, path, code) => {
      const res = await h.post(LOGIN, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path, code }));
      expect(h.verifyCalls).toEqual({ verify: 0, dummy: 0 });
      expect(await rawSessions()).toHaveLength(0);
    });

    it("an old weak password still logs in (the registration policy is not applied to login)", async () => {
      const weak = await (await realHasher()).hash("abc");
      await account({ passwordHash: weak });
      expect((await login(EMAIL, "abc")).status).toBe(200);
    });

    it("a 128-character password is accepted by validation (and judged by the hash)", async () => {
      await account();
      expect((await login(EMAIL, "a".repeat(128))).status).toBe(401);
    });

    it("the password is measured in characters: 70 emoji (140 UTF-16 units) are valid", async () => {
      const long = "😀".repeat(70);
      await account({ passwordHash: await (await realHasher()).hash(long) });
      expect((await login(EMAIL, long)).status).toBe(200);
    });

    it("NFKC: the same Arabic text typed with presentation forms logs in", async () => {
      await account({ passwordHash: await (await realHasher()).hash("لا-كلمة-123") });
      expect((await login(EMAIL, "ﻻ-كلمة-123")).status).toBe(200);
    });
  });

  describe("AC-LOG-07: session rotation (no fixation)", () => {
    it("logging in with a valid session cookie revokes that session and issues a different token", async () => {
      const user = await account();
      const first = tokenOf(await login()) as string;
      const second = await login(EMAIL, PASSWORD, { Cookie: cookieHeader(first) });

      expect(second.status).toBe(200);
      const newToken = tokenOf(second) as string;
      expect(newToken).not.toBe(first);
      const sessions = await Session.find({ userId: user._id }).select("+tokenHash").lean();
      expect(sessions.find((s) => s.tokenHash === sha256(first))?.revokedAt).not.toBeNull();
      expect(sessions.find((s) => s.tokenHash === sha256(newToken))?.revokedAt).toBeNull();
      expect((await h.get(ME, { Cookie: cookieHeader(first) })).body.error.code).toBe("SESSION_EXPIRED");
      expect((await h.get(ME, { Cookie: cookieHeader(newToken) })).status).toBe(200);
    });

    it("a session of ANOTHER user presented at login is revoked too, and the new session belongs to the one who logged in", async () => {
      const a = await account({ email: "a@example.com" });
      await account({ email: "b@example.com" });
      const tokenA = tokenOf(await login("a@example.com")) as string;
      const res = await login("b@example.com", PASSWORD, { Cookie: cookieHeader(tokenA) });
      expect(res.status).toBe(200);
      expect((await Session.findOne({ userId: a._id }).lean())?.revokedAt).not.toBeNull();
      expect((await h.get(ME, { Cookie: cookieHeader(tokenOf(res) as string) })).body.data.user.email).toBe("b@example.com");
    });

    it("a garbage, expired or unknown cookie does not prevent login and is replaced", async () => {
      await account();
      for (const cookie of [`${env.SESSION_COOKIE_NAME}=not a valid token!`, cookieHeader("A".repeat(43)), `${env.SESSION_COOKIE_NAME}=`]) {
        const res = await login(EMAIL, PASSWORD, { Cookie: cookie }, await sibling());
        expect(res.status, cookie).toBe(200);
        expect(tokenOf(res)).toMatch(/^[A-Za-z0-9_-]{43}$/);
      }
    });

    it("a failed login with a presented session leaves that session alone", async () => {
      await account();
      const token = tokenOf(await login()) as string;
      const failed = await login(EMAIL, "Wrong-Password-1", { Cookie: cookieHeader(token) });
      expect(failed.status).toBe(401);
      expect((await h.get(ME, { Cookie: cookieHeader(token) })).status).toBe(200);
    });
  });

  describe("integrity, legacy data and rehashing", () => {
    it("AC-REG-13: a teacher without a profile → 500, one auth.integrity.missing_profile event with the id only, no session", async () => {
      const logs = captureLogs();
      const user = await createUser({ email: EMAIL, passwordHash: hash });
      const res = await login();
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe("INTERNAL_SERVER_ERROR");
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(await rawSessions()).toHaveLength(0);
      const events = logs.lines().filter((line) => line.includes("auth.integrity.missing_profile"));
      expect(events).toEqual([`auth.integrity.missing_profile userId=${user.id}`]);
      expect(logs.all()).not.toContain(EMAIL);
    });

    it("AC-DB-05: a legacy document is answered like an unknown email, one auth.legacy_user_encountered event (id only), never modified", async () => {
      const logs = captureLogs();
      const id = new Types.ObjectId();
      await mongoose.connection.collection("users").insertOne({ _id: id, email: EMAIL, passwordHash: hash, role: "teacher", status: "approved", name: "قديم" });
      const before = await snapshot();
      const res = await login();
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
      expect(h.verifyCalls.dummy).toBe(1);
      expect(await snapshot()).toBe(before);
      expect(logs.lines().filter((l) => l.includes("auth.legacy_user_encountered"))).toEqual([`auth.legacy_user_encountered id=${id.toString()}`]);
      expect(logs.all()).not.toContain(EMAIL);
    });

    it("an outdated hash is rehashed after a successful login — passwordChangedAt untouched, the session stays valid", async () => {
      const weaker = await argon2.hash(PASSWORD, { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
      const user = await account({ passwordHash: weaker });
      const before = await User.findById(user._id).select("+passwordHash passwordChangedAt").lean();
      const res = await login();
      expect(res.status).toBe(200);

      const after = await User.findById(user._id).select("+passwordHash passwordChangedAt").lean();
      expect(after?.passwordHash).not.toBe(weaker);
      expect(after?.passwordHash.startsWith(`$argon2id$v=19$m=${PASSWORD_HASH_PARAMS.memoryCost},t=${PASSWORD_HASH_PARAMS.timeCost},p=${PASSWORD_HASH_PARAMS.parallelism}$`)).toBe(true);
      expect(after?.passwordChangedAt).toEqual(before?.passwordChangedAt);
      expect(await (await realHasher()).verify(after?.passwordHash as string, PASSWORD)).toBe(true);
      expect((await h.get(ME, { Cookie: cookieHeader(tokenOf(res) as string) })).status).toBe(200);
    });

    it("a current hash and a wrong password are never rehashed", async () => {
      const user = await account();
      await login(EMAIL, "Wrong-Password-1");
      await login();
      expect((await User.findById(user._id).select("+passwordHash").lean())?.passwordHash).toBe(hash);
      expect(h.hashCalls.count).toBe(0);
    });

    it("only lastLoginAt changes on the user document (nothing else is touched by a login)", async () => {
      const user = await account();
      const before = await mongoose.connection.collection("users").findOne({ _id: user._id });
      await login();
      const after = await mongoose.connection.collection("users").findOne({ _id: user._id });
      const { lastLoginAt: a, updatedAt: ua, ...restAfter } = after as Record<string, unknown>;
      const { lastLoginAt: b, updatedAt: ub, ...restBefore } = before as Record<string, unknown>;
      expect(restAfter).toEqual(restBefore);
      expect(a).toEqual(CLOCK_START);
      void b; void ua; void ub;
    });
  });

  describe("transport rules (AC-CSRF-*) on login", () => {
    it("a foreign Origin → 403 ORIGIN_NOT_ALLOWED, with and without a cookie; no session, no cookie (login CSRF)", async () => {
      await account();
      for (const cookie of [undefined, cookieHeader("A".repeat(43))]) {
        const req = request(h.app).post(LOGIN).set("Origin", "http://evil.example").send({ email: EMAIL, password: PASSWORD });
        const res = await (cookie ? req.set("Cookie", cookie) : req);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
      expect(await rawSessions()).toHaveLength(0);
    });

    it("text/plain and form posts → 415; malformed JSON → 400 INVALID_JSON; no CORS header for a foreign origin", async () => {
      expect((await request(h.app).post(LOGIN).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("x")).status).toBe(415);
      expect((await request(h.app).post(LOGIN).set("Origin", ORIGIN).set("Content-Type", "application/x-www-form-urlencoded").send("email=a")).status).toBe(415);
      expect((await request(h.app).post(LOGIN).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");
      const foreign = await request(h.app).options(LOGIN).set("Origin", "http://evil.example").set("Access-Control-Request-Method", "POST");
      expect(foreign.headers["access-control-allow-origin"]).toBeUndefined();
      const allowed = await request(h.app).options(LOGIN).set("Origin", ORIGIN).set("Access-Control-Request-Method", "POST").set("Access-Control-Request-Headers", "content-type");
      expect(allowed.headers["access-control-allow-origin"]).toBe(ORIGIN);
      expect(allowed.headers["access-control-allow-credentials"]).toBe("true");
    });

    it("GET on the login path does not exist", async () => {
      expect((await h.get(LOGIN)).status).toBe(404);
    });
  });

  describe("secrets never leave", () => {
    it("no password, email, cookie, token or hash in any log line across success and failure", async () => {
      await account();
      const logs = captureLogs();
      await login(EMAIL, "Wrong-Password-Secret-1");
      await login("nobody@example.com", "Another-Secret-2");
      const ok = await login();
      const token = tokenOf(ok) as string;
      const everything = logs.all();
      for (const secret of ["Wrong-Password-Secret-1", "Another-Secret-2", PASSWORD, EMAIL, "nobody@example.com", token, hash, env.SESSION_COOKIE_NAME]) {
        expect(everything, secret).not.toContain(secret);
      }
      expect(logs.lines().filter((l) => l.startsWith("auth.login.failed"))).toHaveLength(2);
      expect(logs.lines().some((l) => /^auth\.login\.success userId=[0-9a-f]{24}$/.test(l))).toBe(true);
    });
  });

  describe("F-5 / AC-LOG-05 / AC-RL-01…03: failure-based limits", () => {
    it("AC-LOG-05: the 6th failed login for one (email, IP) → 429 with retryAfterSeconds and Retry-After; the account is not locked", async () => {
      await account();
      for (let i = 0; i < 5; i++) expect((await login(EMAIL, `Wrong-${i}-Password`)).status).toBe(401);
      const blocked = await login(EMAIL, "Wrong-6-Password");
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe("RATE_LIMITED");
      expect(blocked.body.error.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(Number(blocked.headers["retry-after"])).toBe(blocked.body.error.details.retryAfterSeconds);
      expect(blocked.headers["set-cookie"]).toBeUndefined();
      expect(blocked.headers["cache-control"]).toBe("no-store");

      // not locked: the same account from another IP (a fresh limiter state) logs in
      expect((await login(EMAIL, PASSWORD, {}, await sibling())).status).toBe(200);
    });

    it("AC-RL-03: the same email from another IP and another email from the same IP are not throttled", async () => {
      await account();
      await account({ email: "second@example.com" });
      for (let i = 0; i < 5; i++) await login(EMAIL, `Wrong-${i}-Password`);
      expect((await login(EMAIL, "x-Wrong-7")).status).toBe(429);
      expect((await login("second@example.com", "Wrong-Password-1")).status).toBe(401);
      expect((await login(EMAIL, "Wrong-Password-1", {}, await sibling())).status).toBe(401);
    });

    it("AC-RL-03: unparsable bodies are never counted — they are rejected before the limiter runs", async () => {
      await account();
      for (let i = 0; i < 10; i++) await request(h.app).post(LOGIN).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad");
      for (let i = 0; i < 10; i++) await h.post(LOGIN, { email: EMAIL }); // 400 validation: not a failure
      for (let i = 0; i < 5; i++) expect((await login(EMAIL, `Wrong-${i}-Password`)).status).toBe(401);
      expect((await login(EMAIL, "Wrong-6-Password")).status).toBe(429);
    });

    it("AC-RL-01: 25 successful logins from one IP within 15 minutes are never throttled", async () => {
      await account();
      for (let i = 0; i < 25; i++) expect((await login()).status, `login ${i + 1}`).toBe(200);
      expect(await Session.countDocuments()).toBe(25);
    });

    it("AC-RL-01: the 21st FAILED attempt from one IP within 15 minutes is throttled (20 are allowed)", async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 21; i++) statuses.push((await login(`ghost${i}@example.com`, "Wrong-Password-1")).status);
      expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
      expect(statuses[20]).toBe(429);
    });

    it("AC-RL-02 (NAT): 30 different accounts each logging in successfully from one IP are never throttled", async () => {
      for (let i = 0; i < 30; i++) await account({ email: `user${i}@example.com` });
      for (let i = 0; i < 30; i++) expect((await login(`user${i}@example.com`)).status, `account ${i}`).toBe(200);
    });

    it("successes do not consume the failure budget: 19 failures, 10 successes, then a 20th failure is still allowed", async () => {
      await account();
      for (let i = 0; i < 19; i++) await login(`ghost${i}@example.com`, "Wrong-Password-1");
      for (let i = 0; i < 10; i++) expect((await login()).status).toBe(200);
      expect((await login("ghost-last@example.com", "Wrong-Password-1")).status).toBe(401);
      expect((await login("ghost-over@example.com", "Wrong-Password-1")).status).toBe(429);
    });

    it("the 403 status gates are not failures: 25 correct logins into a suspended account never fill the IP budget", async () => {
      await account({ status: "suspended" });
      for (let i = 0; i < 25; i++) expect((await login()).status).toBe(403);
      expect((await login("ghost@example.com", "Wrong-Password-1")).status).toBe(401);
    });

    it("a burst of parallel guesses is counted before any answer exists: of 30 simultaneous, exactly 20 get through", async () => {
      const responses = await Promise.all(Array.from({ length: 30 }, (_v, i) => login(`burst${i}@example.com`, "Wrong-Password-1")));
      expect(responses.filter((r) => r.status === 401)).toHaveLength(20);
      expect(responses.filter((r) => r.status === 429)).toHaveLength(10);
    });

    it("the limits do not change the answers: a throttled request reveals nothing about the email", async () => {
      await account();
      for (let i = 0; i < 5; i++) await login(EMAIL, `Wrong-${i}-Password`);
      for (let i = 0; i < 5; i++) await login("ghost@example.com", `Wrong-${i}-Password`);
      const known = await login(EMAIL, "Wrong-9-Password");
      const unknown = await login("ghost@example.com", "Wrong-9-Password");
      expect(known.status).toBe(429);
      expect(unknown.status).toBe(429);
      expect(Object.keys(known.body.error).sort()).toEqual(Object.keys(unknown.body.error).sort());
      expect(known.body.error.code).toBe(unknown.body.error.code);
    });

    it("registration and verification limits are unchanged (5/h register, 20/h verify)", async () => {
      for (let i = 0; i < 5; i++) expect((await h.post("/api/v1/auth/teacher/register", {})).status).toBe(400);
      expect((await h.post("/api/v1/auth/teacher/register", { email: "a@b.co" })).status).toBe(429);
      const other = await createHarness();
      for (let i = 0; i < 20; i++) expect((await other.post("/api/v1/auth/verify-email", { token: `t${i}` })).status).toBe(400);
      expect((await other.post("/api/v1/auth/verify-email", { token: "x" })).status).toBe(429);
    });
  });

  it("no database write by a failed or throttled login: only successes create sessions", async () => {
    await account();
    const before = await snapshot();
    await login(EMAIL, "Wrong-Password-1");
    await login("ghost@example.com", "Wrong-Password-1");
    await h.post(LOGIN, { email: EMAIL });
    expect(await snapshot()).toBe(before);
    expect((await rawUsers()).length).toBe(1);
  });
});

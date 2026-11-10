import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { Session, User } from "../src/modules/auth/models/index.js";
import { generateSessionToken, hashSessionToken } from "../src/modules/auth/session-token.js";
import type { SessionCookieRead } from "../src/utils/cookies.js";
import { CLOCK_START, DAY, HOUR, createSessionFor, createUser, fakeClock, serviceWithClock } from "./helpers/auth-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reachable = await isTestDatabaseReachable();

const valid = (value: string): SessionCookieRead => ({ state: "valid", value });
const ABSENT: SessionCookieRead = { state: "absent" };
const INVALID: SessionCookieRead = { state: "invalid" };

describe("session tokens (S-1, S-2)", () => {
  it("are 43 base64url characters from a CSPRNG and never repeat", () => {
    const tokens = new Set(Array.from({ length: 500 }, generateSessionToken));
    expect(tokens.size).toBe(500);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("decode to 32 bytes", () => {
    expect(Buffer.from(generateSessionToken(), "base64url")).toHaveLength(32);
  });

  it("the hash is SHA-256 hex and differs from the token", () => {
    const token = generateSessionToken();
    expect(hashSessionToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).not.toBe(token);
    expect(hashSessionToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); // known SHA-256 vector
  });

  it("the token generator uses no other source of randomness (no Math.random, Date, counters)", () => {
    // Comments are removed first: they describe what the code must not do.
    const source = readFileSync(join(BACK, "src", "modules", "auth", "session-token.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    expect(source).not.toMatch(/Math\.random|Date\.|Date\(|uuid|counter/);
    expect(source).toMatch(/randomBytes\(SESSION_TOKEN_BYTES\)/);
  });
});

describe("the session service takes its time from an injected clock (§2.6.1 testability)", () => {
  it("never reads the system time itself", () => {
    const source = readFileSync(join(BACK, "src", "modules", "auth", "session.service.ts"), "utf8");
    expect(source).not.toMatch(/Date\.now\(|new Date\(\)/);
  });
});

describe.skipIf(!reachable)("session service on alnajah_test", () => {
  const clock = fakeClock();
  let service = serviceWithClock(clock);

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), Session.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    clock.set(CLOCK_START);
    service = serviceWithClock(clock);
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  async function login(overrides: Parameters<typeof createUser>[0] = {}, svc = service) {
    const user = await createUser(overrides);
    const session = await createSessionFor(svc, user._id);
    return { user, session };
  }
  const authenticate = (token: string, extra: { frontendInitiated?: boolean; ip?: string; userAgent?: string } = {}) =>
    service.authenticate({ cookie: valid(token), frontendInitiated: false, ...extra });

  describe("createSession", () => {
    it("stores only the hash; the raw token appears nowhere in the database (S-2)", async () => {
      const { session } = await login();
      expect(session.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(session.stored.tokenHash).toBe(hashSessionToken(session.token));

      const raw = JSON.stringify(await mongoose.connection.collection("sessions").find({}).toArray());
      expect(raw).not.toContain(session.token);
    });

    it("sets idle 7 d and absolute 30 d from the injected clock; Max-Age = idle lifetime", async () => {
      const { session } = await login();
      expect(session.stored.createdAt).toEqual(CLOCK_START);
      expect(session.stored.lastUsedAt).toEqual(CLOCK_START);
      expect(session.stored.expiresAt).toEqual(new Date(CLOCK_START.getTime() + 7 * DAY));
      expect(session.stored.absoluteExpiresAt).toEqual(new Date(CLOCK_START.getTime() + 30 * DAY));
      expect(session.stored.revokedAt).toBeNull();
      expect(session.maxAgeSeconds).toBe(604_800);
    });

    it("an idle lifetime longer than the absolute one is capped by it", async () => {
      const capped = serviceWithClock(clock, { idleTtlDays: 10, absoluteTtlDays: 3 });
      const user = await createUser();
      const created = await capped.createSession(user._id);
      expect(created.expiresAt).toEqual(created.absoluteExpiresAt);
      expect(created.maxAgeSeconds).toBe(3 * 86_400);
    });

    it("creates a different token for every login and keeps client info bounded", async () => {
      const user = await createUser();
      const a = await service.createSession(user._id, { userAgent: "x".repeat(1000), ip: "1".repeat(200) });
      const b = await service.createSession(user._id);
      expect(a.token).not.toBe(b.token);
      const stored = await Session.findById(a.sessionId).lean();
      expect(stored?.userAgent).toHaveLength(256);
      expect(stored?.ip).toHaveLength(64);
      expect((await Session.findById(b.sessionId).lean())?.userAgent).toBeNull();
    });

    it("concurrent sessions are not capped (S-7)", async () => {
      const user = await createUser();
      for (let i = 0; i < 5; i++) await service.createSession(user._id);
      expect(await Session.countDocuments({ userId: user._id })).toBe(5);
    });
  });

  describe("§2.6.1 step 1 — the cookie (AC-SES-12, AC-ME-02, AC-ME-03)", () => {
    it("absent → 401 UNAUTHENTICATED, nothing to clear", async () => {
      const result = await service.authenticate({ cookie: ABSENT, frontendInitiated: true });
      expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED", clearCookie: false });
    });

    it("malformed (duplicate, too long, bad characters, empty) → 401 UNAUTHENTICATED and the cookie is cleared", async () => {
      const result = await service.authenticate({ cookie: INVALID, frontendInitiated: true });
      expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED", clearCookie: true });
    });
  });

  describe("§2.6.1 step 2 — unknown token", () => {
    it("a well-formed token with no session → 401 UNAUTHENTICATED, cookie cleared", async () => {
      const result = await authenticate(generateSessionToken());
      expect(result).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED", clearCookie: true });
    });

    it("the stored hash, presented as if it were the token, finds nothing (a database leak cannot be replayed)", async () => {
      const { session } = await login();
      const result = await authenticate(session.stored.tokenHash);
      expect(result).toMatchObject({ ok: false, code: "UNAUTHENTICATED" });
    });
  });

  describe("§2.6.1 step 3 — expiry is decided by the server, even when the document exists", () => {
    it("AC-SES-01 idle expiry: expiresAt = now − 1 s → 401 SESSION_EXPIRED, cookie cleared, document still there", async () => {
      const { session } = await login();
      clock.set(new Date(session.stored.expiresAt.getTime() + 1000));
      expect(await authenticate(session.token)).toMatchObject({ ok: false, status: 401, code: "SESSION_EXPIRED", clearCookie: true });
      expect(await Session.countDocuments({ _id: session.sessionId })).toBe(1);
    });

    it("AC-SES-02 absolute expiry: expiresAt in the future but absoluteExpiresAt in the past → SESSION_EXPIRED", async () => {
      const { session } = await login();
      await Session.updateOne({ _id: session.sessionId }, { $set: { expiresAt: new Date(CLOCK_START.getTime() + 60 * DAY) } });
      clock.set(new Date(CLOCK_START.getTime() + 31 * DAY));
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED", clearCookie: true });
    });

    it("AC-SES-03 boundaries: accepted 1 ms before, rejected at exactly the instant (idle and absolute)", async () => {
      const { session } = await login();
      const idle = session.stored.expiresAt.getTime();
      clock.set(new Date(idle - 1));
      expect(await authenticate(session.token)).toMatchObject({ ok: true });
      clock.set(new Date(idle));
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });

      const second = await createSessionFor(service, (await createUser())._id);
      const absolute = second.stored.absoluteExpiresAt.getTime();
      await Session.updateOne({ _id: second.sessionId }, { $set: { expiresAt: new Date(absolute + DAY) } });
      clock.set(new Date(absolute - 1));
      expect(await authenticate(second.token)).toMatchObject({ ok: true });
      clock.set(new Date(absolute));
      expect(await authenticate(second.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
    });

    it("AC-SES-05 revoked → SESSION_EXPIRED", async () => {
      const { session } = await login();
      await Session.updateOne({ _id: session.sessionId }, { $set: { revokedAt: CLOCK_START } });
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED", clearCookie: true });
    });

    it("AC-SES-06 the cookie lifetime is not trusted: only the stored session counts", async () => {
      const { session } = await login();
      // The browser may keep sending the cookie long after its Max-Age; a fresh clock position decides, not the cookie.
      clock.advance(8 * DAY);
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
    });

    it("a purged session (TTL cleanup already ran) gives UNAUTHENTICATED instead — the only observable difference", async () => {
      const { session } = await login();
      await Session.deleteOne({ _id: session.sessionId });
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "UNAUTHENTICATED", clearCookie: true });
    });
  });

  describe("§2.6.1 step 4 — the user is revalidated on every request (S-6)", () => {
    it("returns the user without any secret (AC-ME-01 shape at service level)", async () => {
      const { user, session } = await login({ status: "approved" });
      const result = await authenticate(session.token);
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.user._id.toString()).toBe(user.id);
      expect(Object.keys(result.user).sort()).toEqual(["_id", "createdAt", "email", "emailVerifiedAt", "fullName", "lastLoginAt", "phone", "role", "status"]);
      expect(JSON.stringify(result)).not.toMatch(/passwordHash|tokenHash|emailVerification|schemaVersion/);
    });

    it("a pending_approval teacher is authenticated", async () => {
      const { session } = await login({ status: "pending_approval" });
      expect(await authenticate(session.token)).toMatchObject({ ok: true, user: { status: "pending_approval" } });
    });

    it.each([
      ["rejected", "ACCOUNT_REJECTED", "Could not verify credentials."],
      ["suspended", "ACCOUNT_SUSPENDED", null],
    ] as const)("AC-ME-06 status %s mid-session → 403 %s with the reason, session revoked, cookie cleared", async (status, code, reason) => {
      const { user, session } = await login({ status: "approved" });
      expect(await authenticate(session.token)).toMatchObject({ ok: true });

      await User.updateOne({ _id: user._id }, { $set: { status, statusReason: reason } });
      const result = await authenticate(session.token);
      expect(result).toMatchObject({ ok: false, status: 403, code, clearCookie: true, details: { reason } });
      expect((await Session.findById(session.sessionId).lean())?.revokedAt).not.toBeNull();
      // and it stays dead: the next request is a plain expired session
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
    });

    it("a pending_verification user with a session (should never exist) → SESSION_EXPIRED and the session is revoked", async () => {
      const { session } = await login({ status: "pending_verification", emailVerifiedAt: null });
      expect(await authenticate(session.token)).toMatchObject({ ok: false, status: 401, code: "SESSION_EXPIRED", clearCookie: true });
      expect((await Session.findById(session.sessionId).lean())?.revokedAt).not.toBeNull();
    });

    it("AC-ME-07 the user was deleted → 401 UNAUTHENTICATED and the orphan session is deleted", async () => {
      const { user, session } = await login();
      await User.deleteOne({ _id: user._id });
      expect(await authenticate(session.token)).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED", clearCookie: true });
      expect(await Session.countDocuments({ _id: session.sessionId })).toBe(0);
    });

    it("AC-SES-11 passwordChangedAt later than the session start → SESSION_EXPIRED and revoked", async () => {
      const { user, session } = await login();
      await User.updateOne({ _id: user._id }, { $set: { passwordChangedAt: new Date(CLOCK_START.getTime() + 1) } });
      expect(await authenticate(session.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
      expect((await Session.findById(session.sessionId).lean())?.revokedAt).not.toBeNull();
    });

    it("passwordChangedAt equal to the session start does not end the session", async () => {
      const { user, session } = await login();
      await User.updateOne({ _id: user._id }, { $set: { passwordChangedAt: CLOCK_START } });
      expect(await authenticate(session.token)).toMatchObject({ ok: true });
    });

    it("AC-SES-10 check order: an EXPIRED session of a suspended user is SESSION_EXPIRED (step 3 before 4); a VALID one is 403", async () => {
      const { user, session } = await login();
      await User.updateOne({ _id: user._id }, { $set: { status: "suspended" } });
      clock.advance(8 * DAY);
      expect(await authenticate(session.token)).toMatchObject({ ok: false, status: 401, code: "SESSION_EXPIRED" });

      clock.set(CLOCK_START);
      const fresh = await createSessionFor(service, user._id);
      expect(await authenticate(fresh.token)).toMatchObject({ ok: false, status: 403, code: "ACCOUNT_SUSPENDED" });
    });

    it("AC-DB-05 a legacy user document (no schemaVersion) is invisible, never modified; its session ends as UNAUTHENTICATED", async () => {
      const legacyId = new mongoose.Types.ObjectId();
      const legacy = { _id: legacyId, email: "legacy@example.com", role: "teacher", status: "approved", fullName: "Legacy User", passwordHash: "x" };
      await mongoose.connection.collection("users").insertOne(legacy);
      const before = await mongoose.connection.collection("users").findOne({ _id: legacyId });

      const created = await service.createSession(legacyId);
      expect(await authenticate(created.token)).toMatchObject({ ok: false, status: 401, code: "UNAUTHENTICATED" });
      expect(await mongoose.connection.collection("users").findOne({ _id: legacyId })).toEqual(before);
    });
  });

  describe("§2.6.1 step 5 — renewal (AC-SES-07, 08, 09)", () => {
    it("AC-SES-07 a Frontend-originated request an hour after the last use renews idle expiry and re-sends the cookie", async () => {
      const { session } = await login();
      clock.advance(HOUR);
      const result = await authenticate(session.token, { frontendInitiated: true, ip: "10.0.0.5", userAgent: "Chrome" });
      expect(result).toMatchObject({ ok: true, renewedMaxAgeSeconds: 7 * 86_400 });

      const stored = await Session.findById(session.sessionId).lean();
      expect(stored?.lastUsedAt).toEqual(new Date(CLOCK_START.getTime() + HOUR));
      expect(stored?.expiresAt).toEqual(new Date(CLOCK_START.getTime() + HOUR + 7 * DAY));
      expect(stored?.ip).toBe("10.0.0.5");
      expect(stored?.userAgent).toBe("Chrome");
      expect(stored?.absoluteExpiresAt).toEqual(new Date(CLOCK_START.getTime() + 30 * DAY));
    });

    it("AC-SES-07 absolute cap: 20 minutes before absoluteExpiresAt, expiresAt equals it and Max-Age ≤ 1200", async () => {
      const { session } = await login();
      const absolute = session.stored.absoluteExpiresAt.getTime();
      await Session.updateOne({ _id: session.sessionId }, { $set: { lastUsedAt: new Date(absolute - 2 * HOUR), expiresAt: new Date(absolute - 10 * 60 * 1000 + 5 * DAY) } });
      clock.set(new Date(absolute - 20 * 60 * 1000));
      const result = await authenticate(session.token, { frontendInitiated: true });
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.renewedMaxAgeSeconds).toBeLessThanOrEqual(1200);
      expect(result.renewedMaxAgeSeconds).toBeGreaterThan(1190);
      expect((await Session.findById(session.sessionId).lean())?.expiresAt).toEqual(new Date(absolute));
    });

    it("AC-SES-08 throttle: a second request within the hour writes nothing and sends no cookie", async () => {
      const { session } = await login();
      clock.advance(HOUR);
      await authenticate(session.token, { frontendInitiated: true });
      const afterFirst = await mongoose.connection.collection("sessions").findOne({ _id: new mongoose.Types.ObjectId(session.sessionId) });

      clock.advance(HOUR - 1);
      const result = await authenticate(session.token, { frontendInitiated: true });
      expect(result).toMatchObject({ ok: true, renewedMaxAgeSeconds: null });
      expect(await mongoose.connection.collection("sessions").findOne({ _id: new mongoose.Types.ObjectId(session.sessionId) })).toEqual(afterFirst);
    });

    it("renews again once the hour has passed", async () => {
      const { session } = await login();
      clock.advance(HOUR);
      await authenticate(session.token, { frontendInitiated: true });
      clock.advance(HOUR);
      expect(await authenticate(session.token, { frontendInitiated: true })).toMatchObject({ ok: true, renewedMaxAgeSeconds: 7 * 86_400 });
    });

    it("AC-SES-09 a request that is not Frontend-initiated never renews: lastUsedAt and expiresAt stay put", async () => {
      const { session } = await login();
      clock.advance(3 * HOUR);
      const before = await mongoose.connection.collection("sessions").findOne({ _id: new mongoose.Types.ObjectId(session.sessionId) });
      expect(await authenticate(session.token, { frontendInitiated: false })).toMatchObject({ ok: true, renewedMaxAgeSeconds: null });
      expect(await mongoose.connection.collection("sessions").findOne({ _id: new mongoose.Types.ObjectId(session.sessionId) })).toEqual(before);
    });

    it("a failed check (expired) never renews", async () => {
      const { session } = await login();
      clock.advance(8 * DAY);
      await authenticate(session.token, { frontendInitiated: true });
      expect((await Session.findById(session.sessionId).lean())?.lastUsedAt).toEqual(CLOCK_START);
    });

    it("the idle window really slides: used every 6 days for 24 days, the session lives; then it ends 7 days after the last renewal", async () => {
      const { session } = await login();
      for (let day = 6; day <= 24; day += 6) {
        clock.set(new Date(CLOCK_START.getTime() + day * DAY));
        expect(await authenticate(session.token, { frontendInitiated: true }), `day ${day}`).toMatchObject({ ok: true });
      }
      clock.set(new Date(CLOCK_START.getTime() + 24 * DAY + 7 * DAY));
      expect(await authenticate(session.token, { frontendInitiated: true })).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
    });
  });

  describe("revocation (§2.6, AC-SES-13)", () => {
    it("revokeByToken marks only that session, and is idempotent", async () => {
      const user = await createUser();
      const a = await createSessionFor(service, user._id);
      const b = await createSessionFor(service, user._id);
      await service.revokeByToken(a.token);
      clock.advance(1000);
      await service.revokeByToken(a.token); // again
      const stored = await Session.find({ userId: user._id }).lean();
      expect(stored.filter((s) => s.revokedAt)).toHaveLength(1);
      expect(await authenticate(a.token)).toMatchObject({ ok: false, code: "SESSION_EXPIRED" });
      expect(await authenticate(b.token)).toMatchObject({ ok: true });
      expect((await Session.findById(a.sessionId).lean())?.revokedAt).toEqual(CLOCK_START); // the first revocation time is kept
    });

    it("AC-SES-13 logout tolerance: unknown, expired and revoked sessions all resolve without error", async () => {
      const { session } = await login();
      await expect(service.revokeByToken(generateSessionToken())).resolves.toBeUndefined();
      clock.advance(40 * DAY);
      await expect(service.revokeByToken(session.token)).resolves.toBeUndefined();
      await expect(service.revokeByToken(session.token)).resolves.toBeUndefined();
    });

    it("revokeAllForUser revokes every live session of that user and none of another's", async () => {
      const a = await createUser();
      const b = await createUser();
      const sa1 = await createSessionFor(service, a._id);
      const sa2 = await createSessionFor(service, a._id);
      const sb = await createSessionFor(service, b._id);
      expect(await service.revokeAllForUser(a._id)).toBe(2);
      expect(await service.revokeAllForUser(a._id)).toBe(0);
      expect(await authenticate(sa1.token)).toMatchObject({ ok: false });
      expect(await authenticate(sa2.token)).toMatchObject({ ok: false });
      expect(await authenticate(sb.token)).toMatchObject({ ok: true });
    });

    it("login rotation support: creating a new session does not revive or depend on a revoked one", async () => {
      const user = await createUser();
      const first = await createSessionFor(service, user._id);
      await service.revokeByToken(first.token);
      const second = await createSessionFor(service, user._id);
      expect(await authenticate(first.token)).toMatchObject({ ok: false });
      expect(await authenticate(second.token)).toMatchObject({ ok: true });
    });
  });

  it("AC-CSRF-10 (service): authenticate without renewal conditions writes nothing to users, teacherProfiles or sessions", async () => {
    const { session } = await login();
    const snapshot = async () => JSON.stringify(await Promise.all(["users", "teacherProfiles", "sessions"].map((c) => mongoose.connection.collection(c).find({}).sort({ _id: 1 }).toArray())));
    const before = await snapshot();
    await authenticate(session.token, { frontendInitiated: false });
    await authenticate(session.token, { frontendInitiated: false });
    expect(await snapshot()).toBe(before);
  });
});

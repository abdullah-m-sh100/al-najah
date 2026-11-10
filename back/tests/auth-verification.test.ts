import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import type { MailService, VerificationEmail } from "../src/modules/mail/index.js";
import { Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { createVerificationService, RESEND_COOLDOWN_MS, RESEND_MAX_PER_WINDOW, RESEND_WINDOW_MS } from "../src/modules/auth/verification.service.js";
import { CLOCK_START, createUser } from "./helpers/auth-fixtures.js";
import {
  ORIGIN,
  REGISTER,
  RESEND,
  VERIFY,
  captureLogs,
  createHarness,
  rawSessions,
  rawUsers,
  snapshot,
  tokenFromEmail,
  validBody,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const TTL_MS = env.EMAIL_VERIFICATION_TTL_HOURS * 3_600_000;
const MINUTE = 60_000;

describe.skipIf(!reachable)("email verification and resend (T-8, §4.2, §4.3, AC-VER-*)", () => {
  let h: Harness;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init()]);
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

  /** Registers the sample teacher and returns the emailed token. */
  async function register(overrides: Record<string, unknown> = {}, harness: Harness = h) {
    const res = await harness.post(REGISTER, validBody(overrides));
    expect(res.status).toBe(201);
    return { token: tokenFromEmail(harness.mail), id: res.body.data.user.id as string };
  }
  const storedUser = async (email = "ahmed@example.com") =>
    User.findOne({ email }).select("+emailVerification.tokenHash +passwordHash").lean();

  describe("POST /auth/verify-email", () => {
    it("AC-VER-01: 200 with the contract body; the account moves to pending_approval; no cookie, no session", async () => {
      const { token } = await register();
      h.clock.advance(5 * MINUTE);

      const res = await h.post(VERIFY, { token });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, data: { email: "ahmed@example.com", role: "teacher", status: "pending_approval" }, message: "Email verified successfully" });
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(await rawSessions()).toHaveLength(0);

      const user = await storedUser();
      expect(user).toMatchObject({ status: "pending_approval", emailVerifiedAt: new Date(CLOCK_START.getTime() + 5 * MINUTE), statusChangedAt: new Date(CLOCK_START.getTime() + 5 * MINUTE) });
      expect(user?.emailVerification.tokenHash).toBeNull();
      expect(user?.emailVerification.expiresAt).toBeNull();
      expect(user?.statusChangedBy).toBeNull();
      expect(user?.role).toBe("teacher");
    });

    it("never returns a token hash, the token or any user detail beyond email, role and status", async () => {
      const { token } = await register();
      const res = await h.post(VERIFY, { token });
      expect(Object.keys(res.body.data).sort()).toEqual(["email", "role", "status"]);
      const text = JSON.stringify(res.body) + JSON.stringify(res.headers);
      expect(text).not.toContain(sha256(token));
      expect(text).not.toContain(token);
      expect(text).not.toMatch(/passwordHash|emailVerification|_id|schemaVersion/);
    });

    it("AC-VER-02 single use: the same token again → 400 VERIFICATION_TOKEN_INVALID and nothing changes", async () => {
      const { token } = await register();
      await h.post(VERIFY, { token });
      const after = await snapshot();

      const again = await h.post(VERIFY, { token });
      expect(again.status).toBe(400);
      expect(again.body).toEqual({ success: false, error: { code: "VERIFICATION_TOKEN_INVALID", message: "The verification link is invalid or has already been used" } });
      expect(await snapshot()).toBe(after);
    });

    it("AC-VER-03 expired: 400 VERIFICATION_TOKEN_EXPIRED, the status is unchanged and the token is not consumed", async () => {
      const { token } = await register();
      h.clock.advance(TTL_MS + 1);
      const before = await snapshot();

      const res = await h.post(VERIFY, { token });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
      expect(await snapshot()).toBe(before);
      expect((await storedUser())?.status).toBe("pending_verification");
    });

    it("the lifetime boundary: valid 1 ms before expiresAt, expired at exactly expiresAt", async () => {
      const { token } = await register();
      h.clock.set(new Date(CLOCK_START.getTime() + TTL_MS));
      expect((await h.post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");

      const second = await createHarness();
      const again = await register({ email: "boundary@example.com" }, second);
      second.clock.set(new Date(CLOCK_START.getTime() + TTL_MS - 1));
      expect((await second.post(VERIFY, { token: again.token })).status).toBe(200);
    });

    it("an expired token is replaced by a resend, and the new one works (the recovery path)", async () => {
      const { token } = await register();
      h.clock.advance(TTL_MS + 1);
      expect((await h.post(VERIFY, { token })).status).toBe(400);
      await h.post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      expect((await h.post(VERIFY, { token: tokenFromEmail(h.mail) })).status).toBe(200);
    });

    it.each([
      ["a random 43-character string", "x".repeat(43)],
      ["a random base64url token", "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE"],
      ["a malformed string", "not a token!!"],
      ["the stored hash presented as a token", "HASH"],
      ["a very long string", "a".repeat(10_000)],
      ["unicode", "تحقق-من-بريدي"],
    ])("AC-VER-04 %s → 400 VERIFICATION_TOKEN_INVALID", async (_label, value) => {
      const { token } = await register();
      const submitted = value === "HASH" ? sha256(token) : value;
      const res = await h.post(VERIFY, { token: submitted });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await storedUser())?.status).toBe("pending_verification");
    });

    it("AC-VER-04 a token from a superseded resend → INVALID; the newest works", async () => {
      const { token: first } = await register();
      h.clock.advance(61_000);
      await h.post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const second = tokenFromEmail(h.mail);
      expect(second).not.toBe(first);

      expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: second })).status).toBe(200);
    });

    it.each([
      ["no body fields", {}, "required"],
      ["a null token", { token: null }, "invalid_type"],
      ["a numeric token", { token: 12345 }, "invalid_type"],
      ["an array token", { token: ["a"] }, "invalid_type"],
      ["an empty token", { token: "" }, "too_short"],
    ])("AC-VER-04 %s → 400 VALIDATION_ERROR", async (_label, body, code) => {
      const res = await h.post(VERIFY, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toEqual([{ path: "token", code, message: expect.any(String) }]);
    });

    it("an unknown extra field is rejected", async () => {
      const { token } = await register();
      const res = await h.post(VERIFY, { token, status: "approved" });
      expect(res.status).toBe(400);
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path: "status", code: "unrecognized_key" }));
      expect((await storedUser())?.status).toBe("pending_verification");
    });

    it("never consumes a token through GET: the verification path has no GET, and a query string does nothing", async () => {
      const { token } = await register();
      const before = await snapshot();
      for (const url of [`${VERIFY}?token=${token}`, VERIFY]) {
        const res = await request(h.app).get(url).set("Origin", ORIGIN);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("NOT_FOUND");
      }
      // not even by overriding the method
      expect((await request(h.app).get(`${VERIFY}?token=${token}`).set("X-HTTP-Method-Override", "POST")).status).toBe(404);
      expect(await snapshot()).toBe(before);
    });

    it("a token in the query string of the POST is ignored (only the body counts)", async () => {
      const { token } = await register();
      const res = await h.post(`${VERIFY}?token=${token}`, {});
      expect(res.status).toBe(400);
      expect((await storedUser())?.status).toBe("pending_verification");
    });

    it("AC-VER-concurrency: 10 simultaneous attempts with one token → exactly one 200, nine INVALID, one final state", async () => {
      const { token } = await register();
      const responses = await Promise.all(Array.from({ length: 10 }, () => request(h.app).post(VERIFY).set("Origin", ORIGIN).send({ token })));
      const statuses = responses.map((r) => r.status).sort();

      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(statuses.filter((s) => s === 400)).toHaveLength(9);
      expect(responses.filter((r) => r.status === 400).every((r) => r.body.error.code === "VERIFICATION_TOKEN_INVALID")).toBe(true);
      expect((await storedUser())?.status).toBe("pending_approval");
    });

    it("concurrent attempts with an expired token all get EXPIRED and change nothing", async () => {
      const { token } = await register();
      h.clock.advance(TTL_MS + 5);
      const before = await snapshot();
      const responses = await Promise.all(Array.from({ length: 5 }, () => request(h.app).post(VERIFY).set("Origin", ORIGIN).send({ token })));
      expect(responses.every((r) => r.status === 400 && r.body.error.code === "VERIFICATION_TOKEN_EXPIRED")).toBe(true);
      expect(await snapshot()).toBe(before);
    });

    it("AC-VER-05: only the SHA-256 of the token ever existed in the database, before and after verification", async () => {
      const { token } = await register();
      expect(JSON.stringify(await rawUsers())).not.toContain(token);
      await h.post(VERIFY, { token });
      expect(JSON.stringify(await rawUsers())).not.toContain(token);
      expect(JSON.stringify(await rawUsers())).not.toContain(sha256(token)); // cleared after use
    });

    it("verification touches only its own account", async () => {
      const a = await register({ email: "a@example.com" });
      const bHarness = await createHarness();
      const b = await register({ email: "b@example.com" }, bHarness);
      await h.post(VERIFY, { token: a.token });
      expect((await storedUser("b@example.com"))?.status).toBe("pending_verification");
      expect((await bHarness.post(VERIFY, { token: b.token })).status).toBe(200);
    });

    it("a legacy document (no schemaVersion) holding a matching token hash is never touched → INVALID", async () => {
      const token = "legacy-token-value-legacy-token-value-123";
      const id = new Types.ObjectId();
      await mongoose.connection.collection("users").insertOne({
        _id: id,
        email: "legacy@example.com",
        role: "teacher",
        status: "pending_verification",
        emailVerification: { tokenHash: sha256(token), expiresAt: new Date(CLOCK_START.getTime() + TTL_MS) },
      });
      const before = await snapshot();
      const res = await h.post(VERIFY, { token });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect(await snapshot()).toBe(before);
    });

    it("a token that sits on an account that is not pending_verification is INVALID and changes nothing", async () => {
      const user = await createUser({ email: "odd@example.com", status: "approved" });
      const token = "odd-token-odd-token-odd-token-odd-token-12";
      await User.updateOne({ _id: user._id }, { $set: { "emailVerification.tokenHash": sha256(token), "emailVerification.expiresAt": new Date(CLOCK_START.getTime() + TTL_MS) } });
      const before = await snapshot();
      expect((await h.post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect(await snapshot()).toBe(before);
    });

    it("a token whose account has no expiry stored is INVALID (never trusted forever)", async () => {
      const user = await createUser({ email: "noexpiry@example.com", status: "pending_verification", emailVerifiedAt: null });
      const token = "noexpiry-token-noexpiry-token-noexpiry-12";
      await User.updateOne({ _id: user._id }, { $set: { "emailVerification.tokenHash": sha256(token) } });
      expect((await h.post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    });

    it("account status transitions (§2.2): a teacher → pending_approval, a student → approved; nothing else is reachable here", async () => {
      const teacher = await createUser({ email: "t@example.com", role: "teacher", status: "pending_verification", emailVerifiedAt: null });
      const student = await createUser({ email: "s@example.com", role: "student", status: "pending_verification", emailVerifiedAt: null });
      const admin = await createUser({ email: "ad@example.com", role: "admin", status: "pending_verification", emailVerifiedAt: null });
      const future = new Date(CLOCK_START.getTime() + TTL_MS);
      for (const [user, token] of [[teacher, "t-token-t-token-t-token-t-token-t-token-1"], [student, "s-token-s-token-s-token-s-token-s-token-1"], [admin, "a-token-a-token-a-token-a-token-a-token-1"]] as const) {
        await User.updateOne({ _id: user._id }, { $set: { "emailVerification.tokenHash": sha256(token), "emailVerification.expiresAt": future } });
      }
      expect((await h.post(VERIFY, { token: "t-token-t-token-t-token-t-token-t-token-1" })).body.data).toMatchObject({ role: "teacher", status: "pending_approval" });
      expect((await h.post(VERIFY, { token: "s-token-s-token-s-token-s-token-s-token-1" })).body.data).toMatchObject({ role: "student", status: "approved" });
      expect((await h.post(VERIFY, { token: "a-token-a-token-a-token-a-token-a-token-1" })).status).toBe(400); // an admin is never verified this way
      expect((await User.findById(admin._id).lean())?.status).toBe("pending_verification");
    });

    it("an already approved or rejected teacher cannot be pushed back to pending_approval by an old token", async () => {
      const { token, id } = await register();
      await User.updateOne({ _id: id }, { $set: { status: "rejected" } });
      expect((await h.post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await User.findById(id).lean())?.status).toBe("rejected");
    });

    it("transport rules: wrong content type 415, foreign Origin 403, malformed JSON 400, the 21st request in an hour 429", async () => {
      expect((await request(h.app).post(VERIFY).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("x")).status).toBe(415);
      expect((await request(h.app).post(VERIFY).set("Origin", "http://evil.example").send({ token: "x" })).status).toBe(403);
      expect((await request(h.app).post(VERIFY).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");
      const fresh = await createHarness();
      for (let i = 0; i < 20; i++) expect((await fresh.post(VERIFY, { token: `t${i}` })).status).toBe(400);
      const limited = await fresh.post(VERIFY, { token: "x" });
      expect(limited.status).toBe(429);
      expect(limited.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });

    it("a wrong guess neither reveals nor changes anything (INVALID looks the same for unknown and used tokens)", async () => {
      const { token } = await register();
      await h.post(VERIFY, { token });
      const used = await h.post(VERIFY, { token });
      const unknown = await h.post(VERIFY, { token: "z".repeat(43) });
      expect(used.body).toEqual(unknown.body);
    });
  });

  describe("POST /auth/resend-verification", () => {
    const ACCEPTED = { success: true, data: { accepted: true }, message: "If this email is awaiting verification, a new verification email has been sent." };

    it("AC-VER-06: a pending account gets 200, a new email, the old token stops working and the new one works", async () => {
      const { token: first } = await register();
      h.clock.advance(61_000);

      const res = await h.post(RESEND, { email: "ahmed@example.com" });
      expect(res.status).toBe(200);
      expect(res.body).toEqual(ACCEPTED);
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const second = tokenFromEmail(h.mail);

      expect(second).not.toBe(first);
      expect(h.mail.outbox[1]?.to).toBe("ahmed@example.com");
      expect(h.mail.rendered[1]?.html).toContain('lang="ar" dir="rtl"');
      expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: second })).status).toBe(200);
    });

    it("stores only the new token's hash, a fresh expiry and updated counters", async () => {
      await register();
      h.clock.advance(61_000);
      await h.post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const token = tokenFromEmail(h.mail);
      const user = await storedUser();
      expect(user?.emailVerification.tokenHash).toBe(sha256(token));
      expect(user?.emailVerification.expiresAt).toEqual(new Date(CLOCK_START.getTime() + 61_000 + TTL_MS));
      expect(user?.emailVerification.lastSentAt).toEqual(new Date(CLOCK_START.getTime() + 61_000));
      expect(user?.emailVerification.sendCount).toBe(2);
      expect(JSON.stringify(await rawUsers())).not.toContain(token);
    });

    it("AC-VER-07: the 200 is byte-identical for an unknown email, a verified account and a pending account; no email for the first two", async () => {
      // one account that stays pending, one that completes verification (all through the same app and clock)
      await register({ email: "pending@example.com" });
      const finished = await register({ email: "done@example.com" });
      expect((await h.post(VERIFY, { token: finished.token })).status).toBe(200);

      h.clock.advance(61_000);
      h.mail.clear();
      const probes = [
        await h.post(RESEND, { email: "nobody@example.com" }),
        await h.post(RESEND, { email: "done@example.com" }),
        await h.post(RESEND, { email: "pending@example.com" }),
      ];
      await vi.waitFor(() => expect(h.mail.outbox.map((m) => m.to)).toEqual(["pending@example.com"]));
      const [unknown, done, pending] = probes as [request.Response, request.Response, request.Response];
      expect(unknown.text).toBe(done.text);
      expect(done.text).toBe(pending.text);
      expect(unknown.status).toBe(200);
      expect(unknown.headers["content-type"]).toBe(pending.headers["content-type"]);
      expect(unknown.headers["set-cookie"]).toBeUndefined();
    });

    it.each(["pending_approval", "approved", "rejected", "suspended"] as const)("an account in status %s: 200 and no email, nothing modified", async (status) => {
      await createUser({ email: "x@example.com", status });
      const before = await snapshot();
      const res = await h.post(RESEND, { email: "x@example.com" });
      expect(res.body).toEqual(ACCEPTED);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.mail.outbox).toHaveLength(0);
      expect(await snapshot()).toBe(before);
    });

    it("a legacy document with that email is a silent no-op and stays byte-identical", async () => {
      await mongoose.connection.collection("users").insertOne({ _id: new Types.ObjectId(), email: "legacy@example.com", status: "pending_verification" });
      const before = await snapshot();
      const res = await h.post(RESEND, { email: "legacy@example.com" });
      expect(res.body).toEqual(ACCEPTED);
      expect(h.mail.outbox).toHaveLength(0);
      expect(await snapshot()).toBe(before);
    });

    it("the email address is matched in any letter case and with surrounding spaces", async () => {
      await register();
      h.clock.advance(61_000);
      await h.post(RESEND, { email: "  AHMED@Example.COM " });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
    });

    it("AC-VER-08 cooldown: a second resend within 60 s still returns 200 but sends nothing (the registration email counts as the first send)", async () => {
      await register();
      for (const offset of [0, 30_000, RESEND_COOLDOWN_MS - 1]) {
        h.clock.set(new Date(CLOCK_START.getTime() + offset));
        const res = await h.post(RESEND, { email: "ahmed@example.com" });
        expect(res.body).toEqual(ACCEPTED);
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.mail.outbox).toHaveLength(1); // only the registration email

      h.clock.set(new Date(CLOCK_START.getTime() + RESEND_COOLDOWN_MS));
      await h.post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
    });

    it("AC-VER-08 daily limit: at most 5 sends in 24 hours (the 6th sends none); the window then reopens", async () => {
      await register();
      for (let i = 1; i < RESEND_MAX_PER_WINDOW; i++) {
        h.clock.advance(61_000);
        const fresh = await createHarness({ now: h.clock.now, mail: h.mail });
        await fresh.post(RESEND, { email: "ahmed@example.com" });
        await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(i + 1));
      }
      expect(h.mail.outbox).toHaveLength(RESEND_MAX_PER_WINDOW);

      h.clock.advance(61_000);
      const sixth = await (await createHarness({ now: h.clock.now, mail: h.mail })).post(RESEND, { email: "ahmed@example.com" });
      expect(sixth.body).toEqual(ACCEPTED);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.mail.outbox).toHaveLength(RESEND_MAX_PER_WINDOW);
      expect((await storedUser())?.emailVerification.sendCount).toBe(RESEND_MAX_PER_WINDOW);

      h.clock.set(new Date(CLOCK_START.getTime() + RESEND_WINDOW_MS + 1));
      // the account would be removed by then (72 h default is longer than 24 h), so the window is still open here
      await (await createHarness({ now: h.clock.now, mail: h.mail })).post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(RESEND_MAX_PER_WINDOW + 1));
      expect((await storedUser())?.emailVerification.sendCount).toBe(1);
    });

    it("AC-VER-08 IP limit: the 6th request from one IP within an hour → 429", async () => {
      for (let i = 0; i < 5; i++) expect((await h.post(RESEND, { email: `n${i}@example.com` })).status).toBe(200);
      const res = await h.post(RESEND, { email: "n6@example.com" });
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("RATE_LIMITED");
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });

    it("an unverified account older than the retention is a silent no-op (it 'no longer exists', §2.9)", async () => {
      await register();
      h.clock.advance(env.UNVERIFIED_ACCOUNT_TTL_HOURS * 3_600_000 + 1_000);
      const res = await h.post(RESEND, { email: "ahmed@example.com" });
      expect(res.body).toEqual(ACCEPTED);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(h.mail.outbox).toHaveLength(1);
    });

    it("simultaneous resends after the cooldown produce exactly one email and one live token", async () => {
      await register();
      h.clock.advance(61_000);
      const shared = await createHarness({ now: h.clock.now, mail: h.mail });
      const responses = await Promise.all(Array.from({ length: 5 }, () => request(shared.app).post(RESEND).set("Origin", ORIGIN).send({ email: "ahmed@example.com" })));
      expect(responses.every((r) => r.status === 200)).toBe(true);
      await vi.waitFor(() => expect(h.mail.outbox.length).toBeGreaterThanOrEqual(2));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(h.mail.outbox).toHaveLength(2); // registration + exactly one resend
      expect((await storedUser())?.emailVerification.sendCount).toBe(2);
      expect((await h.post(VERIFY, { token: tokenFromEmail(h.mail) })).status).toBe(200);
    });

    it("does not wait for the email: the response arrives while the send is still pending (timing does not reveal who exists)", async () => {
      await register();
      h.clock.advance(61_000);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const sent: VerificationEmail[] = [];
      const slow: MailService = {
        async sendVerificationEmail(message) {
          await gate;
          sent.push(message);
        },
      };
      const slowHarness = await createHarness({ now: h.clock.now, mail: slow });

      const res = await slowHarness.post(RESEND, { email: "ahmed@example.com" });
      expect(res.status).toBe(200);
      expect(sent).toHaveLength(0); // the response is out, the "provider" is still working
      release();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
    });

    it("a mail failure still answers 200, rotates the token, and logs without secrets; a later resend recovers", async () => {
      await register();
      h.clock.advance(61_000);
      const logs = captureLogs();
      h.mail.failWith = new Error("provider down for ahmed@example.com");
      const res = await h.post(RESEND, { email: "ahmed@example.com" });
      expect(res.body).toEqual(ACCEPTED);
      await vi.waitFor(() => expect(logs.lines().some((line) => line.includes("auth.resend.email_failed"))).toBe(true));
      expect(logs.all()).not.toContain("ahmed@example.com");
      expect(logs.all()).not.toMatch(/[A-Za-z0-9_-]{43}/);

      h.mail.failWith = null;
      h.clock.advance(61_000);
      await (await createHarness({ now: h.clock.now, mail: h.mail })).post(RESEND, { email: "ahmed@example.com" });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
    });

    it.each([
      ["no email", {}, "required"],
      ["a malformed email", { email: "nope" }, "invalid_email"],
      ["a non-string email", { email: 5 }, "invalid_type"],
    ])("%s → 400 VALIDATION_ERROR (leaks nothing)", async (_label, body, code) => {
      const res = await h.post(RESEND, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toEqual([{ path: "email", code, message: expect.any(String) }]);
    });

    it("an unknown field is rejected; transport rules apply (415, 403, INVALID_JSON)", async () => {
      expect((await h.post(RESEND, { email: "a@b.co", role: "admin" })).body.error.details).toContainEqual(expect.objectContaining({ path: "role", code: "unrecognized_key" }));
      expect((await request(h.app).post(RESEND).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("x")).status).toBe(415);
      expect((await request(h.app).post(RESEND).set("Origin", "http://evil.example").send({ email: "a@b.co" })).status).toBe(403);
      expect((await request(h.app).post(RESEND).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");
    });

    it("never creates a session or a cookie", async () => {
      await register();
      h.clock.advance(61_000);
      const res = await h.post(RESEND, { email: "ahmed@example.com" });
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(await rawSessions()).toHaveLength(0);
    });

    it("GET does not exist", async () => {
      expect((await request(h.app).get(RESEND).set("Origin", ORIGIN)).status).toBe(404);
    });
  });

  describe("the service on its own", () => {
    it("exposes no way to send without the cooldown: resend returns a null delivery when it did nothing", async () => {
      const service = createVerificationService({ mail: h.mail, now: h.clock.now, frontendUrl: ORIGIN, verificationTtlHours: 24, unverifiedAccountTtlHours: 72 });
      await expect(service.resendVerification("nobody@example.com")).resolves.toEqual({ delivery: null });
    });
  });
});

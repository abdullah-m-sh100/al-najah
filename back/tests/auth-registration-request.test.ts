import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import type { MailService, VerificationEmail } from "../src/modules/mail/index.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import type { PendingRegistrationRepository } from "../src/modules/auth/pending-registration.repository.js";
import { mongoPendingRegistrationRepository } from "../src/modules/auth/pending-registration.repository.js";
import { RESEND_COOLDOWN_MS, RESEND_MAX_PER_WINDOW, RESEND_WINDOW_MS } from "../src/modules/auth/pending-registration.service.js";
import { CLOCK_START, createUser } from "./helpers/auth-fixtures.js";
import {
  ORIGIN,
  REGISTER,
  RESEND,
  VERIFY,
  captureLogs,
  createHarness,
  rawPending,
  rawProfiles,
  rawSessions,
  rawUsers,
  requestLink,
  snapshot,
  tokenFromEmail,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const TTL_MS = env.EMAIL_VERIFICATION_TTL_HOURS * 3_600_000;
const EMAIL = "ahmed@example.com";
const ACCEPTED = { success: true, data: { accepted: true }, message: "If this email can be used for registration, a verification email has been sent." };

describe.skipIf(!reachable)("email-first registration: request, check and resend (contract v0.4 §4.1–§4.3)", () => {
  let h: Harness;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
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

  /** An app that shares this test's clock and mailer but has its own (empty) IP rate limits. */
  const sibling = () => createHarness({ now: h.clock.now, mail: h.mail });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

  describe("POST /auth/teacher/register — AC-REG-*", () => {
    it("AC-REG-01: 202 with the generic body, no cookie, no-store", async () => {
      const res = await h.post(REGISTER, { email: EMAIL });
      expect(res.status).toBe(202);
      expect(res.body).toEqual(ACCEPTED);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("AC-REG-01: stores ONLY a pending record — no user, no profile, no session — and hands one email to the mailer", async () => {
      await h.post(REGISTER, { email: EMAIL });
      const token = tokenFromEmail(h.mail);

      expect(await rawUsers()).toHaveLength(0);
      expect(await rawProfiles()).toHaveLength(0);
      expect(await rawSessions()).toHaveLength(0);
      const pending = await rawPending();
      expect(pending).toHaveLength(1);
      expect(Object.keys(pending[0] as object).sort()).toEqual(["__v", "_id", "createdAt", "email", "expiresAt", "lastSentAt", "role", "schemaVersion", "sendCount", "tokenHash", "updatedAt", "windowStartedAt"]);
      expect(pending[0]).toMatchObject({
        email: EMAIL,
        role: "teacher",
        tokenHash: sha256(token),
        expiresAt: new Date(CLOCK_START.getTime() + TTL_MS),
        lastSentAt: CLOCK_START,
        sendCount: 1,
        windowStartedAt: CLOCK_START,
        schemaVersion: 1,
      });
      expect(h.mail.outbox).toHaveLength(1);
      expect(h.mail.outbox[0]).toMatchObject({ to: EMAIL, expiresInHours: env.EMAIL_VERIFICATION_TTL_HOURS });
      expect(h.mail.outbox[0]?.fullName).toBeUndefined(); // nothing about the person is known yet
      expect(h.mail.rendered[0]?.html).toContain('lang="ar" dir="rtl"');
    });

    it("the token is 256-bit random, only its hash is stored, and it is nowhere in the database or the response", async () => {
      const res = await h.post(REGISTER, { email: EMAIL });
      const token = tokenFromEmail(h.mail);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(JSON.stringify(await rawPending())).not.toContain(token);
      expect(JSON.stringify(res.body) + JSON.stringify(res.headers)).not.toContain(token);
      expect(JSON.stringify(res.body)).not.toContain(sha256(token));
    });

    it("AC-REG-02: the email is trimmed and lower-cased", async () => {
      await h.post(REGISTER, { email: "  Ahmed@Example.COM " });
      expect((await rawPending())[0]?.email).toBe(EMAIL);
      expect(h.mail.outbox[0]?.to).toBe(EMAIL);
    });

    it("AC-REG-03: the answer is byte-identical for a new email, an open request, every existing status and a legacy document; nothing is created or sent for existing accounts", async () => {
      const answers: Array<{ status: number; text: string; type: unknown; cache: unknown }> = [];
      const record = (res: request.Response) => answers.push({ status: res.status, text: res.text, type: res.headers["content-type"], cache: res.headers["cache-control"] });

      record(await h.post(REGISTER, { email: "new@example.com" }));
      record(await h.post(REGISTER, { email: "new@example.com" })); // inside the cooldown
      for (const status of ["pending_verification", "pending_approval", "approved", "rejected", "suspended"] as const) {
        await createUser({ email: `${status}@example.com`, status });
      }
      await mongoose.connection.collection("users").insertMany([
        { _id: new Types.ObjectId(), email: "legacy@example.com", name: "قديم" },
        { _id: new Types.ObjectId(), email: "Old.Mixed@Example.com", name: "قديم 2" },
      ]);
      const before = await snapshot();
      const sentBefore = h.mail.outbox.length;
      for (const email of ["pending_verification", "pending_approval", "approved", "rejected", "suspended"].map((s) => `${s}@example.com`).concat(["legacy@example.com", "old.mixed@example.com", "OLD.MIXED@example.com"])) {
        record(await (await sibling()).post(REGISTER, { email }));
      }

      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
      expect(answers[0]?.status).toBe(202);
      expect(h.mail.outbox).toHaveLength(sentBefore); // none for existing accounts
      expect(await snapshot()).toBe(before); // existing documents (and the pending state) byte-identical
    });

    it("AC-REG-04: a second request within 60 s answers 202 and sends nothing; at 60 s the token is replaced and the old link stops working", async () => {
      const first = await requestLink(h);
      h.clock.advance(RESEND_COOLDOWN_MS - 1);
      expect((await h.post(REGISTER, { email: EMAIL })).body).toEqual(ACCEPTED);
      await settle();
      expect(h.mail.outbox).toHaveLength(1);

      h.clock.advance(1);
      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const second = tokenFromEmail(h.mail);
      expect(second).not.toBe(first);
      expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: second })).status).toBe(200);
      expect(await rawPending()).toHaveLength(1); // replaced, never duplicated
    });

    it("AC-REG-04: at most 5 sends per 24 h (the first request counts); the window then reopens", async () => {
      await requestLink(h);
      for (let sent = 2; sent <= RESEND_MAX_PER_WINDOW; sent++) {
        h.clock.advance(61_000);
        await (await sibling()).post(REGISTER, { email: EMAIL });
        await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(sent));
      }
      h.clock.advance(61_000);
      expect((await (await sibling()).post(REGISTER, { email: EMAIL })).body).toEqual(ACCEPTED);
      await settle();
      expect(h.mail.outbox).toHaveLength(RESEND_MAX_PER_WINDOW);
      expect((await rawPending())[0]?.sendCount).toBe(RESEND_MAX_PER_WINDOW);

      h.clock.set(new Date(CLOCK_START.getTime() + RESEND_WINDOW_MS + 1));
      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(RESEND_MAX_PER_WINDOW + 1));
      expect((await rawPending())[0]?.sendCount).toBe(1);
    });

    it.each([2, 4, 5])("AC-REG-05: %i simultaneous requests for one new email → exactly one pending record and exactly one email", async (n) => {
      const responses = await Promise.all(Array.from({ length: n }, () => h.post(REGISTER, { email: `race${n}@example.com` })));
      expect(responses.every((r) => r.status === 202)).toBe(true);
      await settle();
      expect(await PendingRegistration.countDocuments({ email: `race${n}@example.com` })).toBe(1);
      expect(h.mail.outbox).toHaveLength(1);
    });

    it.each<[string, Record<string, unknown>, string, string]>([
      ["email missing", {}, "email", "required"],
      ["not an email", { email: "not-an-email" }, "email", "invalid_email"],
      ["255 characters", { email: `${"a".repeat(250)}@x.com` }, "email", "too_long"],
      ["a non-string", { email: 5 }, "email", "invalid_type"],
      ["a password is sent", { email: EMAIL, password: "AttackerPw-123" }, "password", "unrecognized_key"],
      ["a name is sent", { email: EMAIL, fullName: "أحمد محمود علي" }, "fullName", "unrecognized_key"],
      ["a phone is sent", { email: EMAIL, phone: "+201012345678" }, "phone", "unrecognized_key"],
      ["a profile is sent", { email: EMAIL, subjects: ["الرياضيات"], bio: "x" }, "subjects", "unrecognized_key"],
      ["role admin", { email: EMAIL, role: "admin" }, "role", "unrecognized_key"],
      ["status approved", { email: EMAIL, status: "approved" }, "status", "unrecognized_key"],
    ])("AC-REG-06: %s → 400 VALIDATION_ERROR (%s %s), nothing stored, nothing sent, nothing hashed", async (_label, body, path, code) => {
      const res = await h.post(REGISTER, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path, code }));
      expect(await rawPending()).toHaveLength(0);
      expect(await rawUsers()).toHaveLength(0);
      expect(h.mail.outbox).toHaveLength(0);
      expect(h.hashCalls.count).toBe(0);
      expect(JSON.stringify(res.body)).not.toContain("AttackerPw-123");
    });

    it.each([
      ["text/plain", "text/plain"],
      ["form-urlencoded", "application/x-www-form-urlencoded"],
      ["multipart", "multipart/form-data; boundary=x"],
    ])("AC-REG-07: Content-Type %s → 415, nothing stored", async (_label, contentType) => {
      const res = await request(h.app).post(REGISTER).set("Origin", ORIGIN).set("Content-Type", contentType).send("email=a@b.co");
      expect(res.status).toBe(415);
      expect(await rawPending()).toHaveLength(0);
    });

    it("AC-REG-07: foreign Origin 403, malformed JSON 400, oversized body 413, GET 404", async () => {
      const foreign = await request(h.app).post(REGISTER).set("Origin", "http://evil.example").send({ email: EMAIL });
      expect(foreign.status).toBe(403);
      expect(foreign.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
      const bad = await request(h.app).post(REGISTER).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad");
      expect(bad.body.error.code).toBe("INVALID_JSON");
      expect((await h.post(REGISTER, { email: EMAIL, junk: "ا".repeat(20_000) })).status).toBe(413);
      expect((await request(h.app).get(REGISTER).set("Origin", ORIGIN)).status).toBe(404);
      expect(await rawPending()).toHaveLength(0);
      expect(h.mail.outbox).toHaveLength(0);
    });

    it("AC-REG-07: the 6th request from one IP within an hour → 429 with retryAfterSeconds", async () => {
      for (let i = 0; i < 5; i++) expect((await h.post(REGISTER, {})).status).toBe(400); // counted on arrival, even when invalid
      const res = await h.post(REGISTER, { email: EMAIL });
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("RATE_LIMITED");
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
      expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
      expect(await rawPending()).toHaveLength(0);
    });

    it("request flooding from many addresses by one IP is stopped at 5 per hour", async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++) statuses.push((await h.post(REGISTER, { email: `flood${i}@example.com` })).status);
      expect(statuses.filter((s) => s === 202)).toHaveLength(5);
      expect(statuses.filter((s) => s === 429)).toHaveLength(3);
      expect(await PendingRegistration.countDocuments()).toBe(5);
    });

    it("AC-REG-08: a mail failure still answers 202, logs without secrets, and a later request recovers", async () => {
      const logs = captureLogs();
      h.mail.failWith = new Error("provider down for ahmed@example.com");
      const res = await h.post(REGISTER, { email: EMAIL });
      expect(res.status).toBe(202);
      await vi.waitFor(() => expect(logs.lines().some((line) => line.includes("auth.register.email_failed"))).toBe(true));
      expect(logs.all()).not.toContain(EMAIL);
      expect(logs.all()).not.toMatch(/[A-Za-z0-9_-]{43}/);
      expect(logs.all()).not.toContain("verify-email");

      h.mail.failWith = null;
      h.clock.advance(61_000);
      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(1));
    });

    it("AC-REG-09: a pending request never reserves the address — an expired one is replaced by the next request", async () => {
      const old = await requestLink(h);
      h.clock.advance(TTL_MS + 1);
      expect((await h.post(VERIFY, { token: old })).body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");

      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const fresh = tokenFromEmail(h.mail);
      expect((await h.post(VERIFY, { token: old })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: fresh })).status).toBe(200);
      expect(await rawPending()).toHaveLength(1);
    });

    it("AC-REG-09 / I-4: a pending record never blocks, replaces or modifies a user", async () => {
      await requestLink(h);
      await createUser({ email: EMAIL, status: "approved" });
      const before = await snapshot();
      h.clock.advance(61_000);
      const res = await (await sibling()).post(REGISTER, { email: EMAIL });
      expect(res.body).toEqual(ACCEPTED);
      await settle();
      expect(h.mail.outbox).toHaveLength(1);
      expect(await snapshot()).toBe(before);
    });

    it("AC-REG-10: a failure of the pending write → 500, nothing exists, nothing is sent; a duplicate-key race is treated as 'a request is open'", async () => {
      const failing: PendingRegistrationRepository = {
        ...mongoPendingRegistrationRepository,
        insert: async () => {
          throw new Error("simulated pending failure");
        },
      };
      const broken = await createHarness({ pendingRepository: failing });
      const res = await broken.post(REGISTER, { email: EMAIL });
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" } });
      expect(await rawPending()).toHaveLength(0);
      expect(broken.mail.outbox).toHaveLength(0);

      const racing = await createHarness({ pendingRepository: { ...mongoPendingRegistrationRepository, insert: async () => false } });
      const raced = await racing.post(REGISTER, { email: EMAIL });
      expect(raced.status).toBe(202);
      expect(racing.mail.outbox).toHaveLength(0);
    });

    it("AC-REG-14: the TTL index exists as cleanup only — an expired record that still exists answers EXPIRED", async () => {
      const indexes = await mongoose.connection.collection("pendingRegistrations").indexes();
      const ttl = indexes.find((i) => i.name === "expiresAt_1");
      expect(ttl?.expireAfterSeconds).toBe(86_400);
      expect(indexes.find((i) => i.name === "email_1")?.unique).toBe(true);
      expect(indexes.find((i) => i.name === "tokenHash_1")?.unique).toBe(true);

      const token = await requestLink(h);
      h.clock.advance(TTL_MS + 1000);
      expect(await rawPending()).toHaveLength(1);
      expect((await h.post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
    });
  });

  describe("POST /auth/verify-email — a read-only check (AC-VER-*)", () => {
    it("AC-VER-01: 200 { email, role }, no cookie, nothing consumed, repeatable, database byte-identical", async () => {
      const token = await requestLink(h);
      const before = await snapshot();
      for (let i = 0; i < 3; i++) {
        const res = await h.post(VERIFY, { token });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: { email: EMAIL, role: "teacher" }, message: "Email verified. Complete your registration." });
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
      expect(await snapshot()).toBe(before);
    });

    it.each([
      ["a random 43-character string", "x".repeat(43)],
      ["a random base64url token", "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE"],
      ["a malformed string", "not a token!!"],
      ["the stored hash presented as a token", "HASH"],
      ["a very long string", "a".repeat(10_000)],
      ["unicode", "تحقق-من-بريدي"],
    ])("AC-VER-02: %s → 400 VERIFICATION_TOKEN_INVALID and no change", async (_label, value) => {
      const token = await requestLink(h);
      const before = await snapshot();
      const res = await h.post(VERIFY, { token: value === "HASH" ? sha256(token) : value });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ success: false, error: { code: "VERIFICATION_TOKEN_INVALID", message: "The verification link is invalid or has already been used" } });
      expect(await snapshot()).toBe(before);
    });

    it("AC-VER-02: a superseded token is INVALID; an email that is now owned by a user makes its token INVALID", async () => {
      const first = await requestLink(h);
      h.clock.advance(61_000);
      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const second = tokenFromEmail(h.mail);
      expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: second })).status).toBe(200);

      await createUser({ email: EMAIL, status: "approved" });
      const before = await snapshot();
      expect((await h.post(VERIFY, { token: second })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect(await snapshot()).toBe(before);
    });

    it("AC-VER-03: the lifetime boundary — valid 1 ms before expiresAt, EXPIRED at the instant", async () => {
      const token = await requestLink(h);
      h.clock.set(new Date(CLOCK_START.getTime() + TTL_MS - 1));
      expect((await h.post(VERIFY, { token })).status).toBe(200);
      h.clock.set(new Date(CLOCK_START.getTime() + TTL_MS));
      const before = await snapshot();
      const res = await h.post(VERIFY, { token });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
      expect(await snapshot()).toBe(before);
    });

    it.each([
      ["no body fields", {}, "required"],
      ["a null token", { token: null }, "invalid_type"],
      ["a numeric token", { token: 12345 }, "invalid_type"],
      ["an array token", { token: ["a"] }, "invalid_type"],
      ["an empty token", { token: "" }, "too_short"],
    ])("AC-VER-04: %s → 400 VALIDATION_ERROR", async (_label, body, code) => {
      const res = await h.post(VERIFY, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toEqual([{ path: "token", code, message: expect.any(String) }]);
    });

    it("AC-VER-04: an extra field is rejected", async () => {
      const token = await requestLink(h);
      const res = await h.post(VERIFY, { token, status: "approved" });
      expect(res.status).toBe(400);
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path: "status", code: "unrecognized_key" }));
    });

    it("AC-VER-06: never by GET — no GET route, a query token does nothing, a method override does nothing", async () => {
      const token = await requestLink(h);
      const before = await snapshot();
      for (const url of [`${VERIFY}?token=${token}`, VERIFY]) {
        const res = await request(h.app).get(url).set("Origin", ORIGIN);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("NOT_FOUND");
      }
      expect((await request(h.app).get(`${VERIFY}?token=${token}`).set("X-HTTP-Method-Override", "POST")).status).toBe(404);
      expect((await h.post(`${VERIFY}?token=${token}`, {})).status).toBe(400); // only the body counts
      expect(await snapshot()).toBe(before);
    });

    it("AC-VER-07: no session and no cookie, and the response holds nothing but the email and role", async () => {
      const token = await requestLink(h);
      const res = await h.post(VERIFY, { token });
      expect(Object.keys(res.body.data).sort()).toEqual(["email", "role"]);
      expect(await rawSessions()).toHaveLength(0);
      expect(JSON.stringify(res.body) + JSON.stringify(res.headers)).not.toContain(sha256(token));
    });

    it("transport rules: 415, 403, INVALID_JSON, and the 21st request in an hour → 429", async () => {
      expect((await request(h.app).post(VERIFY).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("x")).status).toBe(415);
      expect((await request(h.app).post(VERIFY).set("Origin", "http://evil.example").send({ token: "x" })).status).toBe(403);
      expect((await request(h.app).post(VERIFY).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");
      const fresh = await createHarness();
      for (let i = 0; i < 20; i++) expect((await fresh.post(VERIFY, { token: `t${i}` })).status).toBe(400);
      const limited = await fresh.post(VERIFY, { token: "x" });
      expect(limited.status).toBe(429);
      expect(limited.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });

    it("INVALID looks identical for an unknown, a used-up and a superseded token (no oracle)", async () => {
      const first = await requestLink(h);
      h.clock.advance(61_000);
      await (await sibling()).post(REGISTER, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const superseded = await h.post(VERIFY, { token: first });
      const unknown = await h.post(VERIFY, { token: "z".repeat(43) });
      expect(superseded.body).toEqual(unknown.body);
    });
  });

  describe("POST /auth/resend-verification — AC-VER-08", () => {
    it("200 with the generic body; after the cooldown a new email is sent, the old token stops and the new one works", async () => {
      const first = await requestLink(h);
      h.clock.advance(61_000);
      const res = await h.post(RESEND, { email: EMAIL });
      expect(res.status).toBe(200);
      expect(res.body).toEqual(ACCEPTED);
      expect(res.headers["set-cookie"]).toBeUndefined();
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const second = tokenFromEmail(h.mail);
      expect(h.mail.outbox[1]?.to).toBe(EMAIL);
      expect(h.mail.rendered[1]?.html).toContain('lang="ar" dir="rtl"');
      expect((await h.post(VERIFY, { token: first })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(VERIFY, { token: second })).status).toBe(200);
    });

    it("stores only the new token's hash, a fresh expiry and updated counters", async () => {
      await requestLink(h);
      h.clock.advance(61_000);
      await h.post(RESEND, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
      const token = tokenFromEmail(h.mail);
      const [pending] = await rawPending();
      expect(pending).toMatchObject({ tokenHash: sha256(token), sendCount: 2, lastSentAt: new Date(CLOCK_START.getTime() + 61_000), expiresAt: new Date(CLOCK_START.getTime() + 61_000 + TTL_MS) });
      expect(JSON.stringify(await rawPending())).not.toContain(token);
    });

    it("the 200 is byte-identical for an unknown email, an existing user, and an open request; no email for an existing user", async () => {
      await requestLink(h, "open@example.com");
      await createUser({ email: "done@example.com", status: "pending_approval" });
      h.clock.advance(61_000);
      const sent = h.mail.outbox.length;
      const probes = [
        await (await sibling()).post(RESEND, { email: "nobody@example.com" }),
        await (await sibling()).post(RESEND, { email: "done@example.com" }),
        await (await sibling()).post(RESEND, { email: "open@example.com" }),
      ];
      await vi.waitFor(() => expect(h.mail.outbox.map((m) => m.to).slice(sent).sort()).toEqual(["nobody@example.com", "open@example.com"]));
      expect(new Set(probes.map((p) => p.text)).size).toBe(1);
      expect(probes.every((p) => p.status === 200 && p.headers["set-cookie"] === undefined)).toBe(true);
      expect(new Set(probes.map((p) => p.headers["content-type"])).size).toBe(1);
    });

    it.each(["pending_verification", "pending_approval", "approved", "rejected", "suspended"] as const)("an existing %s account: 200, no email, nothing modified", async (status) => {
      await createUser({ email: "x@example.com", status });
      const before = await snapshot();
      expect((await h.post(RESEND, { email: "x@example.com" })).body).toEqual(ACCEPTED);
      await settle();
      expect(h.mail.outbox).toHaveLength(0);
      expect(await snapshot()).toBe(before);
    });

    it("a legacy document with that email is a no-op and stays byte-identical", async () => {
      await mongoose.connection.collection("users").insertOne({ _id: new Types.ObjectId(), email: "legacy@example.com", status: "pending_verification" });
      const before = await snapshot();
      expect((await h.post(RESEND, { email: "LEGACY@example.com" })).body).toEqual(ACCEPTED);
      await settle();
      expect(h.mail.outbox).toHaveLength(0);
      expect(await snapshot()).toBe(before);
    });

    it("simultaneous resends after the cooldown produce exactly one email and one live token", async () => {
      await requestLink(h);
      h.clock.advance(61_000);
      const shared = await sibling();
      const responses = await Promise.all(Array.from({ length: 5 }, () => request(shared.app).post(RESEND).set("Origin", ORIGIN).send({ email: EMAIL })));
      expect(responses.every((r) => r.status === 200)).toBe(true);
      await vi.waitFor(() => expect(h.mail.outbox.length).toBeGreaterThanOrEqual(2));
      await settle();
      expect(h.mail.outbox).toHaveLength(2);
      expect((await rawPending())[0]?.sendCount).toBe(2);
      expect((await h.post(VERIFY, { token: tokenFromEmail(h.mail) })).status).toBe(200);
    });

    it("the 6th request from one IP within an hour → 429", async () => {
      for (let i = 0; i < 5; i++) expect((await h.post(RESEND, { email: `n${i}@example.com` })).status).toBe(200);
      const res = await h.post(RESEND, { email: "n6@example.com" });
      expect(res.status).toBe(429);
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });

    it("does not wait for the email: the response arrives while the send is still pending", async () => {
      await requestLink(h);
      h.clock.advance(61_000);
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const sent: VerificationEmail[] = [];
      const slow: MailService = {
        async sendVerificationEmail(message) {
          await gate;
          sent.push(message);
        },
        async sendTeacherDecisionEmail() {},
        async sendMembershipDecisionEmail() {},
      };
      const slowHarness = await createHarness({ now: h.clock.now, mail: slow });
      const res = await slowHarness.post(RESEND, { email: EMAIL });
      expect(res.status).toBe(200);
      expect(sent).toHaveLength(0);
      release();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
    });

    it("a mail failure still answers 200 and logs without secrets; the token was rotated and a later send recovers", async () => {
      await requestLink(h);
      h.clock.advance(61_000);
      const logs = captureLogs();
      h.mail.failWith = new Error("provider down for ahmed@example.com");
      expect((await h.post(RESEND, { email: EMAIL })).body).toEqual(ACCEPTED);
      await vi.waitFor(() => expect(logs.lines().some((line) => line.includes("auth.register.email_failed"))).toBe(true));
      expect(logs.all()).not.toContain(EMAIL);
      h.mail.failWith = null;
      h.clock.advance(61_000);
      await (await sibling()).post(RESEND, { email: EMAIL });
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(2));
    });

    it.each([
      ["no email", {}, "required"],
      ["a malformed email", { email: "nope" }, "invalid_email"],
      ["a non-string email", { email: 5 }, "invalid_type"],
    ])("%s → 400 VALIDATION_ERROR", async (_label, body, code) => {
      const res = await h.post(RESEND, body);
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([{ path: "email", code, message: expect.any(String) }]);
    });

    it("an unknown field is rejected; transport rules apply; GET does not exist; never a session", async () => {
      expect((await h.post(RESEND, { email: "a@b.co", password: "x" })).body.error.details).toContainEqual(expect.objectContaining({ path: "password", code: "unrecognized_key" }));
      expect((await request(h.app).post(RESEND).set("Origin", ORIGIN).set("Content-Type", "text/plain").send("x")).status).toBe(415);
      expect((await request(h.app).post(RESEND).set("Origin", "http://evil.example").send({ email: "a@b.co" })).status).toBe(403);
      expect((await request(h.app).get(RESEND).set("Origin", ORIGIN)).status).toBe(404);
      expect(await rawSessions()).toHaveLength(0);
    });
  });
});

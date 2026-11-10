import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { mongoPendingRegistrationRepository, type PendingRegistrationRepository } from "../src/modules/auth/pending-registration.repository.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "../src/modules/auth/registration.repository.js";
import { CLOCK_START, createTeacherProfile, createUser } from "./helpers/auth-fixtures.js";
import {
  COMPLETE,
  ORIGIN,
  REGISTER,
  VERIFY,
  captureLogs,
  completionBody,
  createHarness,
  rawPending,
  rawProfiles,
  rawSessions,
  rawUsers,
  realHasher,
  registerFully,
  requestLink,
  snapshot,
  teachersWithoutProfile,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const TTL_MS = env.EMAIL_VERIFICATION_TTL_HOURS * 3_600_000;
const EMAIL = "ahmed@example.com";

describe.skipIf(!reachable)("POST /auth/teacher/complete-registration (contract v0.4 §4.3a, AC-CMP-*)", () => {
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

  describe("AC-CMP-01 success", () => {
    it("201 with the contract body (pending_approval, emailVerified), no cookie, no-store, nothing sensitive", async () => {
      const token = await requestLink(h);
      h.clock.advance(5 * 60_000);
      const res = await h.post(COMPLETE, completionBody(token));

      expect(res.status).toBe(201);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body).toEqual({
        success: true,
        data: {
          user: {
            id: expect.stringMatching(/^[0-9a-f]{24}$/),
            fullName: "أحمد محمود علي",
            email: EMAIL,
            phone: "+201012345678",
            role: "teacher",
            status: "pending_approval",
            emailVerified: true,
            createdAt: new Date(CLOCK_START.getTime() + 5 * 60_000).toISOString(),
            lastLoginAt: null,
            teacherProfile: {
              subjects: ["الرياضيات", "الفيزياء"],
              gradeLevels: ["grade_10", "grade_11", "grade_12"],
              yearsOfExperience: 8,
              bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
            },
          },
        },
        message: "Registration completed. Your account is waiting for approval.",
      });
      expect(JSON.stringify(res.body) + JSON.stringify(res.headers)).not.toMatch(/passwordHash|\$argon2|emailVerification|tokenHash|"_id"|schemaVersion|Passw0rd/);
      expect(JSON.stringify(res.body)).not.toContain(token);
      expect(JSON.stringify(res.body)).not.toContain(sha256(token));
    });

    it("stores one user and one profile linked by userId, deletes the pending record, creates no session", async () => {
      const { res } = await registerFully(h);
      const [user] = await rawUsers();
      const [profile] = await rawProfiles();

      expect(await rawUsers()).toHaveLength(1);
      expect(await rawProfiles()).toHaveLength(1);
      expect(String(user?._id)).toBe(res.body.data.user.id);
      expect(String(profile?.userId)).toBe(res.body.data.user.id);
      expect(user).toMatchObject({ email: EMAIL, role: "teacher", status: "pending_approval", schemaVersion: 1, lastLoginAt: null, emailVerifiedAt: CLOCK_START, passwordChangedAt: CLOCK_START, createdAt: CLOCK_START });
      expect(profile).toMatchObject({ schemaVersion: 1, yearsOfExperience: 8 });
      expect(await rawPending()).toHaveLength(0); // the token is consumed
      expect(await rawSessions()).toHaveLength(0);
      expect(await teachersWithoutProfile()).toEqual([]);
      expect(h.mail.outbox).toHaveLength(1); // only the request email: completion sends nothing
    });

    it("the email comes from the token, never from the request", async () => {
      const { res } = await registerFully(h, "  Sara.Teacher@Example.COM ");
      expect(res.body.data.user.email).toBe("sara.teacher@example.com");
      expect((await rawUsers())[0]?.email).toBe("sara.teacher@example.com");
    });
  });

  describe("AC-CMP-02 credentials come from the completer", () => {
    it("the stored hash is an Argon2id string that verifies the password submitted at completion, and no other", async () => {
      const hasher = await realHasher();
      await registerFully(h, EMAIL, { password: "ChosenAtCompletion-7" });
      const [user] = await User.find().select("+passwordHash").lean();
      expect(user?.passwordHash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
      expect(user?.passwordHash).not.toContain("ChosenAtCompletion-7");
      expect(await hasher.verify(user?.passwordHash as string, "ChosenAtCompletion-7")).toBe(true);
      expect(await hasher.verify(user?.passwordHash as string, "SomethingElse-9")).toBe(false);
      expect(JSON.stringify([await rawUsers(), await rawProfiles(), await rawPending()])).not.toContain("ChosenAtCompletion-7");
    });

    it("two completions with the same password store different hashes", async () => {
      await registerFully(h, "a@example.com");
      const other = await createHarness();
      await registerFully(other, "b@example.com");
      const hashes = (await User.find().select("+passwordHash").lean()).map((u) => u.passwordHash);
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });
  });

  it("AC-CMP-03: names are whitespace-collapsed, subjects (case-insensitive) and grade levels stored once", async () => {
    await registerFully(h, EMAIL, {
      fullName: "  أحمد   محمود \t علي ",
      subjects: ["Math", "math ", "  الفيزياء", "الفيزياء"],
      gradeLevels: ["grade_1", "grade_1", "university"],
    });
    expect((await rawUsers())[0]?.fullName).toBe("أحمد محمود علي");
    expect((await rawProfiles())[0]?.subjects).toEqual(["Math", "الفيزياء"]);
    expect((await rawProfiles())[0]?.gradeLevels).toEqual(["grade_1", "university"]);
  });

  describe("AC-CMP-04 invalid fields: 400, nothing created, the token is NOT consumed", () => {
    it.each<[string, Record<string, unknown>, string, string]>([
      ["fullName one word", { fullName: "أحمد" }, "fullName", "invalid_format"],
      ["fullName 2 chars", { fullName: "أب" }, "fullName", "too_short"],
      ["fullName digits", { fullName: "أحمد 123" }, "fullName", "invalid_format"],
      ["phone without +", { phone: "0101234567" }, "phone", "invalid_phone"],
      ["password short", { password: "short1" }, "password", "too_short"],
      ["password letters only", { password: "allletters" }, "password", "weak_password"],
      ["password 129", { password: `${"a1".repeat(64)}b` }, "password", "too_long"],
      ["password equals the email local part", { password: "ahmed" }, "password", "too_short"],
      ["subjects empty", { subjects: [] }, "subjects", "too_few_items"],
      ["subjects 11", { subjects: Array.from({ length: 11 }, (_v, i) => `مادة ${i + 1}`) }, "subjects", "too_many_items"],
      ["grade_13", { gradeLevels: ["grade_13"] }, "gradeLevels.0", "invalid_enum"],
      ["years -1", { yearsOfExperience: -1 }, "yearsOfExperience", "out_of_range"],
      ["years 61", { yearsOfExperience: 61 }, "yearsOfExperience", "out_of_range"],
      ["years '5'", { yearsOfExperience: "5" }, "yearsOfExperience", "invalid_type"],
      ["years 2.5", { yearsOfExperience: 2.5 }, "yearsOfExperience", "invalid_type"],
      ["bio 19", { bio: "ا".repeat(19) }, "bio", "too_short"],
      ["bio 501", { bio: "ا".repeat(501) }, "bio", "too_long"],
      ["email in the body", { email: "victim@example.com" }, "email", "unrecognized_key"],
      ["role admin", { role: "admin" }, "role", "unrecognized_key"],
      ["status approved", { status: "approved" }, "status", "unrecognized_key"],
    ])("%s → 400 VALIDATION_ERROR (%s %s)", async (_label, overrides, path, code) => {
      const token = await requestLink(h);
      const before = await snapshot();
      const res = await h.post(COMPLETE, completionBody(token, overrides));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path, code }));
      expect(await snapshot()).toBe(before); // nothing created, the pending record untouched
      expect(h.hashCalls.count).toBe(0); // a rejected body never reaches the hasher
      // the token still works afterwards
      expect((await (await createHarness({ now: h.clock.now, mail: h.mail })).post(COMPLETE, completionBody(token))).status).toBe(201);
    });

    it("a password equal to the email's local part is weak_password (needs the email, so it is checked after the token) and does not consume the token or reach the hasher", async () => {
      const token = await requestLink(h);
      const res = await h.post(COMPLETE, completionBody(token, { password: "ahmed1234" })); // not equal: accepted by the schema
      expect(res.status).toBe(201);
      const second = await createHarness();
      const t2 = await requestLink(second, "abcdefg1@example.com");
      const before = await snapshot();
      const bad = await second.post(COMPLETE, completionBody(t2, { password: "ABCDEFG1" }));
      expect(bad.status).toBe(400);
      expect(bad.body.error.details).toEqual([{ path: "password", code: "weak_password", message: "Password does not meet the password policy" }]);
      expect(second.hashCalls.count).toBe(0);
      expect(await snapshot()).toBe(before);
      const phoneBad = await second.post(COMPLETE, completionBody(t2, { password: "201012345678" }));
      expect(phoneBad.body.error.details).toEqual([{ path: "password", code: "weak_password", message: "Password does not meet the password policy" }]);
    });

    it("a missing token or field is reported as required; the response never echoes a submitted value", async () => {
      const res = await h.post(COMPLETE, {});
      expect(res.status).toBe(400);
      const paths = (res.body.error.details as Array<{ path: string; code: string }>).filter((i) => i.code === "required").map((i) => i.path).sort();
      expect(paths).toEqual(["bio", "fullName", "gradeLevels", "password", "phone", "subjects", "token", "yearsOfExperience"]);
      const echo = await h.post(COMPLETE, completionBody("x", { phone: "BAD-PHONE-VALUE", role: "SECRET-ROLE" }));
      expect(JSON.stringify(echo.body)).not.toMatch(/BAD-PHONE-VALUE|SECRET-ROLE/);
    });
  });

  describe("AC-CMP-05 token errors", () => {
    it.each([
      ["a random 43-character string", "x".repeat(43)],
      ["a malformed string", "not a token!!"],
      ["a very long string", "a".repeat(10_000)],
    ])("%s → 400 VERIFICATION_TOKEN_INVALID: nothing created, nothing hashed", async (_label, token) => {
      await requestLink(h);
      const before = await snapshot();
      const res = await h.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect(h.hashCalls.count).toBe(0);
      expect(await snapshot()).toBe(before);
    });

    it("a superseded token → INVALID; the newest works", async () => {
      const first = await requestLink(h);
      h.clock.advance(61_000);
      const second = await requestLink(await createHarness({ now: h.clock.now, mail: h.mail }));
      expect((await h.post(COMPLETE, completionBody(first))).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await h.post(COMPLETE, completionBody(second))).status).toBe(201);
    });

    it("an expired token → 400 VERIFICATION_TOKEN_EXPIRED (boundary: valid 1 ms before expiry), nothing created, nothing hashed", async () => {
      const token = await requestLink(h);
      h.clock.set(new Date(CLOCK_START.getTime() + TTL_MS));
      const before = await snapshot();
      const res = await h.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
      expect(h.hashCalls.count).toBe(0);
      expect(await snapshot()).toBe(before);

      h.clock.set(new Date(CLOCK_START.getTime() + TTL_MS - 1));
      expect((await h.post(COMPLETE, completionBody(token))).status).toBe(201);
    });
  });

  it("AC-CMP-06 single use: after a success the token answers INVALID on verify-email and complete-registration, and creates nothing", async () => {
    const { token } = await registerFully(h);
    const after = await snapshot();
    const check = await h.post(VERIFY, { token });
    const again = await h.post(COMPLETE, completionBody(token, { fullName: "اسم آخر مختلف" }));
    expect(check.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect(await snapshot()).toBe(after);
  });

  describe("AC-CMP-07 concurrency", () => {
    it.each([2, 5, 8])("%i simultaneous completions with one token → exactly one 201; the rest 409 or 400 INVALID; one user, one profile", async (n) => {
      const token = await requestLink(h);
      const apps = await Promise.all(Array.from({ length: n }, () => createHarness({ now: h.clock.now, mail: h.mail })));
      const responses = await Promise.all(apps.map((a) => a.post(COMPLETE, completionBody(token))));

      expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
      for (const r of responses.filter((r) => r.status !== 201)) {
        expect([409, 400]).toContain(r.status);
        expect(["EMAIL_ALREADY_REGISTERED", "VERIFICATION_TOKEN_INVALID"]).toContain(r.body.error.code);
      }
      expect(await rawUsers()).toHaveLength(1);
      expect(await rawProfiles()).toHaveLength(1); // every loser's profile was compensated
      expect(await rawPending()).toHaveLength(0);
      expect(await teachersWithoutProfile()).toEqual([]);
    });

    it("repeated rounds never leave an orphan profile or a second user", async () => {
      for (let round = 0; round < 4; round++) {
        const token = await requestLink(h, `round${round}@example.com`);
        const apps = await Promise.all(Array.from({ length: 4 }, () => createHarness({ now: h.clock.now, mail: h.mail })));
        await Promise.all(apps.map((a) => a.post(COMPLETE, completionBody(token))));
      }
      expect(await User.countDocuments()).toBe(4);
      expect(await TeacherProfile.countDocuments()).toBe(4);
    });
  });

  describe("AC-CMP-08 an existing account is never touched or overwritten", () => {
    it.each(["pending_verification", "pending_approval", "approved", "rejected", "suspended"] as const)(
      "a %s user created after the request → completion answers INVALID, creates nothing, the user is byte-identical",
      async (status) => {
        const token = await requestLink(h);
        await createUser({ email: EMAIL, status });
        const before = await snapshot();
        const res = await h.post(COMPLETE, completionBody(token, { password: "TakeOver-Attempt-9" }));
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
        expect(await snapshot()).toBe(before);
        expect(h.hashCalls.count).toBe(0);
      },
    );

    it("a legacy document (no schemaVersion), even mixed-case, makes the token useless and stays byte-identical", async () => {
      const token = await requestLink(h);
      await mongoose.connection.collection("users").insertOne({ _id: new Types.ObjectId(), email: "Ahmed@Example.com", name: "قديم" });
      const before = await snapshot();
      const res = await h.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(400);
      expect(await snapshot()).toBe(before);
    });

    it("the race where the unique index decides: a duplicate-key error → compensation runs, 409, no extra profile", async () => {
      const token = await requestLink(h);
      let deleted = 0;
      const racing: RegistrationRepository = {
        ...mongoRegistrationRepository,
        insertUser: async () => {
          throw Object.assign(new Error('E11000 duplicate key error ... dup key: { email: "ahmed@example.com" }'), { code: 11000 });
        },
        deleteProfileByUserId: async (userId) => {
          deleted += 1;
          await mongoRegistrationRepository.deleteProfileByUserId(userId);
        },
      };
      const logs = captureLogs();
      const harness = await createHarness({ repository: racing, sleep: async () => undefined, now: h.clock.now });
      const res = await harness.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
      expect(deleted).toBe(1);
      expect(await rawProfiles()).toHaveLength(0);
      expect(logs.all()).not.toContain(EMAIL);
    });
  });

  describe("AC-CMP-09 failure handling without transactions (§2.9) — the token stays valid for a retry", () => {
    const retry = async (token: string) => (await createHarness({ now: h.clock.now, mail: h.mail })).post(COMPLETE, completionBody(token));
    const faulty = (overrides: Partial<RegistrationRepository>) => ({ ...mongoRegistrationRepository, ...overrides }) as RegistrationRepository;
    const build = (overrides: Partial<RegistrationRepository>, pending?: PendingRegistrationRepository) =>
      createHarness({ repository: faulty(overrides), sleep: async () => undefined, now: h.clock.now, ...(pending ? { pendingRepository: pending } : {}) });

    it("(a) the profile insert fails → 500, no profile, no user; the SAME token then completes", async () => {
      const token = await requestLink(h);
      const failing = await build({
        insertProfile: async () => {
          throw new Error("simulated profile failure");
        },
      });
      const res = await failing.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" } });
      expect(await rawUsers()).toHaveLength(0);
      expect(await rawProfiles()).toHaveLength(0);
      expect(await rawPending()).toHaveLength(1);
      expect((await retry(token)).status).toBe(201);
    });

    it("(b) the user insert fails for a non-duplicate reason → compensation runs, 500, nothing remains; the SAME token then completes", async () => {
      const token = await requestLink(h);
      let deleted = 0;
      const failing = await build({
        insertUser: async () => {
          throw new Error("simulated user failure");
        },
        deleteProfileByUserId: async (userId) => {
          deleted += 1;
          await mongoRegistrationRepository.deleteProfileByUserId(userId);
        },
      });
      const res = await failing.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(500);
      expect(deleted).toBe(1);
      expect(await rawUsers()).toHaveLength(0);
      expect(await rawProfiles()).toHaveLength(0);
      expect(await rawPending()).toHaveLength(1);
      expect(await teachersWithoutProfile()).toEqual([]);
      expect((await retry(token)).status).toBe(201);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("(c) the compensating delete fails all three times → still 500, ONE compensation event with ids only, an orphan profile; the SAME token then completes", async () => {
      const logs = captureLogs();
      const token = await requestLink(h);
      const pauses: number[] = [];
      let attempts = 0;
      const failing = await createHarness({
        repository: faulty({
          insertUser: async () => {
            throw new Error("simulated user failure");
          },
          deleteProfileByUserId: async () => {
            attempts += 1;
            throw new Error("simulated delete failure");
          },
        }),
        sleep: async (ms) => void pauses.push(ms),
        now: h.clock.now,
      });
      const body = completionBody(token, { fullName: "اسم سري جدا", phone: "+201098765432", password: "TopSecretPw-7788" });
      const res = await failing.post(COMPLETE, body);

      expect(res.status).toBe(500);
      expect(attempts).toBe(3);
      expect(pauses).toEqual([100, 100]);
      expect(await rawUsers()).toHaveLength(0);
      const orphans = await rawProfiles();
      expect(orphans).toHaveLength(1);

      const events = logs.lines().filter((line) => line.includes("auth.register.compensation_failed"));
      expect(events).toHaveLength(1);
      expect(events[0]).toContain(`profileId=${String(orphans[0]?._id)}`);
      expect(events[0]).toContain(`userId=${String(orphans[0]?.userId)}`);
      for (const secret of [EMAIL, "اسم سري جدا", "+201098765432", "TopSecretPw-7788", token]) expect(logs.all()).not.toContain(secret);
      expect(logs.all()).not.toMatch(/[A-Za-z0-9_-]{43}/);

      expect(await teachersWithoutProfile()).toEqual([]);
      expect((await retry(token)).status).toBe(201); // a fresh user id and profile; the orphan blocks nothing
      expect(await rawUsers()).toHaveLength(1);
    });

    it("(e) deleting the pending record fails after the user was created → still 201; the token is then INVALID and no second user can appear", async () => {
      const token = await requestLink(h);
      const logs = captureLogs();
      const failing = await build({}, {
        ...mongoPendingRegistrationRepository,
        deleteByTokenHash: async () => {
          throw new Error("simulated cleanup failure");
        },
      });
      const res = await failing.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(201);
      expect(logs.lines().some((line) => line.includes("auth.register.pending_cleanup_failed"))).toBe(true);
      expect(await rawPending()).toHaveLength(1); // the harmless leftover
      const again = await retry(token);
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect((await (await createHarness({ now: h.clock.now })).post(VERIFY, { token })).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
      expect(await rawUsers()).toHaveLength(1);
      expect(await rawProfiles()).toHaveLength(1);
    });

    it("compensation only deletes the profile of THIS request, never another teacher's", async () => {
      const bystander = await createUser({ email: "bystander@example.com" });
      await createTeacherProfile(bystander._id);
      const token = await requestLink(h);
      const failing = await build({
        insertUser: async () => {
          throw new Error("simulated user failure");
        },
      });
      await failing.post(COMPLETE, completionBody(token));
      expect(await TeacherProfile.countDocuments({ userId: bystander._id })).toBe(1);
    });

    it("an unexpected failure is logged by class name only and never reaches the client", async () => {
      const token = await requestLink(h);
      const logs = captureLogs();
      const failing = await build({
        insertProfile: async () => {
          throw new Error("secret detail: mongodb://admin:hunter2@host/db");
        },
      });
      const res = await failing.post(COMPLETE, completionBody(token));
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain("hunter2");
      expect(logs.all()).not.toContain("hunter2");
    });
  });

  describe("AC-CMP-10 transport rules", () => {
    it.each([
      ["text/plain", "text/plain"],
      ["form-urlencoded", "application/x-www-form-urlencoded"],
    ])("Content-Type %s → 415", async (_label, contentType) => {
      expect((await request(h.app).post(COMPLETE).set("Origin", ORIGIN).set("Content-Type", contentType).send("a=b")).status).toBe(415);
    });

    it("foreign Origin 403, malformed JSON 400, a body over 16 KB 413, GET 404 — nothing created", async () => {
      const token = await requestLink(h);
      const before = await snapshot();
      expect((await request(h.app).post(COMPLETE).set("Origin", "http://evil.example").send(completionBody(token))).status).toBe(403);
      expect((await request(h.app).post(COMPLETE).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).body.error.code).toBe("INVALID_JSON");
      const big = await h.post(COMPLETE, completionBody(token, { bio: "ا".repeat(20_000) }));
      expect(big.status).toBe(413);
      expect((await request(h.app).get(COMPLETE).set("Origin", ORIGIN)).status).toBe(404);
      expect(await snapshot()).toBe(before);
    });

    it("the 21st request from one IP within an hour → 429", async () => {
      for (let i = 0; i < 20; i++) expect((await h.post(COMPLETE, {})).status).toBe(400);
      const res = await h.post(COMPLETE, {});
      expect(res.status).toBe(429);
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
    });
  });

  it("AC-CMP-11: a whole flow prints no password, token, link, address, name or cookie anywhere", async () => {
    const logs = captureLogs();
    const token = await requestLink(h);
    await h.post(VERIFY, { token });
    const res = await h.post(COMPLETE, completionBody(token, { password: "FlowPassw0rd-55" }));
    expect(res.status).toBe(201);
    for (const secret of ["FlowPassw0rd-55", EMAIL, "أحمد محمود علي", "+201012345678", token, "verify-email?token", "alnajah_sid"]) {
      expect(logs.all()).not.toContain(secret);
    }
    expect(res.headers["set-cookie"]).toBeUndefined();
  });
});

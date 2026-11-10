import { createHash } from "node:crypto";

import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { env } from "../src/config/env.js";
import { Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "../src/modules/auth/registration.repository.js";
import { CLOCK_START, createTeacherProfile, createUser } from "./helpers/auth-fixtures.js";
import {
  ORIGIN,
  REGISTER,
  captureLogs,
  createHarness,
  rawProfiles,
  rawUsers,
  snapshot,
  teachersWithoutProfile,
  tokenFromEmail,
  validBody,
  type Harness,
} from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

describe.skipIf(!reachable)("POST /api/v1/auth/teacher/register (T-8, §4.1, AC-REG-*)", () => {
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

  describe("AC-REG-01 success", () => {
    it("201 with the contract body, no Set-Cookie, no-store, and nothing sensitive", async () => {
      const res = await h.post(REGISTER, validBody());

      expect(res.status).toBe(201);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.body).toEqual({
        success: true,
        data: {
          user: {
            id: expect.stringMatching(/^[0-9a-f]{24}$/),
            fullName: "أحمد محمود علي",
            email: "ahmed@example.com",
            phone: "+201012345678",
            role: "teacher",
            status: "pending_verification",
            emailVerified: false,
            createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
            lastLoginAt: null,
            teacherProfile: {
              subjects: ["الرياضيات", "الفيزياء"],
              gradeLevels: ["grade_10", "grade_11", "grade_12"],
              yearsOfExperience: 8,
              bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
            },
          },
        },
        message: "Registration successful. Please check your email to verify your account.",
      });
      const body = JSON.stringify(res.body);
      expect(body).not.toMatch(/passwordHash|\$argon2|emailVerification|tokenHash|"_id"|schemaVersion|statusReason|Passw0rd/);
    });

    it("stores one user and one profile linked by userId, and hands one email to the mailer", async () => {
      const res = await h.post(REGISTER, validBody());
      const users = await rawUsers();
      const profiles = await rawProfiles();

      expect(users).toHaveLength(1);
      expect(profiles).toHaveLength(1);
      expect(String(users[0]?._id)).toBe(res.body.data.user.id);
      expect(String(profiles[0]?.userId)).toBe(res.body.data.user.id);
      expect(users[0]).toMatchObject({ role: "teacher", status: "pending_verification", schemaVersion: 1, emailVerifiedAt: null, lastLoginAt: null });
      expect(profiles[0]).toMatchObject({ schemaVersion: 1, yearsOfExperience: 8 });
      expect(h.mail.outbox).toHaveLength(1);
      expect(await teachersWithoutProfile()).toEqual([]);
    });

    it("never creates a session, whatever the request carries", async () => {
      const res = await h.post(REGISTER, validBody()).set("Cookie", `${env.SESSION_COOKIE_NAME}=${"A".repeat(43)}`);
      expect(res.status).toBe(201);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(await Session.countDocuments()).toBe(0);
    });

    it("the email goes to the normalised address, links to the Frontend page, and carries the configured lifetime", async () => {
      await h.post(REGISTER, validBody({ email: "  Ahmed@Example.COM " }));
      const [sent] = h.mail.outbox;
      expect(sent?.to).toBe("ahmed@example.com");
      expect(sent?.fullName).toBe("أحمد محمود علي");
      expect(sent?.expiresInHours).toBe(env.EMAIL_VERIFICATION_TTL_HOURS);
      const url = new URL(sent?.verificationUrl as string);
      expect(url.origin).toBe(env.FRONTEND_URL);
      expect(url.pathname).toBe("/verify-email");
      expect(h.mail.rendered[0]?.html).toContain('lang="ar" dir="rtl"');
      expect(h.mail.rendered[0]?.subject).not.toContain(tokenFromEmail(h.mail));
    });
  });

  describe("AC-REG-02 password storage", () => {
    it("is an Argon2id string without the plaintext, and the same password hashes differently each time", async () => {
      await h.post(REGISTER, validBody({ email: "a@example.com" }));
      await h.post(REGISTER, validBody({ email: "b@example.com" }));
      const hashes = (await User.find().select("+passwordHash").lean()).map((u) => u.passwordHash);

      expect(hashes).toHaveLength(2);
      for (const hash of hashes) {
        expect(hash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
        expect(hash).not.toContain("Passw0rd-x1");
      }
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    it("the plaintext password is stored nowhere in the database", async () => {
      await h.post(REGISTER, validBody({ password: "UniquePlain-Pw-91" }));
      const everything = JSON.stringify([await rawUsers(), await rawProfiles()]);
      expect(everything).not.toContain("UniquePlain-Pw-91");
    });

    it("passwordChangedAt is set at creation and not after the session clock", async () => {
      await h.post(REGISTER, validBody());
      const [user] = await rawUsers();
      expect(user?.passwordChangedAt).toEqual(CLOCK_START);
      expect(user?.createdAt).toEqual(CLOCK_START);
    });
  });

  describe("AC-REG-03 normalisation (stored values)", () => {
    it("lower-cases the email, collapses whitespace, de-duplicates subjects and grade levels", async () => {
      await h.post(
        REGISTER,
        validBody({
          email: "  Ahmed@Example.COM ",
          fullName: "  أحمد   محمود \t علي ",
          subjects: ["Math", "math ", "  الفيزياء", "الفيزياء"],
          gradeLevels: ["grade_1", "grade_1", "university"],
        }),
      );
      const [user] = await rawUsers();
      const [profile] = await rawProfiles();
      expect(user).toMatchObject({ email: "ahmed@example.com", fullName: "أحمد محمود علي" });
      expect(profile?.subjects).toEqual(["Math", "الفيزياء"]);
      expect(profile?.gradeLevels).toEqual(["grade_1", "university"]);
    });
  });

  describe("AC-REG-04 duplicate email: any status, any case, legacy documents", () => {
    it.each(["pending_verification", "pending_approval", "approved", "rejected", "suspended"] as const)(
      "an existing %s account → 409, nothing created, the existing document byte-identical",
      async (status) => {
        await createUser({ email: "taken@example.com", status });
        const before = await snapshot();

        for (const email of ["taken@example.com", "TAKEN@Example.com", " Taken@example.COM  "]) {
          const res = await h.post(REGISTER, validBody({ email }));
          expect(res.status, email).toBe(409);
          expect(res.body).toEqual({ success: false, error: { code: "EMAIL_ALREADY_REGISTERED", message: "An account with this email already exists" } });
        }
        expect(await snapshot()).toBe(before);
        expect(h.mail.outbox).toHaveLength(0);
      },
    );

    it("a legacy document (no schemaVersion), even with a mixed-case email, blocks the address and stays byte-identical", async () => {
      await mongoose.connection.collection("users").insertMany([
        { _id: new Types.ObjectId(), email: "legacy@example.com", name: "قديم", pwd: "x" },
        { _id: new Types.ObjectId(), email: "Old.Mixed@Example.com", name: "قديم 2" },
      ]);
      const before = await snapshot();
      for (const email of ["legacy@example.com", "old.mixed@example.com"]) {
        const res = await h.post(REGISTER, validBody({ email }));
        expect(res.status, email).toBe(409);
      }
      expect(await snapshot()).toBe(before);
    });

    it("the 409 body is identical whatever the existing account's status (no status leak)", async () => {
      await createUser({ email: "a@example.com", status: "approved" });
      await createUser({ email: "b@example.com", status: "suspended" });
      const a = await h.post(REGISTER, validBody({ email: "a@example.com" }));
      const b = await h.post(REGISTER, validBody({ email: "b@example.com" }));
      expect(a.body).toEqual(b.body);
      expect(a.status).toBe(b.status);
    });
  });

  describe("AC-REG-05 duplicate under concurrency", () => {
    // At most 5 per test: the IP limit of §2.10 is 5 registrations per hour per app instance.
    it.each([2, 4, 5])("%i simultaneous registrations with one new email → exactly one 201, the rest 409, one user, one profile", async (n) => {
      const results = await Promise.all(Array.from({ length: n }, () => h.post(REGISTER, validBody({ email: `race${n}@example.com` }))));
      const statuses = results.map((r) => r.status).sort();

      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(n - 1);
      expect(await User.countDocuments({ email: `race${n}@example.com` })).toBe(1);
      expect(await TeacherProfile.countDocuments()).toBe(1); // every loser's profile was compensated
      expect(await teachersWithoutProfile()).toEqual([]);
      expect(h.mail.outbox).toHaveLength(1);
    });

    it("repeated rounds never leave an orphan profile or a second user", async () => {
      for (let round = 0; round < 5; round++) {
        const fresh = await createHarness(); // a new app per round: its IP limit starts empty
        await Promise.all(Array.from({ length: 4 }, () => fresh.post(REGISTER, validBody({ email: `round${round}@example.com` }))));
      }
      expect(await User.countDocuments()).toBe(5);
      expect(await TeacherProfile.countDocuments()).toBe(5);
    });
  });

  describe("AC-REG-06 / 06b: an unverified account is never overwritten (D-16)", () => {
    it("re-registering the same email with another password, name and profile → 409 and the first account is byte-identical", async () => {
      await h.post(REGISTER, validBody({ password: "FirstPassw0rd-1", fullName: "الأول الأول", bio: "نبذة الأول عن الخبرة في التدريس والمناهج." }));
      const before = await snapshot();
      const firstToken = tokenFromEmail(h.mail);

      const again = await h.post(
        REGISTER,
        validBody({ password: "SecondPassw0rd-2", fullName: "الثاني الثاني", subjects: ["الكيمياء"], gradeLevels: ["grade_1"], yearsOfExperience: 1, bio: "نبذة الثاني عن الخبرة في التدريس والمناهج." }),
      );

      expect(again.status).toBe(409);
      expect(await snapshot()).toBe(before);
      expect(await User.countDocuments()).toBe(1);
      expect(await TeacherProfile.countDocuments()).toBe(1);
      expect(h.mail.outbox).toHaveLength(1); // no second email, hence no second token
      // 06b: the token issued to the first registration still verifies it
      const verified = await h.post("/api/v1/auth/verify-email", { token: firstToken });
      expect(verified.status).toBe(200);
      expect(verified.body.data).toEqual({ email: "ahmed@example.com", role: "teacher", status: "pending_approval" });
    });

    it("the stored credentials are the FIRST registration's (the second password was never stored)", async () => {
      const hasher = await (await import("./helpers/auth-api.js")).realHasher();
      await h.post(REGISTER, validBody({ password: "FirstPassw0rd-1" }));
      await h.post(REGISTER, validBody({ password: "SecondPassw0rd-2" }));
      const [user] = await User.find().select("+passwordHash").lean();
      expect(await hasher.verify(user?.passwordHash as string, "FirstPassw0rd-1")).toBe(true);
      expect(await hasher.verify(user?.passwordHash as string, "SecondPassw0rd-2")).toBe(false);
    });
  });

  describe("AC-REG-07 / 08: validation at the HTTP level creates nothing", () => {
    it.each<[string, Record<string, unknown>, string, string]>([
      ["fullName one word", { fullName: "أحمد" }, "fullName", "invalid_format"],
      ["fullName 2 chars", { fullName: "أب" }, "fullName", "too_short"],
      ["email not an email", { email: "not-an-email" }, "email", "invalid_email"],
      ["phone without +", { phone: "0101234567" }, "phone", "invalid_phone"],
      ["password short", { password: "short1" }, "password", "too_short"],
      ["password letters only", { password: "allletters" }, "password", "weak_password"],
      ["password 129", { password: "a1".repeat(64) + "b" }, "password", "too_long"],
      ["subjects empty", { subjects: [] }, "subjects", "too_few_items"],
      ["subjects 11", { subjects: Array.from({ length: 11 }, (_v, i) => `مادة ${i + 1}`) }, "subjects", "too_many_items"],
      ["grade_13", { gradeLevels: ["grade_13"] }, "gradeLevels.0", "invalid_enum"],
      ["years -1", { yearsOfExperience: -1 }, "yearsOfExperience", "out_of_range"],
      ["years 61", { yearsOfExperience: 61 }, "yearsOfExperience", "out_of_range"],
      ["years '5'", { yearsOfExperience: "5" }, "yearsOfExperience", "invalid_type"],
      ["years 2.5", { yearsOfExperience: 2.5 }, "yearsOfExperience", "invalid_type"],
      ["bio 19", { bio: "ا".repeat(19) }, "bio", "too_short"],
      ["bio 501", { bio: "ا".repeat(501) }, "bio", "too_long"],
      ["role admin (AC-REG-08)", { role: "admin" }, "role", "unrecognized_key"],
      ["status approved (AC-REG-08)", { status: "approved" }, "status", "unrecognized_key"],
    ])("%s → 400 VALIDATION_ERROR (%s %s)", async (_label, overrides, path, code) => {
      const res = await h.post(REGISTER, validBody(overrides));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details).toContainEqual(expect.objectContaining({ path, code }));
      expect(await User.countDocuments()).toBe(0);
      expect(await TeacherProfile.countDocuments()).toBe(0);
      expect(h.mail.outbox).toHaveLength(0);
      expect(h.hashCalls.count).toBe(0); // a rejected body never reaches the hasher
    });

    it("a missing field is reported as required; an empty body lists every field", async () => {
      const res = await h.post(REGISTER, {});
      expect(res.status).toBe(400);
      const paths = (res.body.error.details as Array<{ path: string; code: string }>).filter((i) => i.code === "required").map((i) => i.path).sort();
      expect(paths).toEqual(["bio", "email", "fullName", "gradeLevels", "password", "phone", "subjects", "yearsOfExperience"]);
    });

    it("the response never echoes a submitted value", async () => {
      const res = await h.post(REGISTER, validBody({ email: "BAD-EMAIL-VALUE", phone: "BAD-PHONE-VALUE", role: "SECRET-ROLE" }));
      expect(JSON.stringify(res.body)).not.toMatch(/BAD-EMAIL-VALUE|BAD-PHONE-VALUE|SECRET-ROLE/);
    });

    it("the role of a created account is always teacher, whatever else is sent", async () => {
      const res = await h.post(REGISTER, validBody());
      expect(res.body.data.user.role).toBe("teacher");
      expect((await rawUsers())[0]?.role).toBe("teacher");
    });
  });

  describe("AC-REG-09 transport rules", () => {
    it.each([
      ["text/plain", "text/plain"],
      ["form-urlencoded", "application/x-www-form-urlencoded"],
      ["multipart", "multipart/form-data; boundary=x"],
    ])("Content-Type %s → 415 and nothing is created", async (_label, contentType) => {
      const res = await request(h.app).post(REGISTER).set("Origin", ORIGIN).set("Content-Type", contentType).send("a=b");
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
      expect(await User.countDocuments()).toBe(0);
    });

    it("a missing Content-Type → 415", async () => {
      const res = await request(h.app).post(REGISTER).set("Origin", ORIGIN);
      expect(res.status).toBe(415);
    });

    it("a foreign Origin → 403 ORIGIN_NOT_ALLOWED with no side effects (also without a cookie)", async () => {
      const res = await request(h.app).post(REGISTER).set("Origin", "http://evil.example").send(validBody());
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(await User.countDocuments()).toBe(0);
      expect(h.mail.outbox).toHaveLength(0);
    });

    it("malformed JSON → 400 INVALID_JSON", async () => {
      const res = await request(h.app).post(REGISTER).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{not json");
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("INVALID_JSON");
    });

    it("a body over 16 KB → 413 PAYLOAD_TOO_LARGE", async () => {
      const res = await h.post(REGISTER, validBody({ bio: "ا".repeat(20_000) }));
      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    });

    it("the 6th registration from one IP within an hour → 429 with retryAfterSeconds and Retry-After", async () => {
      for (let i = 0; i < 5; i++) expect((await h.post(REGISTER, {})).status).toBe(400); // counted on arrival, even when invalid
      const res = await h.post(REGISTER, validBody());
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe("RATE_LIMITED");
      expect(res.body.error.details.retryAfterSeconds).toBeGreaterThan(0);
      expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
      expect(await User.countDocuments()).toBe(0);
    });

    it("GET on the registration path does not exist (§2.11.3 S-4)", async () => {
      const res = await request(h.app).get(REGISTER).set("Origin", ORIGIN);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("NOT_FOUND");
    });
  });

  describe("AC-REG-10 failure handling without transactions (§2.9)", () => {
    const fault = (overrides: Partial<RegistrationRepository>): Partial<RegistrationRepository> => ({ ...mongoRegistrationRepository, ...overrides });
    const build = async (overrides: Partial<RegistrationRepository>) =>
      createHarness({ repository: fault(overrides) as RegistrationRepository, sleep: async () => undefined });

    it("(a) the profile insert fails → 500, no profile, no user, no email", async () => {
      const failing = await build({
        insertProfile: async () => {
          throw new Error("simulated profile failure");
        },
      });
      const res = await failing.post(REGISTER, validBody());
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" } });
      expect(await User.countDocuments()).toBe(0);
      expect(await TeacherProfile.countDocuments()).toBe(0);
      expect(failing.mail.outbox).toHaveLength(0);
    });

    it("(b) the user insert fails for a non-duplicate reason → the compensating delete runs, 500, nothing remains", async () => {
      const deleted: string[] = [];
      const failing = await build({
        insertUser: async () => {
          throw new Error("simulated user failure");
        },
        deleteProfileByUserId: async (userId) => {
          deleted.push(userId.toString());
          await mongoRegistrationRepository.deleteProfileByUserId(userId);
        },
      });
      const res = await failing.post(REGISTER, validBody());
      expect(res.status).toBe(500);
      expect(deleted).toHaveLength(1);
      expect(await User.countDocuments()).toBe(0);
      expect(await TeacherProfile.countDocuments()).toBe(0);
      expect(failing.mail.outbox).toHaveLength(0);
      expect(await teachersWithoutProfile()).toEqual([]);
    });

    it("(c) the compensating delete fails all three times → still 500, ONE compensation event with ids only, an orphan profile, and the same email can register again", async () => {
      const logs = captureLogs();
      const pauses: number[] = [];
      let attempts = 0;
      const failing = await createHarness({
        repository: fault({
          insertUser: async () => {
            throw new Error("simulated user failure");
          },
          deleteProfileByUserId: async () => {
            attempts += 1;
            throw new Error("simulated delete failure");
          },
        }) as RegistrationRepository,
        sleep: async (ms) => void pauses.push(ms),
      });

      const body = validBody({ email: "orphan@example.com", fullName: "اسم سري جدا", phone: "+201098765432", password: "TopSecretPw-7788" });
      const res = await failing.post(REGISTER, body);

      expect(res.status).toBe(500); // the ORIGINAL outcome, never turned into another response
      expect(attempts).toBe(3);
      expect(pauses).toEqual([100, 100]); // first try plus two more, 100 ms apart
      expect(await User.countDocuments()).toBe(0);
      const orphans = await rawProfiles();
      expect(orphans).toHaveLength(1);

      const events = logs.lines().filter((line) => line.includes("auth.register.compensation_failed"));
      expect(events).toHaveLength(1);
      const [userIdText] = /userId=([0-9a-f]{24})/.exec(events[0] as string)?.slice(1) ?? [];
      expect(events[0]).toContain(`profileId=${String(orphans[0]?._id)}`);
      expect(userIdText).toBe(String(orphans[0]?.userId));
      const everything = logs.all();
      for (const secret of ["orphan@example.com", "اسم سري جدا", "+201098765432", "TopSecretPw-7788"]) expect(everything).not.toContain(secret);
      expect(everything).not.toMatch(/[A-Za-z0-9_-]{43}/); // no token-shaped string

      // I-1 holds (no user at all), and the address is free: the orphan does not block it
      expect(await teachersWithoutProfile()).toEqual([]);
      const again = await h.post(REGISTER, body);
      expect(again.status).toBe(201);
      expect(await User.countDocuments()).toBe(1);
    });

    it("(d) a duplicate-key error on the user insert (a race) → the compensating delete runs, 409, no extra profile", async () => {
      let deleted = 0;
      const racing = await build({
        insertUser: async () => {
          throw Object.assign(new Error("E11000 duplicate key error collection: x index: email_1 dup key: { email: \"secret@example.com\" }"), { code: 11000 });
        },
        deleteProfileByUserId: async (userId) => {
          deleted += 1;
          await mongoRegistrationRepository.deleteProfileByUserId(userId);
        },
      });
      const logs = captureLogs();
      const res = await racing.post(REGISTER, validBody({ email: "secret@example.com" }));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
      expect(deleted).toBe(1);
      expect(await TeacherProfile.countDocuments()).toBe(0);
      expect(logs.all()).not.toContain("secret@example.com"); // the driver's message echoes the email; it is never logged
    });

    it("compensation only deletes the profile of THIS request, never another teacher's", async () => {
      const bystander = await createUser({ email: "bystander@example.com" });
      await createTeacherProfile(bystander._id);
      const failing = await build({
        insertUser: async () => {
          throw new Error("simulated user failure");
        },
      });
      await failing.post(REGISTER, validBody());
      expect(await TeacherProfile.countDocuments({ userId: bystander._id })).toBe(1);
    });

    it("an unexpected failure is logged by name only and never reaches the client", async () => {
      const logs = captureLogs();
      const failing = await build({
        insertProfile: async () => {
          throw new Error("secret detail: mongodb://admin:hunter2@host/db");
        },
      });
      const res = await failing.post(REGISTER, validBody());
      expect(res.status).toBe(500);
      expect(JSON.stringify(res.body)).not.toContain("hunter2");
      expect(logs.all()).not.toContain("hunter2");
    });
  });

  describe("AC-REG-11 mail failure", () => {
    it("the mailer throws → still 201, the account exists, the failure is logged without the token or the address", async () => {
      const logs = captureLogs();
      h.mail.failWith = new Error("provider down for ahmed@example.com");
      const res = await h.post(REGISTER, validBody());

      expect(res.status).toBe(201);
      expect(await User.countDocuments()).toBe(1);
      const warnings = logs.lines().filter((line) => line.includes("auth.register.email_failed"));
      expect(warnings).toHaveLength(1);
      expect(logs.all()).not.toContain("ahmed@example.com");
      expect(logs.all()).not.toMatch(/[A-Za-z0-9_-]{43}/);
    });

    it("the user can recover by resending once the provider is back", async () => {
      h.mail.failWith = new Error("down");
      await h.post(REGISTER, validBody());
      h.mail.failWith = null;
      h.clock.advance(61_000);
      const resend = await h.post("/api/v1/auth/resend-verification", { email: "ahmed@example.com" });
      expect(resend.status).toBe(200);
      await vi.waitFor(() => expect(h.mail.outbox).toHaveLength(1));
    });
  });

  describe("AC-VER-05 / AC-SEC-01 token storage and secrecy", () => {
    it("stores the SHA-256 of the emailed token, never the token; the expiry follows the configured lifetime", async () => {
      await h.post(REGISTER, validBody());
      const token = tokenFromEmail(h.mail);
      const [user] = await User.find().select("+emailVerification.tokenHash").lean();

      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(user?.emailVerification.tokenHash).toBe(sha256(token));
      expect(user?.emailVerification.tokenHash).not.toBe(token);
      expect(JSON.stringify(await rawUsers())).not.toContain(token);
      expect(user?.emailVerification.expiresAt).toEqual(new Date(CLOCK_START.getTime() + env.EMAIL_VERIFICATION_TTL_HOURS * 3_600_000));
      expect(user?.emailVerification.sendCount).toBe(1);
      expect(user?.emailVerification.lastSentAt).toEqual(CLOCK_START);
    });

    it("two registrations get different tokens", async () => {
      await h.post(REGISTER, validBody({ email: "a@example.com" }));
      await h.post(REGISTER, validBody({ email: "b@example.com" }));
      expect(tokenFromEmail(h.mail, 0)).not.toBe(tokenFromEmail(h.mail, 1));
    });

    it("a full flow prints no password, address, name, token or link anywhere", async () => {
      const logs = captureLogs();
      await h.post(REGISTER, validBody({ password: "FlowPassw0rd-55" }));
      const token = tokenFromEmail(h.mail);
      await h.post("/api/v1/auth/verify-email", { token });
      await h.post("/api/v1/auth/verify-email", { token });
      h.clock.advance(61_000);
      await h.post("/api/v1/auth/resend-verification", { email: "ahmed@example.com" });

      const everything = logs.all();
      for (const secret of ["FlowPassw0rd-55", "ahmed@example.com", "أحمد محمود علي", token, "verify-email?token"]) expect(everything).not.toContain(secret);
    });

    it("the response never contains the token or its hash", async () => {
      const res = await h.post(REGISTER, validBody());
      const token = tokenFromEmail(h.mail);
      expect(JSON.stringify(res.body)).not.toContain(token);
      expect(JSON.stringify(res.body)).not.toContain(sha256(token));
      expect(JSON.stringify(res.headers)).not.toContain(token);
    });
  });
});

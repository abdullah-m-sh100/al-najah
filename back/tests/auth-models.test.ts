import mongoose, { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AUTH_INDEXES, SESSION_INDEXES, TEACHER_PROFILE_INDEXES, USER_INDEXES } from "../src/modules/auth/auth-indexes.js";
import { COLLECTIONS, GRADE_LEVELS, SCHEMA_VERSION } from "../src/modules/auth/auth.constants.js";
import { USER_DIRECTORY_INDEXES } from "../src/modules/auth/user-directory-indexes.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { describeIndexMismatch } from "../src/maintenance/index-management.js";
import { REQUIRED_USER_INDEXES } from "../src/maintenance/users-schema-spec.js";
import { createUser, createTeacherProfile, FAKE_PASSWORD_HASH } from "./helpers/auth-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();

describe("T-5: static design", () => {
  it("collection names are explicit (§6)", () => {
    expect(User.collection.name).toBe("users");
    expect(TeacherProfile.collection.name).toBe("teacherProfiles");
    expect(Session.collection.name).toBe("sessions");
    expect(PendingRegistration.collection.name).toBe("pendingRegistrations");
    expect(COLLECTIONS).toEqual({ users: "users", teacherProfiles: "teacherProfiles", sessions: "sessions", pendingRegistrations: "pendingRegistrations", studentProfiles: "studentProfiles" });
  });

  it("the index list equals the one the inspection tooling compares against (one source of truth)", () => {
    expect(REQUIRED_USER_INDEXES.map((i) => ({ name: i.name, key: i.key, unique: i.unique, partial: i.partialFilterExpression }))).toEqual(
      USER_INDEXES.map((i) => ({ name: i.name, key: i.key, unique: Boolean(i.unique), partial: i.partialFilterExpression })),
    );
  });

  it("the schemas declare exactly the indexes of §6.1-§6.3", () => {
    const declared = (model: typeof User | typeof Session | typeof TeacherProfile) =>
      model.schema.indexes().map(([fields, options]) => ({ fields, name: options.name, unique: Boolean(options.unique), ttl: options.expireAfterSeconds }));
    // The Sprint 1 indexes, then the three Sprint 4.5 P1 directory indexes (a separate, owner-approved `--scope directory`).
    expect(declared(User)).toEqual([...USER_INDEXES, ...USER_DIRECTORY_INDEXES].map((i) => ({ fields: i.key, name: i.name, unique: Boolean(i.unique), ttl: undefined })));
    expect(declared(TeacherProfile)).toEqual(TEACHER_PROFILE_INDEXES.map((i) => ({ fields: i.key, name: i.name, unique: true, ttl: undefined })));
    expect(declared(Session)).toEqual(SESSION_INDEXES.map((i) => ({ fields: i.key, name: i.name, unique: Boolean(i.unique), ttl: i.expireAfterSeconds })));
    expect(SESSION_INDEXES.find((i) => i.name === "expiresAt_1")?.expireAfterSeconds).toBe(86_400);
  });

  it("sensitive paths are select:false", () => {
    expect(User.schema.path("passwordHash").options.select).toBe(false);
    expect(User.schema.path("emailVerification.tokenHash").options.select).toBe(false);
    expect(Session.schema.path("tokenHash").options.select).toBe(false);
  });

  it("role is immutable and schemaVersion defaults to 1", () => {
    expect(User.schema.path("role").options.immutable).toBe(true);
    expect(User.schema.path("schemaVersion").options.default).toBe(SCHEMA_VERSION);
    expect(TeacherProfile.schema.path("schemaVersion").options.default).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(1);
  });

  it("no JWT, token or password plaintext fields exist on any model", () => {
    for (const model of [User, TeacherProfile, Session]) {
      const paths = Object.keys(model.schema.paths);
      expect(paths.filter((p) => /jwt|refresh|plain|^password$|^token$/i.test(p)), model.modelName).toEqual([]);
    }
  });
});

describe.skipIf(!reachable)("T-5 on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    // autoIndex is on under NODE_ENV=test: wait for the indexes to exist.
    await Promise.all([User.init(), TeacherProfile.init(), Session.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("the test database is alnajah_test", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
  });

  it("AC-DB-03 (models): the indexes built are exactly the contract's, with the contract's options", async () => {
    for (const { collection, indexes } of AUTH_INDEXES) {
      const existing = (await mongoose.connection.collection(collection).indexes()) as Array<Parameters<typeof describeIndexMismatch>[0]>;
      for (const spec of indexes) {
        const found = existing.find((index) => index.name === spec.name);
        expect(found, `${collection}.${spec.name}`).toBeDefined();
        expect(describeIndexMismatch(found as never, spec), `${collection}.${spec.name}`).toBeNull();
      }
      // Under NODE_ENV=test Mongoose also builds the Sprint 4.5 P1 directory indexes of `users` (not part of the auth scope).
      const extra = collection === COLLECTIONS.users ? USER_DIRECTORY_INDEXES.map((i) => i.name) : [];
      expect(existing.map((i) => i.name).sort()).toEqual(["_id_", ...indexes.map((i) => i.name), ...extra].sort());
    }
  });

  describe("User", () => {
    it("creates a valid teacher with schemaVersion 1 and lower-cased email", async () => {
      const user = await createUser({ email: "Ahmed.Ali@Example.COM" });
      const stored = await User.findById(user._id).lean();
      expect(stored?.email).toBe("ahmed.ali@example.com");
      expect(stored?.schemaVersion).toBe(1);
      expect(stored?.role).toBe("teacher");
      expect(stored?.createdAt).toBeInstanceOf(Date);
      expect(stored?.updatedAt).toBeInstanceOf(Date);
      expect(stored?.emailVerification).toMatchObject({ sendCount: 0, expiresAt: null });
      expect(stored?.emailVerification).not.toHaveProperty("tokenHash");
    });

    it("rejects a duplicate email (unique index), including a different case", async () => {
      await createUser({ email: "dup@example.com" });
      await expect(createUser({ email: "DUP@example.com" })).rejects.toMatchObject({ code: 11000 });
      expect(await User.countDocuments({ email: "dup@example.com" })).toBe(1);
    });

    it.each([
      ["unknown role", { role: "owner" }],
      ["unknown status", { status: "banned" }],
      ["short name", { fullName: "ab" }],
      ["an invalid email", { email: "not-an-email" }],
      ["a phone that is not E.164", { phone: "01012345678" }],
      ["a teacher without a phone", { phone: null }],
    ])("rejects %s", async (_label, fixture) => {
      await expect(createUser(fixture as never)).rejects.toThrow(/validation|enum|required|valid|E\.164/i);
    });

    it("a student or admin may have no phone", async () => {
      await expect(createUser({ role: "student", phone: null })).resolves.toBeDefined();
      await expect(createUser({ role: "admin", phone: null })).resolves.toBeDefined();
    });

    it("every account status is storable", async () => {
      for (const status of ["pending_verification", "pending_approval", "approved", "rejected", "suspended"] as const) {
        await expect(createUser({ status }), status).resolves.toBeDefined();
      }
    });

    it("role is immutable", async () => {
      const user = await createUser({ role: "teacher" });
      user.set("role", "admin");
      await user.save();
      expect((await User.findById(user._id).lean())?.role).toBe("teacher");
      await User.updateOne({ _id: user._id }, { $set: { role: "admin" } });
      expect((await User.findById(user._id).lean())?.role).toBe("teacher");
    });

    it("passwordHash and the verification token hash are not loaded unless asked for", async () => {
      const user = await createUser({ passwordHash: FAKE_PASSWORD_HASH });
      await User.updateOne({ _id: user._id }, { $set: { "emailVerification.tokenHash": "a".repeat(64) } });

      const plain = await User.findById(user._id).lean();
      expect(plain).not.toHaveProperty("passwordHash");
      expect(plain?.emailVerification).not.toHaveProperty("tokenHash");

      const asked = await User.findById(user._id).select("+passwordHash +emailVerification.tokenHash").lean();
      expect(asked?.passwordHash).toBe(FAKE_PASSWORD_HASH);
      expect(asked?.emailVerification.tokenHash).toBe("a".repeat(64));
    });

    it("toJSON / toObject never carry sensitive fields, even from a document loaded with the secrets", async () => {
      const user = await createUser({ statusReason: "text" });
      const loaded = await User.findById(user._id).select("+passwordHash +emailVerification.tokenHash");
      for (const output of [loaded?.toJSON(), loaded?.toObject(), JSON.parse(JSON.stringify(loaded))] as Array<Record<string, unknown>>) {
        for (const key of ["passwordHash", "passwordChangedAt", "emailVerification", "statusChangedBy", "statusChangedAt", "statusReason", "schemaVersion", "__v"]) {
          expect(output, key).not.toHaveProperty(key);
        }
      }
    });

    it("the partial unique index on the verification token hash ignores users without a token and enforces uniqueness when set", async () => {
      const a = await createUser({ email: "a@example.com" });
      const b = await createUser({ email: "b@example.com" });
      const c = await createUser({ email: "c@example.com" });
      // a, b, c have no token: the partial index must not treat them as duplicates of null.
      await User.updateOne({ _id: a._id }, { $set: { "emailVerification.tokenHash": "f".repeat(64) } });
      await expect(User.updateOne({ _id: b._id }, { $set: { "emailVerification.tokenHash": "f".repeat(64) } })).rejects.toMatchObject({ code: 11000 });
      await expect(User.updateOne({ _id: c._id }, { $set: { "emailVerification.tokenHash": "e".repeat(64) } })).resolves.toBeDefined();
    });

    it("a statusReason over 500 characters is rejected", async () => {
      await expect(createUser({ status: "rejected", statusReason: "x".repeat(501) })).rejects.toThrow();
      await expect(createUser({ status: "rejected", statusReason: "x".repeat(500) })).resolves.toBeDefined();
    });
  });

  describe("TeacherProfile", () => {
    it("is stored in `teacherProfiles` (not `teacherprofiles`) with schemaVersion 1", async () => {
      const user = await createUser();
      await createTeacherProfile(user._id);
      const collections = (await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
      expect(collections).toContain("teacherProfiles");
      expect(collections).not.toContain("teacherprofiles");
      expect((await TeacherProfile.findOne({ userId: user._id }).lean())?.schemaVersion).toBe(1);
    });

    it("userId is unique (one profile per teacher)", async () => {
      const user = await createUser();
      await createTeacherProfile(user._id);
      await expect(createTeacherProfile(user._id)).rejects.toMatchObject({ code: 11000 });
    });

    it.each([
      ["no subjects", { subjects: [] }],
      ["eleven subjects", { subjects: Array.from({ length: 11 }, (_v, i) => `مادة ${i}`) }],
      ["a one-character subject", { subjects: ["أ"] }],
      ["a duplicated subject (case-insensitive)", { subjects: ["Math", "math"] }],
      ["no grade levels", { gradeLevels: [] }],
      ["an unknown grade level", { gradeLevels: ["grade_13"] }],
      ["duplicated grade levels", { gradeLevels: ["grade_1", "grade_1"] }],
      ["negative experience", { yearsOfExperience: -1 }],
      ["61 years", { yearsOfExperience: 61 }],
      ["fractional years", { yearsOfExperience: 2.5 }],
      ["a 19-character bio", { bio: "x".repeat(19) }],
      ["a 501-character bio", { bio: "x".repeat(501) }],
    ])("rejects %s", async (_label, overrides) => {
      await expect(createTeacherProfile(new Types.ObjectId(), overrides)).rejects.toThrow();
    });

    it("accepts the boundaries: 10 subjects, 13 grade levels, 0 and 60 years, 20 and 500 characters", async () => {
      await expect(createTeacherProfile(new Types.ObjectId(), { subjects: Array.from({ length: 10 }, (_v, i) => `مادة ${i}`), gradeLevels: [...GRADE_LEVELS], yearsOfExperience: 0, bio: "x".repeat(20) })).resolves.toBeDefined();
      await expect(createTeacherProfile(new Types.ObjectId(), { yearsOfExperience: 60, bio: "x".repeat(500) })).resolves.toBeDefined();
    });
  });

  describe("Session", () => {
    const base = () => ({
      userId: new Types.ObjectId(),
      tokenHash: "a".repeat(64),
      createdAt: new Date(),
      lastUsedAt: new Date(),
      expiresAt: new Date(Date.now() + 1000),
      absoluteExpiresAt: new Date(Date.now() + 2000),
    });

    it("stores a session with a SHA-256 hash and no revocation", async () => {
      const created = await Session.create(base());
      const stored = await Session.findById(created._id).select("+tokenHash").lean();
      expect(stored?.tokenHash).toBe("a".repeat(64));
      expect(stored?.revokedAt).toBeNull();
    });

    it("tokenHash is hidden by default and never serialised", async () => {
      const created = await Session.create(base());
      expect(await Session.findById(created._id).lean()).not.toHaveProperty("tokenHash");
      const loaded = await Session.findById(created._id).select("+tokenHash");
      for (const key of ["tokenHash", "ip", "userAgent"]) {
        expect(loaded?.toJSON()).not.toHaveProperty(key);
      }
    });

    it.each([
      ["a raw token instead of a hash", "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE"],
      ["upper-case hex", "A".repeat(64)],
      ["a short hash", "a".repeat(63)],
    ])("rejects %s as tokenHash", async (_label, tokenHash) => {
      await expect(Session.create({ ...base(), tokenHash })).rejects.toThrow(/SHA-256/);
    });

    it("tokenHash is unique", async () => {
      await Session.create(base());
      await expect(Session.create(base())).rejects.toMatchObject({ code: 11000 });
    });

    it("requires every date and the user", async () => {
      for (const field of ["userId", "createdAt", "lastUsedAt", "expiresAt", "absoluteExpiresAt"] as const) {
        const doc: Record<string, unknown> = base();
        delete doc[field];
        await expect(Session.create(doc), field).rejects.toThrow();
      }
    });

    it("keeps the explicit createdAt (timestamps must not overwrite the service's clock)", async () => {
      const createdAt = new Date("2031-01-01T00:00:00.000Z");
      const created = await Session.create({ ...base(), createdAt, expiresAt: new Date("2031-01-08T00:00:00.000Z"), absoluteExpiresAt: new Date("2031-01-31T00:00:00.000Z") });
      expect((await Session.findById(created._id).lean())?.createdAt).toEqual(createdAt);
    });

    it("truncation limits: userAgent over 256 characters is rejected by the model", async () => {
      await expect(Session.create({ ...base(), userAgent: "x".repeat(257) })).rejects.toThrow();
    });
  });

  it("AC-DB-05 (models): a legacy document is never touched by the models and is invisible to schemaVersion-scoped queries", async () => {
    const legacy = { _id: new Types.ObjectId(), email: "old@example.com", name: "Legacy", pwd: "x" };
    await mongoose.connection.collection("users").insertOne(legacy);
    const before = await mongoose.connection.collection("users").findOne({ _id: legacy._id });

    await createUser({ email: "new@example.com" });
    await expect(createUser({ email: "old@example.com" })).rejects.toMatchObject({ code: 11000 }); // the legacy email blocks the address

    expect(await User.countDocuments({ schemaVersion: SCHEMA_VERSION })).toBe(1);
    expect(await mongoose.connection.collection("users").findOne({ _id: legacy._id })).toEqual(before);
  });
});

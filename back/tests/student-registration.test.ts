import type { Request, Response } from "express";
import mongoose from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { parseEnv } from "../src/config/env.js";
import { createGroupCodeLimiters, markGroupCodeFailure } from "../src/middlewares/rate-limit.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { createMongoStudentRegistrationStore, type StudentRegistrationStore } from "../src/modules/auth/student-registration.repository.js";
import { formatGroupCode } from "../src/modules/groups/group-code.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { createStudentIndexGuard } from "../src/modules/memberships/student-index-guard.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { HOUR } from "./helpers/auth-fixtures.js";
import { captureLogs, COMPLETE, completionBody, REGISTER, RESEND, tokenFromEmail } from "./helpers/auth-api.js";
import {
  LOGIN,
  ME,
  rawCollection,
  rawMemberships,
  rawStudentProfiles,
  registerStudent,
  requestStudentLink,
  STUDENT_COMPLETE,
  STUDENT_PASSWORD,
  STUDENT_REGISTER,
  STUDENT_STATUS,
  studentBody,
  studentHarness,
  teacherWithGroup,
  VERIFY,
  type StudentHarness,
} from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 3 completion, Phase 1 — adult student registration (contract §P, docs/sprint3-student-implementation-plan.md
 * §2–§4, §7). Writes on `alnajah_test` only. The release gate is opened per app instance, never through `.env`.
 */

const reachable = await isTestDatabaseReachable();
const SECRET = /passwordHash|tokenHash|teacherId|studentId|schemaVersion|"_id"|"__v"|\$argon2|emailVerification|statusChangedBy|history|ageAssurance/;
const valid = { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", FRONTEND_URL: "http://localhost:3000" };

// ------------------------------------------------------------------ the release gate (no database)
describe("STUDENT_REGISTRATION_ENABLED (fail closed)", () => {
  it("is off when absent, on only for \"true\", and any other value stops the API", () => {
    expect(parseEnv(valid).STUDENT_REGISTRATION_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, STUDENT_REGISTRATION_ENABLED: "false" }).STUDENT_REGISTRATION_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, STUDENT_REGISTRATION_ENABLED: "true" }).STUDENT_REGISTRATION_ENABLED).toBe(true);
    for (const bad of ["TRUE", "1", "yes", "on", " true", ""]) {
      expect(() => parseEnv({ ...valid, STUDENT_REGISTRATION_ENABLED: bad }), bad).toThrow(/STUDENT_REGISTRATION_ENABLED/);
    }
  });

  it("cannot be enabled with NODE_ENV=production (release blocker), and production defaults to closed", () => {
    expect(() => parseEnv({ ...valid, NODE_ENV: "production", STUDENT_REGISTRATION_ENABLED: "true" })).toThrow(/STUDENT_REGISTRATION_ENABLED/);
    expect(parseEnv({ ...valid, NODE_ENV: "production" }).STUDENT_REGISTRATION_ENABLED).toBe(false);
  });

  it("the test process itself runs with the gate closed (only injected apps open it)", async () => {
    const { env } = await import("../src/config/env.js");
    expect(env.STUDENT_REGISTRATION_ENABLED).toBe(false);
  });
});

// ------------------------------------------------------------------ code-attempt budgets (no database)
describe("failed group-code budgets (OD-S3-09): 10/h per IP and 10/h per identity, independent", () => {
  function call(limiter: ReturnType<typeof createGroupCodeLimiters>["perIp"], ip: string, token: string, failure: boolean): number {
    const listeners: Array<() => void> = [];
    const res = {
      statusCode: 400,
      locals: {} as Record<string, unknown>,
      setHeader: () => undefined,
      status(this: { statusCode: number }, code: number) {
        this.statusCode = code;
        return this;
      },
      json() {
        return this;
      },
      once: (_event: string, fn: () => void) => listeners.push(fn),
    } as unknown as Response;
    const req = { method: "POST", ip, body: { token }, path: "/" } as unknown as Request;
    let passed = false;
    limiter.middleware(req, res, () => void (passed = true));
    if (!passed) return res.statusCode;
    if (failure) markGroupCodeFailure(res);
    (res as unknown as { statusCode: number }).statusCode = failure ? 400 : 201;
    for (const fn of listeners) fn();
    return 200;
  }

  it("an identity is blocked after 10 failures whatever IP it uses; other identities on other IPs are not", () => {
    const limits = createGroupCodeLimiters(() => 0);
    for (let i = 0; i < 10; i++) expect(call(limits.perIdentity, `10.0.0.${i}`, "token-A", true)).toBe(200);
    expect(call(limits.perIdentity, "10.0.9.9", "token-A", true)).toBe(429);
    expect(call(limits.perIdentity, "10.0.9.9", "token-B", true)).toBe(200);
  });

  it("an IP is blocked after 10 failures whatever identities it uses; successes never consume the budget", () => {
    const limits = createGroupCodeLimiters(() => 0);
    for (let i = 0; i < 50; i++) expect(call(limits.perIp, "10.1.1.1", `ok-${i}`, false)).toBe(200);
    for (let i = 0; i < 10; i++) expect(call(limits.perIp, "10.1.1.1", `t-${i}`, true)).toBe(200);
    expect(call(limits.perIp, "10.1.1.1", "fresh", true)).toBe(429);
    expect(call(limits.perIp, "10.2.2.2", "fresh", true)).toBe(200);
  });

  it("the window is one hour", () => {
    let ms = 0;
    const limits = createGroupCodeLimiters(() => ms);
    for (let i = 0; i < 10; i++) call(limits.perIp, "10.3.3.3", "x", true);
    expect(call(limits.perIp, "10.3.3.3", "x", true)).toBe(429);
    ms += HOUR;
    expect(call(limits.perIp, "10.3.3.3", "x", true)).toBe(200);
  });
});

// ------------------------------------------------------------------ the API (alnajah_test)
describe.skipIf(!reachable)("adult student registration on alnajah_test", () => {
  let h: StudentHarness;
  let fixture: Awaited<ReturnType<typeof teacherWithGroup>>;
  let code: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes()]);
    h = studentHarness();
    fixture = await teacherWithGroup();
    code = fixture.group.code;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const counts = async () => ({
    users: await User.countDocuments({ role: "student" }),
    profiles: (await rawStudentProfiles()).length,
    memberships: (await rawMemberships()).length,
    pending: await PendingRegistration.countDocuments(),
  });

  // ---------------------------------------------------------------- gate
  it("registration-status reflects the server gate (closed by default, adult only when open)", async () => {
    const closed = studentHarness({ studentRegistrationEnabled: false });
    const res = await closed.get(STUDENT_STATUS);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ enabled: false, allowedAgeCategories: [] });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect((await h.get(STUDENT_STATUS)).body.data).toEqual({ enabled: true, allowedAgeCategories: ["adult"] });
    // The default app (environment value) is closed.
    const byEnv = studentHarness({ studentRegistrationEnabled: undefined as unknown as boolean });
    expect((await byEnv.get(STUDENT_STATUS)).body.data.enabled).toBe(false);
  });

  it("gate closed: register, verify and complete answer 403 STUDENT_REGISTRATION_UNAVAILABLE (disabled); nothing written, no email", async () => {
    const token = await requestStudentLink(h); // created while open
    const closed = studentHarness({ studentRegistrationEnabled: false });
    const before = await counts();

    const reg = await closed.post(STUDENT_REGISTER, { email: "other@example.com", ageCategory: "adult" });
    expect(reg.status).toBe(403);
    expect(reg.body.error).toEqual({ code: "STUDENT_REGISTRATION_UNAVAILABLE", message: "Student registration is not available", details: { reason: "disabled" } });
    const verify = await closed.post(VERIFY, { token });
    expect(verify.status).toBe(403);
    expect(verify.body.error.code).toBe("STUDENT_REGISTRATION_UNAVAILABLE");
    const complete = await closed.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(complete.status).toBe(403);
    expect(complete.body.error.details).toEqual({ reason: "disabled" });
    // A resend of the open student challenge sends nothing while closed (and still answers generically).
    closed.clock.advance(2 * 60_000);
    const resend = await closed.post(RESEND, { email: "sara@example.com" });
    expect(resend.status).toBe(200);

    expect(await counts()).toEqual(before);
    expect(closed.mail.outbox).toHaveLength(0);
    // The link still works once the gate is open again (nothing was consumed).
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  // ---------------------------------------------------------------- age policy
  it("minor age paths are refused at register with the gate OPEN: 403 age_not_supported, nothing written, no email", async () => {
    for (const ageCategory of ["minor_13_17", "under_13"]) {
      const res = await h.post(STUDENT_REGISTER, { email: `${ageCategory}@example.com`, ageCategory });
      expect(res.status, ageCategory).toBe(403);
      expect(res.body.error).toMatchObject({ code: "STUDENT_REGISTRATION_UNAVAILABLE", details: { reason: "age_not_supported" } });
    }
    expect(await PendingRegistration.countDocuments()).toBe(0);
    expect(h.mail.outbox).toHaveLength(0);
  });

  it("minor age paths are refused at completion too (no bypass with a valid adult link); the link stays usable", async () => {
    const token = await requestStudentLink(h);
    for (const ageCategory of ["minor_13_17", "under_13"]) {
      const res = await h.post(STUDENT_COMPLETE, studentBody(token, code, { ageCategory }));
      expect(res.status).toBe(403);
      expect(res.body.error.details).toEqual({ reason: "age_not_supported" });
    }
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  it("the age category is required and strict; no birth date, guardian, consent, minor flag, role or status is accepted", async () => {
    const missing = await h.post(STUDENT_REGISTER, { email: "a@example.com" });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details).toEqual([expect.objectContaining({ path: "ageCategory", code: "required" })]);
    for (const ageCategory of ["child", "ADULT", 18, true, null]) {
      h.advanceLimiters(HOUR); // the register IP limit (5/h) counts every request
      const res = await h.post(STUDENT_REGISTER, { email: "a@example.com", ageCategory });
      expect(res.status, String(ageCategory)).toBe(400);
    }
    for (const key of ["birthDate", "age", "guardianEmail", "guardianConsent", "consent", "isMinor", "role", "status", "verifiedAge"]) {
      h.advanceLimiters(HOUR);
      const res = await h.post(STUDENT_REGISTER, { email: "a@example.com", ageCategory: "adult", [key]: key === "age" ? 20 : "x" });
      expect(res.status, key).toBe(400);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
    }
    expect(await PendingRegistration.countDocuments()).toBe(0);
  });

  // ---------------------------------------------------------------- the adult flow
  it("full adult flow: generic 202, student email, verify → role student, 201 with an approved account and ONE pending membership", async () => {
    const logs = captureLogs();
    const reg = await h.post(STUDENT_REGISTER, { email: "  Sara@Example.com ", ageCategory: "adult" });
    expect(reg.status).toBe(202);
    expect(reg.body).toEqual({ success: true, data: { accepted: true }, message: "If this email can be used for registration, a verification email has been sent." });
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.outbox[0]).toMatchObject({ to: "sara@example.com", audience: "student" });
    expect(h.mail.rendered[0]?.text).toContain("حساب طالب");
    expect(h.mail.rendered[0]?.text).toContain("رمز المجموعة");
    const [pending] = await rawCollection("pendingRegistrations");
    expect(pending).toMatchObject({ email: "sara@example.com", role: "student" });
    expect(Object.keys(pending ?? {}).sort()).toEqual(["__v", "_id", "createdAt", "email", "expiresAt", "lastSentAt", "role", "schemaVersion", "sendCount", "tokenHash", "updatedAt", "windowStartedAt"]);

    const token = tokenFromEmail(h.mail);
    const verify = await h.post(VERIFY, { token });
    expect(verify.status).toBe(200);
    expect(verify.body.data).toEqual({ email: "sara@example.com", role: "student" });

    const res = await h.post(STUDENT_COMPLETE, studentBody(token, formatGroupCode(code).toLowerCase()));
    expect(res.status).toBe(201);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(SECRET);
    expect(JSON.stringify(res.body)).not.toContain(code);
    const { user, membership, membershipStatus } = res.body.data;
    expect(membershipStatus).toBe("pending");
    expect(user).toMatchObject({ fullName: "سارة أحمد علي", email: "sara@example.com", phone: null, role: "student", status: "approved", emailVerified: true });
    expect(user.teacherProfile).toBeUndefined();
    expect(membership).toMatchObject({ status: "pending", rejectionReason: null, removedBy: null, reapplyAvailableAt: null, group: { id: fixture.group._id.toString(), name: fixture.group.name } });
    expect(Object.keys(membership).sort()).toEqual(["group", "id", "reapplyAvailableAt", "rejectionReason", "removedBy", "requestedAt", "status", "statusChangedAt"]);

    const stored = await User.findOne({ email: "sara@example.com" }).select("+passwordHash").lean();
    expect(stored).toMatchObject({ role: "student", status: "approved", phone: null, schemaVersion: 1 });
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored?.passwordHash).not.toContain(STUDENT_PASSWORD);
    const [profile] = await rawStudentProfiles();
    expect(profile).toMatchObject({ ageCategory: "adult", ageAssurance: "self_declared", schemaVersion: 1 });
    expect(String(profile?.userId)).toBe(String(stored?._id));
    expect(Object.keys(profile ?? {}).sort()).toEqual(["__v", "_id", "ageAssurance", "ageCategory", "ageDeclaredAt", "createdAt", "schemaVersion", "updatedAt", "userId"]);
    const [stored_m] = await rawMemberships();
    expect(stored_m).toMatchObject({ status: "pending", removedBy: null, requestCount: 1, schemaVersion: 1 });
    expect(String(stored_m?.teacherId)).toBe(fixture.teacher._id.toString());
    expect(String(stored_m?.studentId)).toBe(String(stored?._id));
    expect(await PendingRegistration.countDocuments()).toBe(0);

    // The student logs in like everyone else and is a student at /auth/me. No group access exists yet (pending).
    const login = await h.post(LOGIN, { email: "sara@example.com", password: STUDENT_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({ role: "student", status: "approved" });
    const cookie = String((login.headers["set-cookie"] as unknown as string[])[0]).split(";")[0] as string;
    const me = await h.get(ME).set("Cookie", cookie);
    expect(me.body.data.user).toMatchObject({ role: "student", email: "sara@example.com" });

    // No secret, address, name or password in any log line.
    const printed = logs.all();
    for (const secret of [token, STUDENT_PASSWORD, "sara@example.com", "سارة", code]) expect(printed).not.toContain(secret);
  });

  it("optional phone (OD-S3-02): absent / null / blank → null; E.164 stored; invalid → 400 invalid_phone, nothing written", async () => {
    for (const [i, phone] of [undefined, null, "  "].entries()) {
      h.advanceLimiters(HOUR);
      const { res } = await registerStudent(h, code, `p${i}@example.com`, phone === undefined ? {} : { phone });
      expect(res.status).toBe(201);
      expect(res.body.data.user.phone).toBeNull();
    }
    h.advanceLimiters(HOUR);
    const ok = await registerStudent(h, code, "p9@example.com", { phone: " +201112223334 " });
    expect(ok.res.body.data.user.phone).toBe("+201112223334");
    const token = await requestStudentLink(h, "bad@example.com");
    const bad = await h.post(STUDENT_COMPLETE, studentBody(token, code, { phone: "0101" }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.details).toEqual([expect.objectContaining({ path: "phone", code: "invalid_phone" })]);
    expect(await User.countDocuments({ email: "bad@example.com" })).toBe(0);
    // Phone is not unique (OD-S3-02).
    h.advanceLimiters(HOUR);
    const dup = await registerStudent(h, code, "p10@example.com", { phone: "+201112223334" });
    expect(dup.res.status).toBe(201);
  });

  it("password policy with the email and the optional phone: weak_password, nothing written", async () => {
    const token = await requestStudentLink(h, "sara2025@example.com");
    for (const body of [{ password: "sara2025" }, { password: "201112223334", phone: "+201112223334" }]) {
      const res = await h.post(STUDENT_COMPLETE, studentBody(token, code, body));
      expect(res.status).toBe(400);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: "password", code: "weak_password" })]);
    }
    expect(await counts()).toMatchObject({ users: 0, profiles: 0 });
  });

  it("email enumeration resistance: a registered address gets the same 202 and no email", async () => {
    await registerStudent(h, code, "taken@example.com");
    const sent = h.mail.outbox.length;
    const teacherEmail = fixture.teacher.email;
    for (const email of ["taken@example.com", teacherEmail, "fresh@example.com"]) {
      const res = await h.post(STUDENT_REGISTER, { email, ageCategory: "adult" });
      expect(res.status).toBe(202);
      expect(res.body.data).toEqual({ accepted: true });
    }
    expect(h.mail.outbox.length).toBe(sent + 1); // only the fresh address
  });

  it("role, status and ownership injection at completion → unrecognized_key, nothing written", async () => {
    const token = await requestStudentLink(h);
    for (const key of ["role", "status", "email", "teacherId", "studentId", "groupId", "membershipStatus", "guardianEmail", "consent", "birthDate", "emailVerified"]) {
      const res = await h.post(STUDENT_COMPLETE, { ...studentBody(token, code), [key]: key === "role" ? "teacher" : "x" });
      expect(res.status, key).toBe(400);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
    }
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });
  });

  it("no role crossing: a teacher link cannot complete a student registration and a student link cannot complete a teacher one", async () => {
    await h.post(REGISTER, { email: "teacher-to-be@example.com" });
    const teacherToken = tokenFromEmail(h.mail);
    const asStudent = await h.post(STUDENT_COMPLETE, studentBody(teacherToken, code));
    expect(asStudent.status).toBe(400);
    expect(asStudent.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");

    const studentToken = await requestStudentLink(h);
    const asTeacher = await h.post(COMPLETE, completionBody(studentToken));
    expect(asTeacher.status).toBe(400);
    expect(asTeacher.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect(await User.countDocuments()).toBe(1); // only the fixture teacher
    expect(await TeacherProfile.countDocuments()).toBe(1);
    // Teacher verification is unchanged.
    expect((await h.post(VERIFY, { token: teacherToken })).body.data).toEqual({ email: "teacher-to-be@example.com", role: "teacher" });
  });

  it("expired, replayed and owned-email tokens", async () => {
    const token = await requestStudentLink(h);
    h.clock.advance(25 * HOUR);
    const expired = await h.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(expired.body.error.code).toBe("VERIFICATION_TOKEN_EXPIRED");
    h.clock.advance(-25 * HOUR);
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
    const replay = await h.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect(await counts()).toMatchObject({ users: 1, profiles: 1, memberships: 1 });
  });

  it("invalid group codes: malformed, unknown and owner-not-approved are byte-identical 400 INVALID_GROUP_CODE; nothing written; the link stays valid", async () => {
    const suspended = await teacherWithGroup("مجموعة معلم موقوف", "suspended");
    const token = await requestStudentLink(h);
    const bodies: string[] = [];
    for (const groupCode of ["abc", "K7M3QX0P", "ZZZZZZZZ", suspended.group.code, "   "]) {
      const res = await h.post(STUDENT_COMPLETE, studentBody(token, groupCode));
      if (groupCode.trim() === "") {
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
        continue;
      }
      expect(res.status, groupCode).toBe(400);
      bodies.push(JSON.stringify(res.body));
    }
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0] as string)).toEqual({ success: false, error: { code: "INVALID_GROUP_CODE", message: "The group code is not valid" } });
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, ` ${formatGroupCode(code)} `))).status).toBe(201);
  });

  it("10 failed codes per registration identity per hour: the 11th attempt is 429 even with a valid code; an hour later it works", async () => {
    const token = await requestStudentLink(h);
    for (let i = 0; i < 10; i++) expect((await h.post(STUDENT_COMPLETE, studentBody(token, "ZZZZZZZZ"))).status).toBe(400);
    const blocked = await h.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    // Another registration from the same IP is blocked by the shared IP budget.
    const other = await requestStudentLink(h, "other@example.com");
    expect((await h.post(STUDENT_COMPLETE, studentBody(other, code))).status).toBe(429);
    expect(await counts()).toMatchObject({ users: 0, memberships: 0 });
    h.advanceLimiters(HOUR);
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  it("valid codes and other errors never consume the code budget", async () => {
    for (let i = 0; i < 12; i++) {
      const { res } = await registerStudent(h, code, `ok${i}@example.com`);
      expect(res.status).toBe(201);
      if (i % 4 === 3) h.advanceLimiters(HOUR); // the IP limits of the register/complete steps themselves (5/h, 20/h)
    }
  });

  it("concurrent completions with one token: exactly one account, one profile, one membership", async () => {
    const token = await requestStudentLink(h);
    const results = await Promise.all(Array.from({ length: 5 }, () => h.post(STUDENT_COMPLETE, studentBody(token, code))));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 201)) expect(["EMAIL_ALREADY_REGISTERED", "VERIFICATION_TOKEN_INVALID"]).toContain(r.body.error.code);
    expect(await counts()).toEqual({ users: 1, profiles: 1, memberships: 1, pending: 0 });
  });

  // ---------------------------------------------------------------- recovery (injected failures at every write boundary)
  function faulty(overrides: Partial<StudentRegistrationStore>): StudentHarness {
    return studentHarness({ studentStore: { ...createMongoStudentRegistrationStore(), ...overrides } });
  }

  it("profile insert fails → 500, nothing written, the same link succeeds afterwards", async () => {
    const f = faulty({ insertProfile: async () => Promise.reject(new Error("disk full")) });
    const token = await requestStudentLink(f);
    const res = await f.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({ code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred" });
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  it("user insert fails → 500, the profile is compensated, the link still works", async () => {
    const f = faulty({ insertUser: async () => Promise.reject(new Error("network")) });
    const token = await requestStudentLink(f);
    expect((await f.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(500);
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  it("a duplicate email surfacing at the user insert (race) → 409, the profile is compensated", async () => {
    const f = faulty({ emailTaken: async () => false });
    const token = await requestStudentLink(f);
    await User.create({ fullName: "شخص آخر هنا", email: "sara@example.com", phone: null, passwordHash: "x", role: "student", status: "approved", schemaVersion: 1 });
    const res = await f.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_ALREADY_REGISTERED");
    expect(await counts()).toMatchObject({ users: 1, profiles: 0, memberships: 0 });
  });

  it("compensation that keeps failing is logged once, by ids only", async () => {
    const logs = captureLogs();
    const f = faulty({ insertUser: async () => Promise.reject(new Error("x")), deleteProfileByUserId: async () => Promise.reject(new Error("y")) });
    const token = await requestStudentLink(f);
    expect((await f.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(500);
    const lines = logs.lines().filter((line) => line.startsWith("students.register.compensation_failed"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^students\.register\.compensation_failed profileId=[0-9a-f]{24} userId=[0-9a-f]{24}$/);
    expect((await rawStudentProfiles()).length).toBe(1); // the harmless orphan (no user, no access)
  });

  it("membership insert fails after the account exists → 201 with membership null / not_created; the account is KEPT and has no group access", async () => {
    const f = faulty({ insertPendingMembership: async () => Promise.reject(new Error("timeout")) });
    const token = await requestStudentLink(f);
    const res = await f.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ membership: null, membershipStatus: "not_created", user: { role: "student", status: "approved" } });
    expect(await counts()).toEqual({ users: 1, profiles: 1, memberships: 0, pending: 0 });
    // Repair path: the link is spent (the email is owned); the student logs in (and joins by code — memberships tests).
    expect((await h.post(STUDENT_COMPLETE, studentBody(token, code))).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect((await h.post(LOGIN, { email: "sara@example.com", password: STUDENT_PASSWORD })).status).toBe(200);
  });

  it("token consumption fails → 201 anyway; the leftover token can never create a second account", async () => {
    const f = studentHarness();
    const token = await requestStudentLink(f);
    const spy = vi.spyOn(PendingRegistration, "deleteOne").mockRejectedValueOnce(new Error("lost"));
    expect((await f.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
    spy.mockRestore();
    expect(await PendingRegistration.countDocuments()).toBe(1);
    expect((await f.post(STUDENT_COMPLETE, studentBody(token, code))).body.error.code).toBe("VERIFICATION_TOKEN_INVALID");
    expect(await counts()).toMatchObject({ users: 1, profiles: 1, memberships: 1 });
  });

  it("index guard: without the student unique indexes completion is 503 and nothing is written (probe and real drop)", async () => {
    const probed = faulty({ ensureIndexes: createStudentIndexGuard(async (collection) => collection !== "memberships") });
    const token = await requestStudentLink(probed);
    const res = await probed.post(STUDENT_COMPLETE, studentBody(token, code));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(await counts()).toMatchObject({ users: 0, profiles: 0, memberships: 0, pending: 1 });

    await mongoose.connection.collection("studentProfiles").dropIndex("userId_1");
    const real = studentHarness();
    expect((await real.post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(503);
    expect(await counts()).toMatchObject({ users: 0, profiles: 0 });
    await StudentProfile.createIndexes();
    expect((await studentHarness().post(STUDENT_COMPLETE, studentBody(token, code))).status).toBe(201);
  });

  // ---------------------------------------------------------------- the pending record's role
  it("resend keeps the student role; a later request of the other role takes the address over (latest request decides)", async () => {
    await requestStudentLink(h);
    h.clock.advance(61_000);
    await h.post(RESEND, { email: "sara@example.com" });
    expect(h.mail.outbox.at(-1)).toMatchObject({ audience: "student" });
    expect((await h.post(VERIFY, { token: tokenFromEmail(h.mail) })).body.data.role).toBe("student");
    h.clock.advance(61_000);
    await h.post(REGISTER, { email: "sara@example.com" });
    expect(h.mail.outbox.at(-1)?.audience).toBeUndefined();
    expect((await h.post(VERIFY, { token: tokenFromEmail(h.mail) })).body.data.role).toBe("teacher");
    expect(await PendingRegistration.countDocuments()).toBe(1);
  });

  it("an admin, a teacher or a student session changes nothing about registration (no session needed, none created)", async () => {
    const token = await requestStudentLink(h);
    const res = await h.post(STUDENT_COMPLETE, studentBody(token, code)).set("X-Role", "admin");
    expect(res.status).toBe(201);
    expect(await Session.countDocuments()).toBe(0);
  });
});

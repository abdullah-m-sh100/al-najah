import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import mongoose, { type Types } from "mongoose";
import request from "supertest";

import { createApp, type AppOptions } from "../../src/app.js";
import { createGroupCodeLimiters, createStudentRateLimiters, createTeacherGroupRateLimiters } from "../../src/middlewares/rate-limit.js";
import { createMembershipsService, type MembershipsServiceOptions } from "../../src/modules/memberships/memberships.service.js";
import { createContentModule, type ContentModuleOptions } from "../../src/modules/content/content.module.js";
import { createAssignmentModule, type AssignmentModuleOptions } from "../../src/modules/assignments/assignment.module.js";
import { createQaModule, type QaModuleOptions } from "../../src/modules/qa/qa.module.js";
import { createQuizModule, type QuizModuleOptions } from "../../src/modules/quizzes/quiz.module.js";
import { createMailMembershipNotifier } from "../../src/modules/memberships/membership-notifier.js";
import { StudentProfile } from "../../src/modules/auth/models/student-profile.model.js";
import { createAuthServices, type AuthServicesOptions } from "../../src/modules/auth/auth.routes.js";
import { generateGroupCode } from "../../src/modules/groups/group-code.js";
import { Group } from "../../src/modules/groups/models/group.model.js";
import { InMemoryMailService } from "../../src/modules/mail/index.js";
import { createSessionFor, createTeacherProfile, createUser, fakeClock, serviceWithClock } from "./auth-fixtures.js";
import { ORIGIN, cookieHeader, realHasher, tokenFromEmail } from "./auth-api.js";

/**
 * Shared fixtures of the Sprint 3 student tests (registration and memberships). Everything writes through the models or
 * the HTTP API of an app connected to `alnajah_test` only. Clocks are fake: the services, the sessions and every rate
 * limiter move only when a test moves them.
 */

export const STUDENT_REGISTER = "/api/v1/auth/student/register";
export const STUDENT_COMPLETE = "/api/v1/auth/student/complete-registration";
export const STUDENT_STATUS = "/api/v1/auth/student/registration-status";
export const VERIFY = "/api/v1/auth/verify-email";
export const LOGIN = "/api/v1/auth/login";
export const ME = "/api/v1/auth/me";

export const STUDENT_PASSWORD = "Passw0rd-x1";

export const studentBody = (token: string, groupCode: string, overrides: Record<string, unknown> = {}) => ({
  token,
  ageCategory: "adult",
  fullName: "سارة أحمد علي",
  password: STUDENT_PASSWORD,
  groupCode,
  ...overrides,
});

export interface StudentHarnessOptions extends Omit<AuthServicesOptions, "mail" | "now" | "sessions"> {
  app?: Omit<AppOptions, "auth" | "groupCodeLimiters" | "authRateLimiterNow">;
  /** Options of the memberships service (its clock is always the harness clock). */
  memberships?: Omit<MembershipsServiceOptions, "now">;
  /** Sprint 4 content module options (its clock, limiter clock and a FRESH temporary storage folder are the harness's). */
  content?: Omit<ContentModuleOptions, "now" | "limiterNow">;
  /** Sprint 5 quiz module options (its clock and limiter clock are the harness's). */
  quizzes?: Omit<QuizModuleOptions, "now" | "limiterNow">;
  /** Sprint 6 assignments options (its clock and limiter clock are the harness's; a FRESH temporary submission storage by default). */
  assignments?: Omit<AssignmentModuleOptions, "now" | "limiterNow" | "contentDir">;
  /** Sprint 6 private Q&A options (its clock and limiter clock are the harness's). */
  qa?: Omit<QaModuleOptions, "now" | "limiterNow">;
}

export function studentHarness(options: StudentHarnessOptions = {}) {
  const { app: appOptions = {}, memberships: membershipOptions = {}, content: contentOptions = {}, quizzes: quizOptions = {}, assignments: assignmentOptions = {}, qa: qaOptions = {}, ...authOptions } = options;
  const clock = fakeClock();
  let limiterMs = 0;
  const sessions = serviceWithClock({ now: clock.now });
  const mail = new InMemoryMailService();
  const auth = createAuthServices({ mail, now: clock.now, getPasswordHasher: realHasher, sessions, studentRegistrationEnabled: true, ...authOptions });
  const limiterClock = () => limiterMs;
  // By default decisions notify through the harness mailer (in memory), like the real wiring does through MailService.
  const memberships = createMembershipsService({ now: clock.now, notify: createMailMembershipNotifier(mail, `${ORIGIN}/login`), ...membershipOptions });
  const storageDir = contentOptions.storageDir ?? mkdtempSync(join(tmpdir(), "alnajah-test-storage-"));
  const content = createContentModule({ now: clock.now, limiterNow: limiterClock, ...contentOptions, storageDir });
  const quizzes = createQuizModule({ now: clock.now, limiterNow: limiterClock, ...quizOptions });
  const submissionDir = assignmentOptions.submissionDir ?? mkdtempSync(join(tmpdir(), "alnajah-test-submissions-"));
  const assignments = createAssignmentModule({ now: clock.now, limiterNow: limiterClock, contentDir: storageDir, ...assignmentOptions, submissionDir });
  const qa = createQaModule({ now: clock.now, limiterNow: limiterClock, ...qaOptions });
  const app = createApp({
    auth,
    content,
    quizzes,
    assignments,
    qa,
    groupCodeLimiters: createGroupCodeLimiters(limiterClock),
    authRateLimiterNow: limiterClock,
    memberships,
    studentRateLimiters: createStudentRateLimiters(limiterClock),
    teacherRateLimiters: createTeacherGroupRateLimiters(limiterClock),
    ...appOptions,
  });
  const withCookie = (req: request.Test, token: string | null | undefined) => (token ? req.set("Cookie", cookieHeader(token)) : req);
  return {
    app,
    auth,
    memberships,
    content,
    quizzes,
    assignments,
    qa,
    storageDir,
    submissionDir,
    mail,
    clock,
    sessions,
    /** Moves every rate-limiter clock: IP limits of `/auth` and code budgets (the service clock is `clock`). */
    advanceLimiters: (ms: number) => void (limiterMs += ms),
    limiterNow: () => limiterMs,
    get: (path: string, token?: string | null) => withCookie(request(app).get(path).set("Origin", ORIGIN), token),
    post: (path: string, body: unknown = {}, token?: string | null) =>
      withCookie(request(app).post(path).set("Origin", ORIGIN).set("Content-Type", "application/json"), token).send(JSON.stringify(body)),
  };
}
export type StudentHarness = ReturnType<typeof studentHarness>;

/** An approved teacher (with profile) owning one group. */
export async function teacherWithGroup(name = "الرياضيات للصف العاشر", status: "approved" | "suspended" | "rejected" = "approved") {
  const teacher = await createUser({ role: "teacher", status, fullName: "خالد محمود حسن" });
  await createTeacherProfile(teacher._id);
  const group = await Group.create({ teacherId: teacher._id, name, description: null, code: generateGroupCode() });
  return { teacher, group };
}

export async function groupOf(teacherId: Types.ObjectId, name = "مجموعة إضافية") {
  return Group.create({ teacherId, name, description: null, code: generateGroupCode() });
}

/** Step 1 for a student; returns the emailed token. */
export async function requestStudentLink(h: StudentHarness, email = "sara@example.com"): Promise<string> {
  const before = h.mail.outbox.length;
  const res = await h.post(STUDENT_REGISTER, { email, ageCategory: "adult" });
  if (res.status !== 202) throw new Error(`student register answered ${res.status}`);
  if (h.mail.outbox.length === before) throw new Error("no email was sent");
  return tokenFromEmail(h.mail);
}

/** Steps 1–3 through the API. */
export async function registerStudent(h: StudentHarness, groupCode: string, email = "sara@example.com", overrides: Record<string, unknown> = {}) {
  const token = await requestStudentLink(h, email);
  const res = await h.post(STUDENT_COMPLETE, studentBody(token, groupCode, overrides));
  return { token, res };
}

/** A session for any user (no login round trip). */
export async function sessionFor(h: StudentHarness, userId: Types.ObjectId): Promise<string> {
  return (await createSessionFor(h.sessions, userId)).token;
}

export const rawCollection = (name: string) => mongoose.connection.collection(name).find({}).sort({ _id: 1 }).toArray();
export const rawStudentProfiles = () => rawCollection("studentProfiles");
export const rawMemberships = () => rawCollection("memberships");

/** An approved student created directly (with the adult profile the registration flow writes). */
export async function adultStudent(fullName = "سارة أحمد علي", email?: string) {
  const user = await createUser({ role: "student", status: "approved", phone: "+201112223334", fullName, ...(email ? { email } : {}) });
  await StudentProfile.create({ userId: user._id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: new Date() });
  return user;
}

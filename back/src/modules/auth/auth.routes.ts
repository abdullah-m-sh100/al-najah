import { Router, type RequestHandler } from "express";

import { env } from "../../config/env.js";
import { createAuthRateLimiters, createGroupCodeLimiters, markGroupCodeFailure, type GroupCodeLimiters } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "../../utils/cookies.js";
import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { parseBody } from "../../utils/validation.js";
import { createMailService, type MailService } from "../mail/index.js";
import { createAuthMiddleware, type AuthMiddleware } from "./auth.middleware.js";
import {
  completeRegistrationSchema,
  completeStudentRegistrationSchema,
  loginSchema,
  logoutSchema,
  registerStudentSchema,
  registerTeacherSchema,
  resendVerificationSchema,
  verifyEmailSchema,
} from "./auth.schemas.js";
import { ALLOWED_STUDENT_AGE_CATEGORIES } from "./auth.constants.js";
import { toAuthUser } from "./auth-user.mapper.js";
import { createLoginService, type LoginService } from "./login.service.js";
import { TeacherProfile } from "./models/teacher-profile.model.js";
import { getSessionService, type SessionService } from "./session.service.js";
import type { Clock } from "./clock.js";
import { getPasswordHasher, type PasswordHasher } from "./password-hasher.js";
import { mongoPendingRegistrationRepository, type PendingRegistrationRepository } from "./pending-registration.repository.js";
import { createPendingRegistrationService, type PendingRegistrationService } from "./pending-registration.service.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "./registration.repository.js";
import { createRegistrationService, type RegistrationService } from "./registration.service.js";
import { assertAdultCategory, assertStudentRegistrationOpen } from "./student-registration.policy.js";
import { createMongoStudentRegistrationStore, type StudentRegistrationStore } from "./student-registration.repository.js";
import { createStudentRegistrationService, type StudentRegistrationService } from "./student-registration.service.js";

/**
 * The public email-first registration routes (contract v0.4, task T-8b; login, logout and `/me` arrive with T-9).
 * Every one is a POST: no link in any email changes state through a GET (§2.11.3 S-1, S-4).
 */

export interface AuthServices {
  pending: PendingRegistrationService;
  registration: RegistrationService;
  /** Adult student registration (Sprint 3 §P). */
  students: StudentRegistrationService;
  login: LoginService;
  sessions: SessionService;
  /** `requireAuth` & co., bound to the same session service. */
  auth: AuthMiddleware;
}

/** Everything the services depend on; each part is replaceable so tests can inject faults and a clock. */
export interface AuthServicesOptions {
  repository?: RegistrationRepository;
  pendingRepository?: PendingRegistrationRepository;
  mail?: MailService;
  getPasswordHasher?: () => Promise<PasswordHasher>;
  now?: Clock;
  sleep?: (ms: number) => Promise<void>;
  /** Replaces the process-wide session service (tests: an injected clock). */
  sessions?: SessionService;
  /** `STUDENT_REGISTRATION_ENABLED` (default: the environment's value, itself off by default). Tests open it here. */
  studentRegistrationEnabled?: boolean;
  /** Replaces the student registration store (tests: fault injection at every write boundary, index probes). */
  studentStore?: StudentRegistrationStore;
}

export function createAuthServices(options: AuthServicesOptions = {}): AuthServices {
  const repository = options.repository ?? mongoRegistrationRepository;
  const pending = options.pendingRepository ?? mongoPendingRegistrationRepository;
  const clock = options.now ? { now: options.now } : {};
  const sessions = options.sessions ?? getSessionService();
  const hasher = options.getPasswordHasher ?? getPasswordHasher;
  const studentsOpen = options.studentRegistrationEnabled ?? env.STUDENT_REGISTRATION_ENABLED;

  return {
    pending: createPendingRegistrationService({
      pending,
      users: repository,
      mail: options.mail ?? createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX }),
      frontendUrl: env.FRONTEND_URL,
      verificationTtlHours: env.EMAIL_VERIFICATION_TTL_HOURS,
      studentRegistrationEnabled: studentsOpen,
      ...clock,
    }),
    registration: createRegistrationService({
      pending,
      repository,
      getPasswordHasher: hasher,
      ...clock,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    }),
    students: createStudentRegistrationService({
      pending,
      store: options.studentStore ?? createMongoStudentRegistrationStore(),
      getPasswordHasher: hasher,
      enabled: studentsOpen,
      ...clock,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    }),
    login: createLoginService({ getPasswordHasher: hasher, sessions, ...clock }),
    sessions,
    auth: createAuthMiddleware(sessions),
  };
}

const GENERIC_MESSAGE = "If this email can be used for registration, a verification email has been sent.";

export interface AuthRouterOptions {
  /** The per-(email, IP) login limiter (§2.10): it needs the parsed body, so it runs inside the route chain. */
  loginPerEmail?: RequestHandler;
  /** Failed group-code budgets (OD-S3-09), shared with the student router so the IP budget is one budget. */
  groupCode?: GroupCodeLimiters;
}

export function createAuthRouter(services: AuthServices, options: AuthRouterOptions = {}): Router {
  const router = Router();
  const loginPerEmail = options.loginPerEmail ?? createAuthRateLimiters().loginPerEmail.middleware;
  const codeLimits = options.groupCode ?? createGroupCodeLimiters();

  // Step 1 (§4.1). 202 and the same body for every well-formed email: whether an account exists, a request is open
  // or the limits stopped the send is never revealed. The email attempt is NOT awaited, so the response time does not
  // reveal it either. No Set-Cookie: registration never logs anyone in.
  router.post("/teacher/register", async (req, res) => {
    const { email } = parseBody(registerTeacherSchema, req.body);
    await services.pending.requestVerification(email, "teacher");
    sendSuccess(res, { accepted: true }, GENERIC_MESSAGE, 202);
  });

  // Step 2 (§4.2): CHECK the token. Read-only; the token is consumed only by a completed registration.
  router.post("/verify-email", async (req, res) => {
    const { token } = parseBody(verifyEmailSchema, req.body);
    const result = await services.pending.checkToken(token);
    sendSuccess(res, result, "Email verified. Complete your registration.");
  });

  // Same operation as step 1, with the answer 200 (§4.3).
  router.post("/resend-verification", async (req, res) => {
    const { email } = parseBody(resendVerificationSchema, req.body);
    await services.pending.requestVerification(email);
    sendSuccess(res, { accepted: true }, GENERIC_MESSAGE);
  });

  // Step 3 (§4.3a): the account is created from the completer's own data. 201 always means a NEW account.
  router.post("/teacher/complete-registration", async (req, res) => {
    const input = parseBody(completeRegistrationSchema, req.body);
    const user = await services.registration.completeRegistration(input);
    sendSuccess(res, { user }, "Registration completed. Your account is waiting for approval.", 201);
  });

  // ---------------------------------------------------------------- students (Sprint 3 contract §P)

  // Whether the adult student registration is open, so the Frontend never shows a form the server would refuse.
  // Read-only, public, no personal data (documented S-3 extension G-D-09).
  router.get("/student/registration-status", (_req, res) => {
    const enabled = services.students.enabled;
    sendSuccess(res, { enabled, allowedAgeCategories: enabled ? [...ALLOWED_STUDENT_AGE_CATEGORIES] : [] });
  });

  // Step 1 for students: the release gate and the age category first (403, nothing written, no email), then exactly the
  // teacher step 1 — generic 202, no enumeration, the email attempt not awaited.
  router.post("/student/register", async (req, res) => {
    const { email, ageCategory } = parseBody(registerStudentSchema, req.body);
    assertStudentRegistrationOpen(services.students.enabled);
    assertAdultCategory(ageCategory);
    await services.pending.requestVerification(email, "student");
    sendSuccess(res, { accepted: true }, GENERIC_MESSAGE, 202);
  });

  // Step 3 for students. The failed-code budgets run here (after parsing: the per-registration key needs the token).
  router.post("/student/complete-registration", codeLimits.perIp.middleware, codeLimits.perIdentity.middleware, async (req, res) => {
    const input = parseBody(completeStudentRegistrationSchema, req.body);
    try {
      const result = await services.students.completeRegistration(input);
      sendSuccess(res, result, "Registration completed.", 201);
    } catch (error) {
      if (error instanceof AppError && error.code === "INVALID_GROUP_CODE") markGroupCodeFailure(res);
      throw error;
    }
  });

  // Login (§4.4). The IP-level limiter already ran before parsing; the per-(email, IP) one runs here, after it. Failures
  // (HTTP 401) are counted; successes and the 403 status gates are not. Sets the cookie on success only.
  router.post("/login", loginPerEmail, async (req, res) => {
    const { email, password } = parseBody(loginSchema, req.body);
    const presented = readSessionCookie(req);
    const result = await services.login.login({
      email,
      password,
      presentedToken: presented.state === "valid" ? presented.value : null,
      client: { ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null },
    });
    // A presented-but-invalid cookie is simply replaced by the new one; a valid one was revoked by the service.
    setSessionCookie(res, result.session.token, result.session.maxAgeSeconds);
    sendSuccess(res, { user: result.user }, "Logged in successfully");
  });

  // Logout (§4.5): idempotent. A missing, expired, revoked or unknown session still gets 200 and the clearing cookie.
  router.post("/logout", async (req, res) => {
    parseBody(logoutSchema, req.body);
    const cookie = readSessionCookie(req);
    if (cookie.state === "valid") await services.sessions.revokeByToken(cookie.value);
    clearSessionCookie(res);
    sendSuccess(res, null, "Logged out");
  });

  // Current user (§4.6). The ONLY GET behind requireAuth: the server checks the session, revalidates the user and
  // may renew the cookie (Frontend-originated requests only). Nothing the client sends decides role or status.
  router.get("/me", services.auth.requireAuth, async (req, res) => {
    const auth = req.auth;
    if (!auth) throw new AppError(401, "UNAUTHENTICATED", "Authentication required");
    const profile = auth.user.role === "teacher" ? await TeacherProfile.findOne({ userId: auth.user._id }).lean() : null;
    if (auth.user.role === "teacher" && !profile) {
      logger.error(`auth.integrity.missing_profile userId=${auth.user._id.toString()}`);
      throw new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
    }
    sendSuccess(res, { user: toAuthUser(auth.user, profile) });
  });

  return router;
}

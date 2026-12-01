import cors from "cors";
import express, { type Express } from "express";

import { env } from "./config/env.js";
import { configureTrustProxy } from "./config/trust-proxy.js";
import { ADMIN_MOUNT_PATH, AUTH_MOUNT_PATH, configureBodyParsers, CONTENT_UPLOAD_MOUNT_PATH, STUDENT_MOUNT_PATH, SUBMISSION_UPLOAD_MOUNT_PATH, TEACHER_MOUNT_PATH } from "./middlewares/body-parsers.js";
import type { ContentModule } from "./modules/content/content.module.js";
import { requirePdfContentType } from "./modules/content/content.routes.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFoundHandler } from "./middlewares/not-found.js";
import { createAuthRateLimiters, createGroupCodeLimiters, type GroupCodeLimiters } from "./middlewares/rate-limit.js";
import { noStore, originGuard, requireJsonContentType } from "./middlewares/security.js";
import type { AdminRateLimiters, StudentRateLimiters, TeacherGroupRateLimiters } from "./middlewares/rate-limit.js";
import type { MembershipsService } from "./modules/memberships/memberships.service.js";
import type { TeacherApprovalService } from "./modules/admin/teacher-approval.service.js";
import type { AdminStudentsService } from "./modules/admin/admin-students.service.js";
import type { AdminStudentStatusService } from "./modules/admin/admin-student-status.service.js";
import type { AuditService } from "./modules/audit/audit.service.js";
import type { TeacherGroupsService } from "./modules/groups/teacher-groups.service.js";
import type { AuthServices } from "./modules/auth/auth.routes.js";
import { createApiV1Router } from "./modules/index.js";
import type { AssignmentModule } from "./modules/assignments/assignment.module.js";
import { requireSubmissionPdfContentType } from "./modules/assignments/assignment.routes.js";
import type { QaModule } from "./modules/qa/qa.module.js";
import type { QuizModule } from "./modules/quizzes/quiz.module.js";
import type { AnnouncementModule } from "./modules/announcements/announcement.module.js";
import type { NotificationModule } from "./modules/notifications/notification.module.js";

export interface AppOptions {
  /** Replaces the default authentication services (tests: clock, mail stand-in, fault injection). */
  auth?: AuthServices;
  /** Replaces the admin teacher-approval service (tests: a clock). Defaults to one bound to `auth.sessions`. */
  adminTeachers?: TeacherApprovalService;
  /** Replaces the per-admin rate limiters (tests: a clock). Defaults to fresh in-memory limiters per app. */
  adminRateLimiters?: AdminRateLimiters;
  /** Replaces the admin student directory service (tests: a readiness guard stand-in). */
  adminStudents?: AdminStudentsService;
  /** Replaces the student suspension / reactivation service (tests: a clock, an audit stand-in). */
  adminStudentStatus?: AdminStudentStatusService;
  /** Replaces the shared audit service of the admin API (tests: a clock, a readiness gate stand-in, fault injection). */
  adminAudit?: AuditService;
  /** Replaces the teacher groups service (tests: an injected code generator). */
  teacherGroups?: TeacherGroupsService;
  /** Replaces the per-teacher rate limiters (tests: a clock). */
  teacherRateLimiters?: TeacherGroupRateLimiters;
  /** Replaces the memberships service (tests: a clock, fault injection, a notifier). */
  memberships?: MembershipsService;
  /** Replaces the per-student rate limiters (tests: a clock). */
  studentRateLimiters?: StudentRateLimiters;
  /** Replaces the educational content module (tests: temporary storage, a clock, fault injection). */
  content?: ContentModule;
  /** Replaces the Sprint 5 quiz module (tests: a clock, an index guard stand-in). */
  quizzes?: QuizModule;
  /** Replaces the Sprint 6 assignments module (tests: a clock, a temporary submission storage, an index guard stand-in). */
  assignments?: AssignmentModule;
  /** Replaces the Sprint 6 private Q&A module (tests: a clock, an index guard stand-in). */
  qa?: QaModule;
  /** Replaces the Sprint 7 announcements module. */
  announcements?: AnnouncementModule;
  /** Replaces the Sprint 7 notifications module. */
  notifications?: NotificationModule;
  /** Clock of the IP-level `/auth` limiters (tests only; default `Date.now`). */
  authRateLimiterNow?: () => number;
  /** Replaces the failed group-code budgets shared by registration completion and joining (tests: a clock). */
  groupCodeLimiters?: GroupCodeLimiters;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  configureTrustProxy(app, env.TRUST_PROXY);

  // Only the configured Frontend origin is allowed. `credentials: true` lets the
  // browser send/receive cookies later (authentication is not implemented yet).
  app.use(
    cors({
      // Reflect the origin only when it matches exactly; other origins (and
      // non-browser clients without an Origin header) get no CORS headers.
      origin: (origin, callback) => callback(null, origin === env.FRONTEND_URL),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      // Contract §2.12: the Frontend sends JSON, so Content-Type is the only request header
      // allowed; Retry-After must be readable by the browser on 429 responses.
      allowedHeaders: ["Content-Type"],
      exposedHeaders: ["Retry-After"],
      maxAge: 600,
    }),
  );

  // Guard order for unsafe requests (contract §2.11.2):
  //   origin check → JSON content type (auth paths) → rate limit → body parsing → handler.
  // A request rejected by an earlier guard has no side effects.
  app.use(AUTH_MOUNT_PATH, noStore);
  app.use(ADMIN_MOUNT_PATH, noStore);
  app.use(TEACHER_MOUNT_PATH, noStore);
  app.use(STUDENT_MOUNT_PATH, noStore);
  app.use(CONTENT_UPLOAD_MOUNT_PATH, noStore);
  app.use(SUBMISSION_UPLOAD_MOUNT_PATH, noStore);
  app.use(originGuard);
  app.use(AUTH_MOUNT_PATH, requireJsonContentType);
  app.use(ADMIN_MOUNT_PATH, requireJsonContentType);
  app.use(TEACHER_MOUNT_PATH, requireJsonContentType);
  app.use(STUDENT_MOUNT_PATH, requireJsonContentType);
  // Uploads accept `application/pdf` only (the one non-JSON write of the API).
  app.use(CONTENT_UPLOAD_MOUNT_PATH, requirePdfContentType);
  app.use(SUBMISSION_UPLOAD_MOUNT_PATH, requireSubmissionPdfContentType);

  // IP-level limits (§2.10). Mounted with `app.use` so they stay middleware (not routes): the
  // GET allow-list of §2.11.3 S-3 is about routes. Each limiter filters by method and exact path.
  const limits = createAuthRateLimiters(options.authRateLimiterNow);
  app.use(`${AUTH_MOUNT_PATH}/teacher/register`, limits.register.middleware);
  app.use(`${AUTH_MOUNT_PATH}/verify-email`, limits.verifyEmail.middleware);
  app.use(`${AUTH_MOUNT_PATH}/teacher/complete-registration`, limits.completeRegistration.middleware);
  app.use(`${AUTH_MOUNT_PATH}/resend-verification`, limits.resendVerification.middleware);
  app.use(`${AUTH_MOUNT_PATH}/student/register`, limits.studentRegister.middleware);
  app.use(`${AUTH_MOUNT_PATH}/student/complete-registration`, limits.studentCompleteRegistration.middleware);
  app.use(`${AUTH_MOUNT_PATH}/student/registration-status`, limits.studentRegistrationStatus.middleware);
  app.use(`${AUTH_MOUNT_PATH}/login`, limits.login.middleware);
  app.use(`${AUTH_MOUNT_PATH}/logout`, limits.logout.middleware);
  app.use(`${AUTH_MOUNT_PATH}/me`, limits.me.middleware);

  configureBodyParsers(app);

  // One instance for every route that accepts a group code (OD-S3-09: one IP budget).
  const groupCode = options.groupCodeLimiters ?? createGroupCodeLimiters();
  app.use("/api/v1", createApiV1Router(options.auth, { loginPerEmail: limits.loginPerEmail.middleware, groupCode }, options.adminTeachers, options.adminRateLimiters, {
      ...(options.teacherGroups ? { groups: options.teacherGroups } : {}),
      ...(options.teacherRateLimiters ? { limits: options.teacherRateLimiters } : {}),
    }, {
      codeLimits: groupCode,
      ...(options.memberships ? { memberships: options.memberships } : {}),
      ...(options.studentRateLimiters ? { limits: options.studentRateLimiters } : {}),
    }, options.content, options.adminStudents, options.adminStudentStatus, options.adminAudit, options.quizzes, options.assignments, options.qa, options.announcements, options.notifications));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

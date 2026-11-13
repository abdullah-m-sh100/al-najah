import { Router } from "express";

import type { AdminRateLimiters, GroupCodeLimiters, StudentRateLimiters, TeacherGroupRateLimiters } from "../middlewares/rate-limit.js";
import { createAdminRouter } from "./admin/admin.routes.js";
import { createTeacherApprovalService, type TeacherApprovalService } from "./admin/teacher-approval.service.js";
import { createAuthRouter, createAuthServices, type AuthRouterOptions, type AuthServices } from "./auth/auth.routes.js";
import { createTeacherRouter } from "./groups/teacher-groups.routes.js";
import { createTeacherGroupsService, type TeacherGroupsService } from "./groups/teacher-groups.service.js";
import { healthRouter } from "./health/health.routes.js";
import { env } from "../config/env.js";
import { buildLoginUrl, createMailService } from "./mail/mail.service.js";
import { createMailMembershipNotifier } from "./memberships/membership-notifier.js";
import { createMembershipsService, type MembershipsService } from "./memberships/memberships.service.js";
import { createStudentRouter } from "./memberships/student.routes.js";

/**
 * Aggregates all feature routers. Mounted at /api/v1 by app.ts.
 * The authentication services are injectable so tests can supply a clock, a mail stand-in and fault injection.
 * The admin API uses the SAME session service and middleware as `/auth` (one source of truth for sessions).
 */
export function createApiV1Router(
  auth: AuthServices = createAuthServices(),
  authOptions: AuthRouterOptions = {},
  teachers: TeacherApprovalService = createTeacherApprovalService({ sessions: auth.sessions }),
  adminLimits?: AdminRateLimiters,
  teacher: { groups?: TeacherGroupsService; limits?: TeacherGroupRateLimiters } = {},
  student: { memberships?: MembershipsService; limits?: StudentRateLimiters; codeLimits?: GroupCodeLimiters } = {},
): Router {
  // ONE memberships service for both sides, so a teacher decision and a student action share the same rules.
  const memberships =
    student.memberships ??
    createMembershipsService({
      notify: createMailMembershipNotifier(createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX }), buildLoginUrl(env.FRONTEND_URL)),
    });
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(auth, authOptions));
  router.use("/admin", createAdminRouter(auth.auth, teachers, adminLimits));
  router.use("/teacher", createTeacherRouter(auth.auth, teacher.groups ?? createTeacherGroupsService(), teacher.limits, memberships));
  router.use("/student", createStudentRouter(auth.auth, memberships, student.limits, student.codeLimits ?? authOptions.groupCode));
  return router;
}

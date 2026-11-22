import { Router } from "express";

import type { AdminRateLimiters, GroupCodeLimiters, StudentRateLimiters, TeacherGroupRateLimiters } from "../middlewares/rate-limit.js";
import { createAdminRouter } from "./admin/admin.routes.js";
import { createAdminStudentStatusService, type AdminStudentStatusService } from "./admin/admin-student-status.service.js";
import { createAdminStudentsService, type AdminStudentsService } from "./admin/admin-students.service.js";
import { createTeacherApprovalService, type TeacherApprovalService } from "./admin/teacher-approval.service.js";
import { createAuditService, type AuditService } from "./audit/audit.service.js";
import { createAuthRouter, createAuthServices, type AuthRouterOptions, type AuthServices } from "./auth/auth.routes.js";
import { createTeacherRouter } from "./groups/teacher-groups.routes.js";
import { createTeacherGroupsService, type TeacherGroupsService } from "./groups/teacher-groups.service.js";
import { healthRouter } from "./health/health.routes.js";
import { createContentModule, type ContentModule } from "./content/content.module.js";
import { createAssignmentModule, type AssignmentModule } from "./assignments/assignment.module.js";
import { createStudentAssignmentRouter, createSubmissionUploadRouter, registerTeacherAssignmentRoutes } from "./assignments/assignment.routes.js";
import { createQaModule, type QaModule } from "./qa/qa.module.js";
import { createStudentQaRouter, registerTeacherQaRoutes } from "./qa/qa.routes.js";
import { createQuizModule, type QuizModule } from "./quizzes/quiz.module.js";
import { createStudentQuizRouter, registerTeacherQuizRoutes } from "./quizzes/quiz.routes.js";
import { createContentUploadRouter, registerStudentContentRoutes, registerTeacherContentRoutes } from "./content/content.routes.js";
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
  teachers?: TeacherApprovalService,
  adminLimits?: AdminRateLimiters,
  teacher: { groups?: TeacherGroupsService; limits?: TeacherGroupRateLimiters } = {},
  student: { memberships?: MembershipsService; limits?: StudentRateLimiters; codeLimits?: GroupCodeLimiters } = {},
  content: ContentModule = createContentModule(),
  adminStudents?: AdminStudentsService,
  adminStudentStatus?: AdminStudentStatusService,
  adminAudit?: AuditService,
  quizzes: QuizModule = createQuizModule(),
  assignments: AssignmentModule = createAssignmentModule(),
  qa: QaModule = createQaModule(),
): Router {
  // ONE audit service for the whole admin API: the student status actions (strict: 503 without the index), the teacher
  // decisions (best effort) and the log reading share it, so they share one readiness answer.
  const audit = adminAudit ?? createAuditService();
  const teacherApproval = teachers ?? createTeacherApprovalService({ sessions: auth.sessions, audit });
  // ONE memberships service for both sides, so a teacher decision and a student action share the same rules.
  const memberships =
    student.memberships ??
    createMembershipsService({
      notify: createMailMembershipNotifier(createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX }), buildLoginUrl(env.FRONTEND_URL)),
    });
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(auth, authOptions));
  // The status actions use the SAME session service as `/auth` and the same directory service for their answer.
  const directory = adminStudents ?? createAdminStudentsService();
  const studentStatus = adminStudentStatus ?? createAdminStudentStatusService({ sessions: auth.sessions, students: directory, audit });
  router.use("/admin", createAdminRouter(auth.auth, teacherApproval, adminLimits, directory, studentStatus, audit));
  // Sprint 4: content routes are added to the same routers, so they inherit the auth chain and the read budgets.
  const teacherRouter = createTeacherRouter(auth.auth, teacher.groups ?? createTeacherGroupsService(), teacher.limits, memberships);
  registerTeacherContentRoutes(teacherRouter, content.teacher, content.uploads, content.storage, content.limits);
  // Sprint 5: quiz routes. The teacher ones join the teacher router; the student ones have their own router, mounted FIRST so
  // the Sprint 3 student router's 30-per-hour join/leave budget never throttles autosave (contract §10).
  registerTeacherQuizRoutes(teacherRouter, quizzes.teacher, quizzes.limits);
  // Sprint 6: assignments, submissions and the private Q&A — same pattern (teacher routes on the teacher router, student routes on
  // their own routers mounted BEFORE the Sprint 3 student router, the PDF upload on its own raw-body mount).
  registerTeacherAssignmentRoutes(teacherRouter, assignments.teacher, assignments.storage, assignments.limits);
  registerTeacherQaRoutes(teacherRouter, qa.teacher, qa.limits);
  const studentRouter = createStudentRouter(auth.auth, memberships, student.limits, student.codeLimits ?? authOptions.groupCode);
  registerStudentContentRoutes(studentRouter, content.student, content.storage);
  router.use("/teacher", teacherRouter);
  router.use("/student/quizzes", createStudentQuizRouter(auth.auth, quizzes.student, quizzes.limits));
  router.use("/student/assignments", createStudentAssignmentRouter(auth.auth, assignments.student, assignments.storage, assignments.limits));
  router.use("/student/qa", createStudentQaRouter(auth.auth, qa.student, qa.limits));
  router.use("/student", studentRouter);
  router.use("/content-uploads", createContentUploadRouter(auth.auth, content.uploads, content.limits));
  router.use("/submission-uploads", createSubmissionUploadRouter(auth.auth, assignments.uploads, assignments.limits));
  return router;
}

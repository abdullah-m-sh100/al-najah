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
import { createAnnouncementModule, type AnnouncementModule } from "./announcements/announcement.module.js";
import { registerStudentAnnouncementRoutes, registerTeacherAnnouncementRoutes } from "./announcements/announcement.routes.js";
import { createNotificationModule, type NotificationModule } from "./notifications/notification.module.js";
import { createStudentNotificationRouter, registerNotificationRoutes } from "./notifications/notification.routes.js";
import { notifyGroupEvent } from "./notifications/notification-dispatcher.js";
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
  content?: ContentModule,
  adminStudents?: AdminStudentsService,
  adminStudentStatus?: AdminStudentStatusService,
  adminAudit?: AuditService,
  quizzes?: QuizModule,
  assignments?: AssignmentModule,
  qa?: QaModule,
  announcements?: AnnouncementModule,
  notifications?: NotificationModule,
): Router {
  const notif = notifications ?? createNotificationModule();
  const ann = announcements ?? createAnnouncementModule(notif.dispatcher);
  const actualContent = content ?? createContentModule({ notifier: notif.dispatcher });
  const actualQuizzes = quizzes ?? createQuizModule({ notifier: notif.dispatcher });
  const actualAssignments = assignments ?? createAssignmentModule({ notifier: notif.dispatcher });
  const actualQa = qa ?? createQaModule({ notifier: notif.dispatcher });

  // ONE audit service for the whole admin API: the student status actions (strict: 503 without the index), the teacher
  // decisions (best effort) and the log reading share it, so they share one readiness answer.
  const audit = adminAudit ?? createAuditService();
  const teacherApproval = teachers ?? createTeacherApprovalService({ sessions: auth.sessions, audit });
  // ONE memberships service for both sides, so a teacher decision and a student action share the same rules.
  const mailNotifier = createMailMembershipNotifier(createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX }), buildLoginUrl(env.FRONTEND_URL));
  const memberships =
    student.memberships ??
    createMembershipsService({
      // The in-app notification first (it never throws), then the Sprint 3 decision email, whose failure still reaches the
      // memberships service and is logged there.
      notify: async (event) => {
        if (event.decision === "approved") {
          await notifyGroupEvent(notif.dispatcher, event.groupId, (groupName) => ({
            type: "membership_approved",
            membershipId: event.membershipId,
            groupId: event.groupId,
            groupName,
            studentId: event.studentId,
          }));
        }
        await mailNotifier(event);
      },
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
  registerTeacherContentRoutes(teacherRouter, actualContent.teacher, actualContent.uploads, actualContent.storage, actualContent.limits);
  // Sprint 5: quiz routes. The teacher ones join the teacher router; the student ones have their own router, mounted FIRST so
  // the Sprint 3 student router's 30-per-hour join/leave budget never throttles autosave (contract §10).
  registerTeacherQuizRoutes(teacherRouter, actualQuizzes.teacher, actualQuizzes.limits);
  // Sprint 6: assignments, submissions and the private Q&A — same pattern (teacher routes on the teacher router, student routes on
  // their own routers mounted BEFORE the Sprint 3 student router, the PDF upload on its own raw-body mount).
  registerTeacherAssignmentRoutes(teacherRouter, actualAssignments.teacher, actualAssignments.storage, actualAssignments.limits);
  registerTeacherQaRoutes(teacherRouter, actualQa.teacher, actualQa.limits);
  // Sprint 7: announcements & notifications
  registerTeacherAnnouncementRoutes(teacherRouter, ann.service, ann.limits);
  registerNotificationRoutes(teacherRouter, notif.service, notif.limits);

  const studentRouter = createStudentRouter(auth.auth, memberships, student.limits, student.codeLimits ?? authOptions.groupCode);
  registerStudentContentRoutes(studentRouter, actualContent.student, actualContent.storage);
  registerStudentAnnouncementRoutes(studentRouter, ann.service, ann.limits);

  router.use("/teacher", teacherRouter);
  router.use("/student/quizzes", createStudentQuizRouter(auth.auth, actualQuizzes.student, actualQuizzes.limits));
  router.use("/student/assignments", createStudentAssignmentRouter(auth.auth, actualAssignments.student, actualAssignments.storage, actualAssignments.limits));
  router.use("/student/qa", createStudentQaRouter(auth.auth, actualQa.student, actualQa.limits));
  router.use("/student/notifications", createStudentNotificationRouter(auth.auth, notif.service, notif.limits));
  router.use("/student", studentRouter);
  router.use("/content-uploads", createContentUploadRouter(auth.auth, actualContent.uploads, actualContent.limits));
  router.use("/submission-uploads", createSubmissionUploadRouter(auth.auth, actualAssignments.uploads, actualAssignments.limits));
  return router;
}

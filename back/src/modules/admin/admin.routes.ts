import { Router } from "express";

import { createAdminRateLimiters, type AdminRateLimiters } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import { auditListQuerySchema } from "../audit/audit.schemas.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { createAdminStudentStatusService, type AdminStudentStatusService } from "./admin-student-status.service.js";
import { reactivateStudentSchema, suspendStudentSchema } from "./admin-student-status.schemas.js";
import { createAdminStudentsService, type AdminStudentsService } from "./admin-students.service.js";
import { listStudentsQuerySchema, studentIdParamsSchema, studentMembershipsQuerySchema } from "./admin-students.schemas.js";
import {
  approveTeacherSchema,
  listTeachersQuerySchema,
  rejectTeacherSchema,
  teacherIdParamsSchema,
} from "./admin-teachers.schemas.js";
import type { TeacherApprovalService } from "./teacher-approval.service.js";

/**
 * `/api/v1/admin` — admin-only management API (Sprint 2 teacher-approval contract §4).
 *
 * EVERY route below sits behind `requireAuth → requireRole("admin") → requireApproved`, mounted once for the whole
 * router, so a route added later cannot forget it. A session alone is not enough; the role and status are read from
 * the database on every request (Sprint 1 S-6), never from the client. State changes are POST only: there is no GET
 * that changes anything, and a GET on an action path is `404 NOT_FOUND`.
 *
 * Sprint 4.5 P1 adds the READ-ONLY student directory (`GET /students`, `/students/:id`, `/students/:id/memberships`): three
 * GET routes. Sprint 4.5 P2-B adds the only two student mutations, both POST: `/students/:id/suspend` and
 * `/students/:id/reactivate` (approved <-> suspended, audited). There is no student deletion and no other student write.
 * Sprint 4.5 P2-C adds the READ-ONLY audit log (`GET /audit-log`): there is no route that changes or removes an event.
 */
export function createAdminRouter(
  auth: AuthMiddleware,
  teachers: TeacherApprovalService,
  limits: AdminRateLimiters = createAdminRateLimiters(),
  students: AdminStudentsService = createAdminStudentsService(),
  studentStatus: AdminStudentStatusService,
  audit: Pick<AuditService, "list">,
): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("admin"), auth.requireApproved);
  // Per-admin budgets (TA-D-12), AFTER the auth chain: anonymous, student and teacher requests are answered 401/403
  // and never consume an admin's budget; the key is the validated admin id, never client input.
  router.use(limits.read.middleware, limits.write.middleware);

  router.get("/teachers", async (req, res) => {
    const query = parseBody(listTeachersQuerySchema, { ...req.query });
    sendSuccess(res, await teachers.list(query));
  });

  router.get("/teachers/:id", async (req, res) => {
    const { id } = parseBody(teacherIdParamsSchema, { id: req.params.id });
    sendSuccess(res, { teacher: await teachers.get(id) });
  });

  // ---- Sprint 4.5 P1: the student directory (read only) ----
  router.get("/students", async (req, res) => {
    const query = parseBody(listStudentsQuerySchema, { ...req.query });
    sendSuccess(res, await students.list(query));
  });

  router.get("/students/:id", async (req, res) => {
    const { id } = parseBody(studentIdParamsSchema, { id: req.params.id });
    sendSuccess(res, await students.get(id));
  });

  router.get("/students/:id/memberships", async (req, res) => {
    const { id } = parseBody(studentIdParamsSchema, { id: req.params.id });
    const query = parseBody(studentMembershipsQuerySchema, { ...req.query });
    sendSuccess(res, await students.memberships(id, query));
  });

  // ---- Sprint 4.5 P2-B: student suspension and reactivation (POST only; the shared admin write budget applies) ----
  router.post("/students/:id/suspend", async (req, res) => {
    const { id } = parseBody(studentIdParamsSchema, { id: req.params.id });
    const { reason } = parseBody(suspendStudentSchema, req.body);
    const result = await studentStatus.suspend(id, (req.auth as NonNullable<typeof req.auth>).user._id, reason);
    sendSuccess(res, result, "Student suspended");
  });

  router.post("/students/:id/reactivate", async (req, res) => {
    const { id } = parseBody(studentIdParamsSchema, { id: req.params.id });
    const { reason } = parseBody(reactivateStudentSchema, req.body);
    const result = await studentStatus.reactivate(id, (req.auth as NonNullable<typeof req.auth>).user._id, reason ?? null);
    sendSuccess(res, result, "Student reactivated");
  });

  router.post("/teachers/:id/approve", async (req, res) => {
    const { id } = parseBody(teacherIdParamsSchema, { id: req.params.id });
    parseBody(approveTeacherSchema, req.body);
    const teacher = await teachers.approve(id, (req.auth as NonNullable<typeof req.auth>).user._id);
    sendSuccess(res, { teacher }, "Teacher approved");
  });

  router.post("/teachers/:id/reject", async (req, res) => {
    const { id } = parseBody(teacherIdParamsSchema, { id: req.params.id });
    const { reason } = parseBody(rejectTeacherSchema, req.body);
    const teacher = await teachers.reject(id, (req.auth as NonNullable<typeof req.auth>).user._id, reason);
    sendSuccess(res, { teacher }, "Teacher rejected");
  });

  // ---- Sprint 4.5 P2-C: the audit log (read only; no readiness gate: an absent log is an empty page) ----
  router.get("/audit-log", async (req, res) => {
    const query = parseBody(auditListQuerySchema, { ...req.query });
    // The internal reasons are for administrators only: this admin route is the one place they are returned.
    sendSuccess(res, await audit.list(query, { includeReason: true }));
  });

  return router;
}

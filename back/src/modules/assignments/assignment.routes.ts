import { Router, type Request, type RequestHandler } from "express";
import type { Types } from "mongoose";

import { authenticatedUserKey, createRateLimiter } from "../../middlewares/rate-limit.js";
import { sendError, sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import type { ContentStorage } from "../content/content-storage.js";
import type { AttachmentLean } from "../content/content.mapper.js";
import { sendPdf } from "../content/content.routes.js";
import { ASSIGNMENT_LIMITS } from "./assignment.constants.js";
import {
  createAssignmentSchema,
  fileQuerySchema,
  gradeSchema,
  idParamsSchema,
  listQuerySchema,
  publishAssignmentSchema,
  studentListQuerySchema,
  submissionParamsSchema,
  submitTextSchema,
  updateAssignmentSchema,
  uploadQuerySchema,
} from "./assignment.schemas.js";
import type { StudentAssignmentService } from "./student-assignment.service.js";
import type { SubmissionUploadService } from "./submission-upload.service.js";
import type { SubmissionFileRef, TeacherAssignmentService } from "./teacher-assignment.service.js";

/**
 * Assignment routes (Sprint 6 contract §10). Teacher routes are added to the EXISTING `/teacher` router (auth chain,
 * Origin/JSON guards and read budget inherited). Student routes have their OWN router at `/student/assignments`, mounted
 * before the Sprint 3 student router (its 30-per-hour join/leave budget must not apply). The PDF upload has its own mount
 * (`/submission-uploads`) because its body is not JSON. State changes are POST. No route accepts a student, teacher, status,
 * score, time or author from the client.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface AssignmentRateLimiters {
  /** Teacher writes: 120 per minute per teacher (in memory, per process). */
  teacherWrite: ReturnType<typeof createRateLimiter>;
  studentRead: ReturnType<typeof createRateLimiter>;
  /** Text submissions / replacements: 60 per hour per student. */
  studentWrite: ReturnType<typeof createRateLimiter>;
  /** PDF uploads: 20 per hour per student. */
  upload: ReturnType<typeof createRateLimiter>;
}

export function createAssignmentRateLimiters(now?: () => number): AssignmentRateLimiters {
  const clock = now ? { now } : {};
  return {
    teacherWrite: createRateLimiter({ name: "assignment-teacher-write", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    studentRead: createRateLimiter({ name: "assignment-student-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    studentWrite: createRateLimiter({ name: "assignment-student-write", windowMs: HOUR, max: 60, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    upload: createRateLimiter({ name: "assignment-upload", windowMs: HOUR, max: 20, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

/** A download needs only the opaque key and the name to offer; `sendPdf` is the Sprint 4 streamer (private, no-store). */
const asAttachment = (ref: SubmissionFileRef): AttachmentLean => ref as unknown as AttachmentLean;

export function registerTeacherAssignmentRoutes(router: Router, svc: TeacherAssignmentService, storage: ContentStorage, limits: AssignmentRateLimiters): void {
  const write = limits.teacherWrite.middleware;

  router.get("/groups/:id/assignments", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await svc.list(userOf(req), id, query));
  });

  router.post("/groups/:id/assignments", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(createAssignmentSchema, req.body);
    sendSuccess(res, { assignment: await svc.create(userOf(req), id, input) }, "Assignment created", 201);
  });

  router.get("/assignments/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, await svc.get(userOf(req), id));
  });

  router.post("/assignments/:id/update", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(updateAssignmentSchema, req.body);
    sendSuccess(res, { assignment: await svc.update(userOf(req), id, input) }, "Assignment updated");
  });

  router.post("/assignments/:id/publish", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { revision } = parseBody(publishAssignmentSchema, req.body);
    sendSuccess(res, { assignment: await svc.publish(userOf(req), id, revision) }, "Assignment published");
  });

  router.get("/assignments/:id/submissions", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await svc.submissions(userOf(req), id, query));
  });

  router.get("/assignments/:id/submissions/:submissionId", async (req, res) => {
    const { id, submissionId } = parseBody(submissionParamsSchema, { id: req.params.id, submissionId: req.params.submissionId });
    sendSuccess(res, await svc.submission(userOf(req), id, submissionId));
  });

  router.get("/assignments/:id/submissions/:submissionId/file", async (req, res) => {
    const { id, submissionId } = parseBody(submissionParamsSchema, { id: req.params.id, submissionId: req.params.submissionId });
    const { download } = parseBody(fileQuerySchema, { ...req.query });
    await sendPdf(res, storage, asAttachment(await svc.fileOf(userOf(req), id, submissionId)), download === "1");
  });

  router.post("/assignments/:id/submissions/:submissionId/grade", write, async (req, res) => {
    const { id, submissionId } = parseBody(submissionParamsSchema, { id: req.params.id, submissionId: req.params.submissionId });
    const input = parseBody(gradeSchema, req.body);
    sendSuccess(res, { submission: await svc.grade(userOf(req), id, submissionId, input) }, "Submission graded");
  });
}

/** `/api/v1/student/assignments` — approved students only (`requireAuth → requireRole("student") → requireApproved`). */
export function createStudentAssignmentRouter(auth: AuthMiddleware, svc: StudentAssignmentService, storage: ContentStorage, limits: AssignmentRateLimiters): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  router.use(limits.studentRead.middleware, limits.studentWrite.middleware);

  router.get("/", async (req, res) => {
    const { groupId, ...query } = parseBody(studentListQuerySchema, { ...req.query });
    sendSuccess(res, await svc.list(userOf(req), groupId, query));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, { assignment: await svc.get(userOf(req), id) });
  });

  router.post("/:id/submission", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(submitTextSchema, req.body);
    sendSuccess(res, { submission: await svc.submitText(userOf(req), id, input) }, "Submission saved");
  });

  router.get("/:id/submission/file", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { download } = parseBody(fileQuerySchema, { ...req.query });
    await sendPdf(res, storage, asAttachment(await svc.fileOf(userOf(req), id)), download === "1");
  });

  return router;
}

/** Only `application/pdf` bodies reach the submission upload router (a JSON or form body is `415 SUBMISSION_FILE_INVALID_TYPE`). */
export const requireSubmissionPdfContentType: RequestHandler = (req, res, next) => {
  if (req.method !== "POST") return next();
  const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (type === "application/pdf") return next();
  res.setHeader("Connection", "close");
  sendError(res, 415, "SUBMISSION_FILE_INVALID_TYPE", "Only PDF files are accepted");
};

/** Reads what is left of a rejected upload body (bounded), so the client receives the error instead of a reset. */
async function drain(req: Request, limit: number): Promise<void> {
  if (req.readableEnded || req.destroyed) return;
  let seen = 0;
  try {
    for await (const chunk of req) {
      seen += (chunk as Buffer).length;
      if (seen > limit) {
        req.destroy();
        return;
      }
    }
  } catch {
    // the client went away
  }
}

/**
 * `POST /api/v1/submission-uploads/assignments/:id/pdf?revision=&filename=` — approved students only, raw PDF body ≤ 20 MiB.
 * Mounted on its own path (not under `/student`): `/student` accepts JSON bodies only.
 */
export function createSubmissionUploadRouter(auth: AuthMiddleware, uploads: SubmissionUploadService, limits: AssignmentRateLimiters): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  router.post("/assignments/:id/pdf", limits.upload.middleware, async (req, res) => {
    const header = req.headers["content-length"];
    const declared = header !== undefined && /^[0-9]{1,12}$/.test(header) ? Number(header) : null;
    try {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      const { revision, filename } = parseBody(uploadQuerySchema, { ...req.query });
      const submission = await uploads.upload({ studentId: userOf(req), assignmentId: id, revision, fileName: filename, declaredLength: declared, body: req });
      sendSuccess(res, { submission }, "PDF submitted", revision === 0 ? 201 : 200);
    } catch (error) {
      const tooLarge = declared !== null && declared > ASSIGNMENT_LIMITS.pdfMaxBytes;
      if (tooLarge) res.setHeader("Connection", "close");
      else await drain(req, ASSIGNMENT_LIMITS.pdfMaxBytes + 1024 * 1024);
      throw error;
    }
  });
  return router;
}

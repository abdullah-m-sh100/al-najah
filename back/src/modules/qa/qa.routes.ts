import { Router, type Request } from "express";
import type { Types } from "mongoose";

import { authenticatedUserKey, createRateLimiter } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { QA_LIMITS } from "./qa.constants.js";
import { editPostSchema, emptySchema, idParamsSchema, listQuerySchema, postBodySchema, studentCreateThreadSchema, studentThreadListQuerySchema, teacherCreateThreadSchema } from "./qa.schemas.js";
import type { StudentQaService } from "./student-qa.service.js";
import type { TeacherQaService } from "./teacher-qa.service.js";

/**
 * Private Q&A routes (Sprint 6 contract §10). Teacher routes are added to the EXISTING `/teacher` router (auth chain,
 * Origin/JSON guards and read budget inherited). Student routes have their OWN router at `/student/qa`, mounted before the
 * Sprint 3 student router. State changes are POST. No route accepts a student, teacher, author or role from the client;
 * the one id a teacher sends to address a student is a membership id.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface QaRateLimiters {
  teacherWrite: ReturnType<typeof createRateLimiter>;
  studentRead: ReturnType<typeof createRateLimiter>;
  /** NEW posts of a student (a question or a reply): 20 per hour (S6-22b) — in memory, per process. Edits and deletes do not count. */
  studentPosts: ReturnType<typeof createRateLimiter>;
}

export function createQaRateLimiters(now?: () => number): QaRateLimiters {
  const clock = now ? { now } : {};
  return {
    teacherWrite: createRateLimiter({ name: "qa-teacher-write", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    studentRead: createRateLimiter({ name: "qa-student-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    studentPosts: createRateLimiter({ name: "qa-student-posts", windowMs: HOUR, max: QA_LIMITS.studentPostsPerHour, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

export function registerTeacherQaRoutes(router: Router, svc: TeacherQaService, limits: QaRateLimiters): void {
  const write = limits.teacherWrite.middleware;

  router.get("/groups/:id/qa/threads", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await svc.inbox(userOf(req), id, query));
  });

  router.post("/groups/:id/qa/threads", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(teacherCreateThreadSchema, req.body);
    sendSuccess(res, await svc.create(userOf(req), id, input), "Thread started", 201);
  });

  router.get("/qa/threads/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await svc.get(userOf(req), id, query));
  });

  router.post("/qa/threads/:id/posts", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(postBodySchema, req.body);
    sendSuccess(res, { post: await svc.reply(userOf(req), id, input) }, "Reply posted", 201);
  });

  router.post("/qa/threads/:id/delete", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    sendSuccess(res, { thread: await svc.deleteThread(userOf(req), id) }, "Thread deleted");
  });

  router.post("/qa/posts/:id/update", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(editPostSchema, req.body);
    sendSuccess(res, { post: await svc.editPost(userOf(req), id, input) }, "Post updated");
  });

  router.post("/qa/posts/:id/delete", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    sendSuccess(res, { post: await svc.deletePost(userOf(req), id) }, "Post deleted");
  });
}

/** `/api/v1/student/qa` — approved students only (`requireAuth → requireRole("student") → requireApproved`). */
export function createStudentQaRouter(auth: AuthMiddleware, svc: StudentQaService, limits: QaRateLimiters): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  router.use(limits.studentRead.middleware);

  router.get("/threads", async (req, res) => {
    const { groupId, ...query } = parseBody(studentThreadListQuerySchema, { ...req.query });
    sendSuccess(res, await svc.list(userOf(req), groupId, query));
  });

  router.post("/threads", limits.studentPosts.middleware, async (req, res) => {
    const input = parseBody(studentCreateThreadSchema, req.body);
    sendSuccess(res, await svc.create(userOf(req), input), "Question sent", 201);
  });

  router.get("/threads/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await svc.get(userOf(req), id, query));
  });

  router.post("/threads/:id/posts", limits.studentPosts.middleware, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(postBodySchema, req.body);
    sendSuccess(res, { post: await svc.reply(userOf(req), id, input) }, "Reply posted", 201);
  });

  router.post("/threads/:id/delete", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    sendSuccess(res, { thread: await svc.deleteThread(userOf(req), id) }, "Thread deleted");
  });

  router.post("/posts/:id/update", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(editPostSchema, req.body);
    sendSuccess(res, { post: await svc.editPost(userOf(req), id, input) }, "Post updated");
  });

  router.post("/posts/:id/delete", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    sendSuccess(res, { post: await svc.deletePost(userOf(req), id) }, "Post deleted");
  });

  return router;
}

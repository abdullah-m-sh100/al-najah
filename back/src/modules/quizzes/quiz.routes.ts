import { Router, type Request } from "express";
import type { Types } from "mongoose";

import { authenticatedUserKey, createRateLimiter } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { emptySchema as emptyBody } from "../content/content.schemas.js";
import {
  attemptParamsSchema,
  createQuizSchema,
  idParamsSchema,
  listQuerySchema,
  publishQuizSchema,
  saveAnswersSchema,
  studentListQuerySchema,
  updateQuizSchema,
} from "./quiz.schemas.js";
import type { StudentQuizService } from "./student-quiz.service.js";
import type { TeacherQuizService } from "./teacher-quiz.service.js";

/**
 * Quiz routes (Sprint 5 contract §10). Teacher routes are added to the EXISTING `/teacher` router (auth chain, Origin/JSON
 * guards and read budget inherited). Student routes have their OWN router, mounted at `/student/quizzes` before the
 * Sprint 3 student router: that router's 30-per-hour join/leave budget must not throttle autosave. Same auth chain.
 * State changes are POST (project convention). No route accepts a student, teacher, score, time or status from the client.
 */

const MINUTE = 60_000;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface QuizRateLimiters {
  /** Teacher quiz writes: 120 per minute per teacher (in memory, per process). */
  teacherWrite: ReturnType<typeof createRateLimiter>;
  studentRead: ReturnType<typeof createRateLimiter>;
  /** Start / autosave / submit: 120 per minute per student (autosave is frequent but bounded). */
  studentWrite: ReturnType<typeof createRateLimiter>;
}

export function createQuizRateLimiters(now?: () => number): QuizRateLimiters {
  const clock = now ? { now } : {};
  return {
    teacherWrite: createRateLimiter({ name: "quiz-teacher-write", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    studentRead: createRateLimiter({ name: "quiz-student-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    studentWrite: createRateLimiter({ name: "quiz-student-write", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

export function registerTeacherQuizRoutes(router: Router, quizzes: TeacherQuizService, limits: QuizRateLimiters): void {
  const write = limits.teacherWrite.middleware;

  router.get("/groups/:id/quizzes", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await quizzes.list(userOf(req), id, query));
  });

  router.post("/groups/:id/quizzes", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(createQuizSchema, req.body);
    sendSuccess(res, { quiz: await quizzes.create(userOf(req), id, input) }, "Quiz created", 201);
  });

  router.get("/quizzes/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, await quizzes.get(userOf(req), id));
  });

  router.post("/quizzes/:id/update", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(updateQuizSchema, req.body);
    sendSuccess(res, { quiz: await quizzes.update(userOf(req), id, input) }, "Quiz updated");
  });

  router.post("/quizzes/:id/publish", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { revision } = parseBody(publishQuizSchema, req.body);
    sendSuccess(res, { quiz: await quizzes.publish(userOf(req), id, revision) }, "Quiz published");
  });

  router.get("/quizzes/:id/attempts", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await quizzes.attempts(userOf(req), id, query));
  });

  router.get("/quizzes/:id/attempts/:attemptId", async (req, res) => {
    const { id, attemptId } = parseBody(attemptParamsSchema, { id: req.params.id, attemptId: req.params.attemptId });
    sendSuccess(res, await quizzes.attempt(userOf(req), id, attemptId));
  });
}

/** `/api/v1/student/quizzes` — approved students only (`requireAuth → requireRole("student") → requireApproved`). */
export function createStudentQuizRouter(auth: AuthMiddleware, quizzes: StudentQuizService, limits: QuizRateLimiters): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  router.use(limits.studentRead.middleware, limits.studentWrite.middleware);

  router.get("/", async (req, res) => {
    const { groupId, ...query } = parseBody(studentListQuerySchema, { ...req.query });
    sendSuccess(res, await quizzes.list(userOf(req), groupId, query));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, { quiz: await quizzes.get(userOf(req), id) });
  });

  router.post("/:id/start", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptyBody, req.body);
    const { outcome, payload } = await quizzes.start(userOf(req), id);
    sendSuccess(res, { ...payload, outcome }, outcome === "created" ? "Attempt started" : "Attempt resumed", outcome === "created" ? 201 : 200);
  });

  router.get("/:id/attempt", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, await quizzes.attempt(userOf(req), id));
  });

  router.post("/:id/attempt/answers", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(saveAnswersSchema, req.body);
    sendSuccess(res, await quizzes.saveAnswers(userOf(req), id, input), "Answers saved");
  });

  router.post("/:id/attempt/submit", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(saveAnswersSchema, req.body);
    sendSuccess(res, await quizzes.submit(userOf(req), id, input), "Attempt submitted");
  });

  router.get("/:id/result", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, await quizzes.result(userOf(req), id));
  });

  return router;
}

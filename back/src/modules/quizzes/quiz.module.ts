import type { Clock } from "../auth/clock.js";
import { createQuizIndexGuard } from "./quiz-access.js";
import { createQuizRateLimiters, type QuizRateLimiters } from "./quiz.routes.js";
import { createStudentQuizService, type StudentQuizService } from "./student-quiz.service.js";
import { createTeacherQuizService, type TeacherQuizService } from "./teacher-quiz.service.js";
import type { NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/** Sprint 5 wiring: one index guard shared by both services, an injectable clock, and the route budgets. */
export interface QuizModule {
  teacher: TeacherQuizService;
  student: StudentQuizService;
  limits: QuizRateLimiters;
}

export interface QuizModuleOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  limiterNow?: () => number;
  notifier?: NotificationDispatcher;
}

export function createQuizModule(options: QuizModuleOptions = {}): QuizModule {
  const ensureIndexes = options.ensureIndexes ?? createQuizIndexGuard();
  const clock = options.now ? { now: options.now } : {};
  return {
    teacher: createTeacherQuizService({ ...clock, ensureIndexes, notifier: options.notifier }),
    student: createStudentQuizService({ ...clock, ensureIndexes }),
    limits: createQuizRateLimiters(options.limiterNow),
  };
}

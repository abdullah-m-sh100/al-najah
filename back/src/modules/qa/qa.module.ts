import type { Clock } from "../auth/clock.js";
import { createQaIndexGuard } from "./qa-access.js";
import { createQaRateLimiters, type QaRateLimiters } from "./qa.routes.js";
import { createStudentQaService, type StudentQaService } from "./student-qa.service.js";
import { createTeacherQaService, type TeacherQaService } from "./teacher-qa.service.js";

/** Sprint 6 wiring for the private Q&A: one index guard shared by both services, an injectable clock, the route budgets. */
export interface QaModule {
  teacher: TeacherQaService;
  student: StudentQaService;
  limits: QaRateLimiters;
}

export interface QaModuleOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  limiterNow?: () => number;
}

export function createQaModule(options: QaModuleOptions = {}): QaModule {
  const ensureIndexes = options.ensureIndexes ?? createQaIndexGuard();
  const clock = options.now ? { now: options.now } : {};
  return {
    teacher: createTeacherQaService({ ...clock, ensureIndexes }),
    student: createStudentQaService({ ...clock, ensureIndexes }),
    limits: createQaRateLimiters(options.limiterNow),
  };
}

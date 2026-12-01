import type { Clock } from "../auth/clock.js";
import { defaultStorageDir } from "../content/content.module.js";
import { configuredStorageDir } from "../content/content.routes.js";
import type { ContentStorage } from "../content/content-storage.js";
import { createAssignmentIndexGuard } from "./assignment-access.js";
import { createAssignmentRateLimiters, type AssignmentRateLimiters } from "./assignment.routes.js";
import { createStudentAssignmentService, type StudentAssignmentService } from "./student-assignment.service.js";
import { configuredSubmissionDir, createSubmissionStorage, defaultSubmissionDir } from "./submission-storage.js";
import { createSubmissionUploadService, type SubmissionUploadService } from "./submission-upload.service.js";
import { createTeacherAssignmentService, type TeacherAssignmentService } from "./teacher-assignment.service.js";
import type { NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * Sprint 6 wiring for assignments: one index guard for all services, an injectable clock, the route budgets, and the
 * DEDICATED submission storage. Construction throws if the submission root and the lesson root could touch the same file
 * (contract §7), so a misconfiguration stops the API instead of exposing submissions to `content:cleanup`.
 */
export interface AssignmentModule {
  storage: ContentStorage;
  teacher: TeacherAssignmentService;
  student: StudentAssignmentService;
  uploads: SubmissionUploadService;
  limits: AssignmentRateLimiters;
}

export interface AssignmentModuleOptions {
  /** Tests / isolated E2E: a temporary folder. Default: `SUBMISSION_STORAGE_DIR`, else `back/.local-storage/submissions`. */
  submissionDir?: string;
  /** The lesson storage root, for the isolation check. Default: `CONTENT_STORAGE_DIR`, else `back/.local-storage`. */
  contentDir?: string;
  storage?: ContentStorage;
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  limiterNow?: () => number;
  maxBytes?: number;
  notifier?: NotificationDispatcher;
}

export function createAssignmentModule(options: AssignmentModuleOptions = {}): AssignmentModule {
  const contentRoot = options.contentDir ?? configuredStorageDir(defaultStorageDir());
  const storage = options.storage ?? createSubmissionStorage(options.submissionDir ?? configuredSubmissionDir(defaultSubmissionDir()), contentRoot);
  const ensureIndexes = options.ensureIndexes ?? createAssignmentIndexGuard();
  const clock = options.now ? { now: options.now } : {};
  return {
    storage,
    teacher: createTeacherAssignmentService({ ...clock, ensureIndexes, notifier: options.notifier }),
    student: createStudentAssignmentService({ ...clock, ensureIndexes }),
    uploads: createSubmissionUploadService({ storage, ...clock, ensureIndexes, ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}) }),
    limits: createAssignmentRateLimiters(options.limiterNow),
  };
}

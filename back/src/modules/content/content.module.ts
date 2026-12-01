import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Clock } from "../auth/clock.js";
import { createContentIndexGuard } from "./content-access.js";
import { createLocalContentStorage, type ContentStorage } from "./content-storage.js";
import { configuredStorageDir, createContentRateLimiters, type ContentRateLimiters } from "./content.routes.js";
import { createPdfUploadService, type PdfUploadService } from "./pdf-upload.service.js";
import { createStudentContentService, type StudentContentService } from "./student-content.service.js";
import { createTeacherContentService, type TeacherContentService } from "./teacher-content.service.js";
import type { NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/** `back/.local-storage`, wherever this file runs from (`src/modules/content` or `dist/modules/content`). */
export const defaultStorageDir = (): string => resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", ".local-storage");

export interface ContentModule {
  storage: ContentStorage;
  teacher: TeacherContentService;
  student: StudentContentService;
  uploads: PdfUploadService;
  limits: ContentRateLimiters;
}

export interface ContentModuleOptions {
  /** Tests and isolated E2E: a temporary folder. Default: `CONTENT_STORAGE_DIR`, else `back/.local-storage`. */
  storageDir?: string;
  storage?: ContentStorage;
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  limiterNow?: () => number;
  maxBytes?: number;
  notifier?: NotificationDispatcher;
}

export function createContentModule(options: ContentModuleOptions = {}): ContentModule {
  const storage = options.storage ?? createLocalContentStorage(options.storageDir ?? configuredStorageDir(defaultStorageDir()));
  const ensureIndexes = options.ensureIndexes ?? createContentIndexGuard();
  const clock = options.now ? { now: options.now } : {};
  return {
    storage,
    teacher: createTeacherContentService({ ...clock, ensureIndexes, notifier: options.notifier }),
    student: createStudentContentService(),
    uploads: createPdfUploadService({ storage, ...clock, ensureIndexes, ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}) }),
    limits: createContentRateLimiters(options.limiterNow),
  };
}

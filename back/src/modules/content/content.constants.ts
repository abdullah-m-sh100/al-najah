/**
 * Educational content (Sprint 4 contract `docs/contracts/sprint4-content-contract.md`). Plain data, no Mongoose.
 * The numbers are the provisional local-development defaults of the Sprint 4 execution directive — not production
 * approvals.
 */

export const LESSON_COLLECTION = "lessons";
export const ATTACHMENT_COLLECTION = "lessonAttachments";
export const CONTENT_SCHEMA_VERSION = 1;

export const LESSON_STATUSES = ["draft", "published", "deleted"] as const;
export type LessonStatus = (typeof LESSON_STATUSES)[number];

export const ATTACHMENT_KINDS = ["pdf", "video_link"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** `uploading` (PDF only, never visible) → `ready`; `failed` (upload did not finish); `deleted` (soft delete). */
export const ATTACHMENT_STATUSES = ["uploading", "ready", "failed", "deleted"] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

export const VIDEO_PROVIDERS = ["youtube", "vimeo"] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

export const CONTENT_LIMITS = {
  lessonsPerGroup: 300,
  attachmentsPerLesson: 10,
  /** 20 MiB. */
  pdfMaxBytes: 20 * 1024 * 1024,
  lessonTitle: { min: 3, max: 120 },
  lessonDescription: { max: 3000 },
  attachmentTitle: { min: 1, max: 120 },
  videoUrl: { max: 500 },
  originalName: { max: 120 },
} as const;

export const CONTENT_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 50, maxPage: 1000 } as const;

/** Audit trail kept on the lesson document. */
export const LESSON_HISTORY_MAX = 50;

/** A quota slot whose lesson/attachment does not exist yet is reclaimable only after this long. */
export const CONTENT_SLOT_GRACE_MS = 15 * 60 * 1000;

/** An upload still `uploading` after this long is dead (the server's own request timeout is far shorter). */
export const UPLOAD_STALE_MS = 60 * 60 * 1000;

/** Physical PDF files of deleted or failed attachments are kept this long, then removed by `content:cleanup`. */
export const PDF_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Files on disk that no record knows are removed by `content:cleanup` only once they are this old. */
export const ORPHAN_FILE_GRACE_MS = 24 * 60 * 60 * 1000;

/** Concurrent PDF uploads per teacher (in memory, per process). */
export const MAX_CONCURRENT_UPLOADS_PER_TEACHER = 2;

/** `storageKey`: 128 random bits, hex. The only thing ever joined to the storage path. */
export const STORAGE_KEY_PATTERN = /^[0-9a-f]{32}$/;

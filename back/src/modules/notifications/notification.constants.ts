export const NOTIFICATION_COLLECTION = "notifications";
export const NOTIFICATION_SCHEMA_VERSION = 1;

export const NOTIFICATION_TYPES = [
  "announcement_published",
  "lesson_published",
  "quiz_published",
  "assignment_published",
  "assignment_graded",
  "qa_reply_received",
  "membership_approved",
  "qa_thread_created",
  "qa_student_replied",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_TARGET_TYPES = [
  "announcement",
  "lesson",
  "quiz",
  "assignment",
  "qa",
  "membership",
] as const;

export type NotificationTargetType = (typeof NOTIFICATION_TARGET_TYPES)[number];

export const NOTIFICATION_LIMITS = {
  pageSizeDefault: 20,
  pageSizeMax: 50,
  pageMax: 1000,
  titleMax: 120,
  bodyMax: 500,
} as const;

/**
 * Notifications types — mirror of `back/docs/contracts/sprint7-announcements-notifications-contract.md` §6, §7, §10.
 * In-app notifications for 9 approved educational event types.
 */

export type NotificationEventType =
  | "announcement_published"
  | "lesson_published"
  | "quiz_published"
  | "assignment_published"
  | "assignment_graded"
  | "membership_approved"
  | "qa_thread_created"
  | "qa_student_replied"
  | "qa_reply_received";

export type NotificationTargetType = "announcement" | "lesson" | "quiz" | "assignment" | "membership" | "qa";

/** Only teachers and students have an inbox; an administrator has none (contract §4). */
export type InboxRole = "teacher" | "student";

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AppNotification {
  id: string;
  type: NotificationEventType;
  title: string;
  body: string;
  targetType: NotificationTargetType;
  targetId: string;
  groupId: string;
  groupName: string;
  read: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  notifications: AppNotification[];
  pagination: Pagination;
}

export interface UnreadCountResponse {
  count: number;
}

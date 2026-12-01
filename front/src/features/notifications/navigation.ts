import type { AppNotification, InboxRole } from "./types";

/**
 * Notifications — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. A link never grants anything: the destination page and its API authorise again (contract §4).
 */

export const NOTIFICATION_PAGE_SIZE = 20;
/** How many recent items the header popover shows (contract §9). */
export const NOTIFICATION_RECENT_SIZE = 5;
/** Fired on `window` after a read action, so the header badge reads the count again. */
export const NOTIFICATIONS_CHANGED_EVENT = "alnajah:notifications-changed";

export const NOTIFICATION_ROUTES = {
  teacher: "/teacher/notifications",
  student: "/student/notifications",
} as const;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
const base = (role: InboxRole) => `/${role}/notifications`;

export const notificationsApiPath = (role: InboxRole, p: number, unreadOnly = false, limit = NOTIFICATION_PAGE_SIZE) =>
  `${base(role)}?page=${page(p)}&limit=${limit}${unreadOnly ? "&unreadOnly=true" : ""}`;
export const unreadCountApiPath = (role: InboxRole) => `${base(role)}/unread-count`;
export const markReadApiPath = (role: InboxRole, id: string) => `${base(role)}/${encodeURIComponent(id)}/read`;
export const markAllReadApiPath = (role: InboxRole) => `${base(role)}/read-all`;

const q = (id: string) => encodeURIComponent(id);

/**
 * Where a notification leads. Announcements and memberships open a page of the GROUP; the others open the item itself.
 * Teachers receive only the two Q&A events.
 */
export function notificationHref(notification: Pick<AppNotification, "targetType" | "targetId" | "groupId">, role: InboxRole): string {
  const { targetType, targetId, groupId } = notification;
  if (role === "teacher") return targetType === "qa" ? `/teacher/groups/qa/thread?id=${q(targetId)}` : "/teacher";
  switch (targetType) {
    case "announcement":
      return `/student/groups/announcements?id=${q(groupId)}`;
    case "lesson":
      return `/student/lessons/view?id=${q(targetId)}`;
    case "quiz":
      return `/student/quizzes/view?id=${q(targetId)}`;
    case "assignment":
      return `/student/assignments/view?id=${q(targetId)}`;
    case "qa":
      return `/student/qa/thread?id=${q(targetId)}`;
    case "membership":
      return `/student/groups/content?id=${q(groupId)}`;
    default:
      return "/student";
  }
}

/** The text of the header badge, or `null` when there is nothing unread. */
export const badgeText = (count: number): string | null => (Number.isInteger(count) && count > 0 ? (count > 99 ? "99+" : String(count)) : null);

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatNotificationDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

import { apiRequest } from "@/lib/api-client";

import { markAllReadApiPath, markReadApiPath, NOTIFICATION_PAGE_SIZE, notificationsApiPath, unreadCountApiPath } from "./navigation";
import type { AppNotification, InboxRole, NotificationListResponse, UnreadCountResponse } from "./types";

const opt = (signal?: AbortSignal) => (signal ? { signal } : {});

export const listNotifications = (role: InboxRole, page = 1, unreadOnly = false, signal?: AbortSignal, limit = NOTIFICATION_PAGE_SIZE) =>
  apiRequest<NotificationListResponse>(notificationsApiPath(role, page, unreadOnly, limit), opt(signal));

export const getUnreadCount = (role: InboxRole, signal?: AbortSignal) =>
  apiRequest<UnreadCountResponse>(unreadCountApiPath(role), opt(signal));

export const markNotificationRead = (role: InboxRole, id: string) =>
  apiRequest<{ notification: AppNotification; readAt: string }>(markReadApiPath(role, id), { method: "POST" });

export const markAllNotificationsRead = (role: InboxRole) =>
  apiRequest<{ readCount: number }>(markAllReadApiPath(role), { method: "POST" });

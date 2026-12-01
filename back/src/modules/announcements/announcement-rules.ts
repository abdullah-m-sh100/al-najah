import { ANNOUNCEMENT_LIMITS, type AnnouncementStatus } from "./announcement.constants.js";

/**
 * Pure rules for announcements (Sprint 7 contract §5).
 * Pure functions without database or external dependencies.
 */

export function canPublishAnnouncement(status: AnnouncementStatus, isDeleted: boolean): boolean {
  if (isDeleted) return false;
  return status === "draft";
}

export function canEditAnnouncement(isDeleted: boolean): boolean {
  return !isDeleted;
}

export function canDeleteAnnouncement(isDeleted: boolean): boolean {
  return !isDeleted;
}

export function clampPagination(page?: number, limit?: number): { page: number; limit: number; skip: number } {
  const p = Math.max(1, Math.floor(page ?? 1));
  const l = Math.min(
    ANNOUNCEMENT_LIMITS.pageSizeMax,
    Math.max(1, Math.floor(limit ?? ANNOUNCEMENT_LIMITS.pageSizeDefault)),
  );
  return { page: p, limit: l, skip: (p - 1) * l };
}

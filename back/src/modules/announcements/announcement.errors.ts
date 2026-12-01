import { AppError } from "../../utils/app-error.js";

/** Error answers of the announcements API (Sprint 7 contract §5, §7). */

export const announcementNotFound = () => new AppError(404, "NOT_FOUND", "Announcement not found");

export const announcementRevisionConflict = (revision: number) =>
  new AppError(409, "ANNOUNCEMENT_REVISION_CONFLICT", "The announcement was changed since it was read", { revision });

export const announcementAlreadyPublished = () =>
  new AppError(409, "ANNOUNCEMENT_ALREADY_PUBLISHED", "The announcement is already published");

export const announcementWorkspaceUnsupported = () =>
  new AppError(
    409,
    "ANNOUNCEMENT_WORKSPACE_UNSUPPORTED",
    "Announcements are not available for a group that already has a workspace association",
  );

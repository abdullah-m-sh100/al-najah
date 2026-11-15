import { AppError } from "../../utils/app-error.js";
import { CONTENT_LIMITS, type LessonStatus } from "./content.constants.js";

/** Error answers of the content API (Sprint 4 contract §9). English messages (logs); the Frontend maps the codes. */

/** Missing, foreign and (for students) not-permitted are indistinguishable. */
export const groupNotFound = () => new AppError(404, "NOT_FOUND", "Group not found");
export const lessonNotFound = () => new AppError(404, "NOT_FOUND", "Lesson not found");
export const attachmentNotFound = () => new AppError(404, "NOT_FOUND", "Attachment not found");

export const lessonLimitReached = () =>
  new AppError(409, "LESSON_LIMIT_REACHED", "The group already has the maximum number of lessons", { max: CONTENT_LIMITS.lessonsPerGroup });
export const attachmentLimitReached = () =>
  new AppError(409, "ATTACHMENT_LIMIT_REACHED", "The lesson already has the maximum number of attachments", { max: CONTENT_LIMITS.attachmentsPerLesson });

export const revisionConflict = (revision: number) =>
  new AppError(409, "LESSON_REVISION_CONFLICT", "The lesson was changed since it was read", { revision });
export const lessonStatusConflict = (status: LessonStatus) =>
  new AppError(409, "LESSON_STATUS_CONFLICT", "The lesson's status does not allow this action", { status });
export const orderConflict = () => new AppError(409, "LESSON_ORDER_CONFLICT", "The lesson order changed since it was read");

export const videoLinkInvalid = () => new AppError(422, "VIDEO_LINK_INVALID", "The video link is not a valid YouTube or Vimeo video link");

export const attachmentTooLarge = () =>
  new AppError(413, "ATTACHMENT_TOO_LARGE", "The file is larger than the allowed size", { maxBytes: CONTENT_LIMITS.pdfMaxBytes });
export const attachmentInvalidType = () => new AppError(415, "ATTACHMENT_INVALID_TYPE", "Only PDF files are accepted");
export const attachmentInvalidFile = () => new AppError(422, "ATTACHMENT_INVALID_FILE", "The file is not a valid PDF document");
export const attachmentDuplicate = () => new AppError(409, "ATTACHMENT_DUPLICATE", "This PDF is already attached to the lesson");
export const uploadIncomplete = () => new AppError(400, "UPLOAD_INCOMPLETE", "The upload did not complete");
export const uploadsBusy = () =>
  new AppError(429, "RATE_LIMITED", "Too many uploads in progress. Please try again later.", { retryAfterSeconds: 30 });

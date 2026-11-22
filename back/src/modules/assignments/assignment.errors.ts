import { AppError } from "../../utils/app-error.js";
import { ASSIGNMENT_LIMITS, type AssignmentStatus, type SubmissionInvalidReason } from "./assignment.constants.js";

/** Error answers of the assignments API (Sprint 6 contract §10). English messages (logs); the Frontend maps the codes. */

/** Missing, foreign and (for students) not-permitted are indistinguishable. */
export const assignmentNotFound = () => new AppError(404, "NOT_FOUND", "Assignment not found");
export const submissionNotFound = () => new AppError(404, "NOT_FOUND", "Submission not found");

export const assignmentRevisionConflict = (revision: number) => new AppError(409, "ASSIGNMENT_REVISION_CONFLICT", "The assignment was changed since it was read", { revision });
export const assignmentStatusConflict = (status: AssignmentStatus) => new AppError(409, "ASSIGNMENT_STATUS_CONFLICT", "The assignment status does not allow this action", { status });
export const assignmentLocked = () => new AppError(409, "ASSIGNMENT_LOCKED", "The maximum score and the submission type cannot change once a submission exists");
export const assignmentWorkspaceUnsupported = () =>
  new AppError(409, "ASSIGNMENT_WORKSPACE_UNSUPPORTED", "Assignments are not available for a group that already has a workspace association");
export const assignmentClosed = (dueAt: Date | null) => new AppError(409, "ASSIGNMENT_CLOSED", "The assignment deadline has passed", { dueAt: dueAt?.toISOString() ?? null });

export const submissionRevisionConflict = (revision: number) => new AppError(409, "SUBMISSION_REVISION_CONFLICT", "The submission was changed since it was read", { revision });
export const submissionGraded = () => new AppError(409, "SUBMISSION_GRADED", "A graded submission can no longer be changed");
export const submissionInvalid = (reason: SubmissionInvalidReason) => new AppError(422, "SUBMISSION_INVALID", "The submission does not satisfy the assignment's submission type", { reason });
export const gradeRevisionConflict = (gradeRevision: number) => new AppError(409, "GRADE_REVISION_CONFLICT", "The grade was changed since it was read", { gradeRevision });

export const submissionFileTooLarge = () =>
  new AppError(413, "SUBMISSION_FILE_TOO_LARGE", "The file is larger than the allowed size", { maxBytes: ASSIGNMENT_LIMITS.pdfMaxBytes });
export const submissionFileInvalidType = () => new AppError(415, "SUBMISSION_FILE_INVALID_TYPE", "Only PDF files are accepted");
export const submissionFileInvalid = () => new AppError(422, "SUBMISSION_FILE_INVALID", "The file is not a valid PDF document");
export const submissionUploadIncomplete = () => new AppError(400, "SUBMISSION_UPLOAD_INCOMPLETE", "The upload did not complete");
export const submissionUploadsBusy = () => new AppError(429, "RATE_LIMITED", "Too many uploads in progress. Please try again later.", { retryAfterSeconds: 30 });

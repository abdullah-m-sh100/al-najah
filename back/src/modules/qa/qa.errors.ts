import { AppError } from "../../utils/app-error.js";

/** Error answers of the Q&A API (Sprint 6 contract §10). English messages (logs); the Frontend maps the codes. */

/** Missing, foreign and (for students) someone else's are indistinguishable. */
export const threadNotFound = () => new AppError(404, "NOT_FOUND", "Thread not found");
export const postNotFound = () => new AppError(404, "NOT_FOUND", "Post not found");

export const qaWorkspaceUnsupported = () => new AppError(409, "QA_WORKSPACE_UNSUPPORTED", "Questions are not available for a group that already has a workspace association");
export const qaPostRevisionConflict = (revision: number) => new AppError(409, "QA_POST_REVISION_CONFLICT", "The post was changed since it was read", { revision });

import { AppError } from "../../utils/app-error.js";
import type { QuizStatus } from "./quiz.constants.js";

/** Error answers of the quiz API (Sprint 5 contract §10). English messages (logs); the Frontend maps the codes. */

/** Missing, foreign and (for students) not-permitted are indistinguishable. */
export const quizNotFound = () => new AppError(404, "NOT_FOUND", "Quiz not found");
export const attemptNotFound = () => new AppError(404, "NOT_FOUND", "Attempt not found");

export const quizRevisionConflict = (revision: number) => new AppError(409, "QUIZ_REVISION_CONFLICT", "The quiz was changed since it was read", { revision });
export const quizLocked = () => new AppError(409, "QUIZ_LOCKED", "The quiz can no longer be edited because a student has started it");
export const quizStatusConflict = (status: QuizStatus) => new AppError(409, "QUIZ_STATUS_CONFLICT", "The quiz status does not allow this action", { status });
export const quizInvalid = (reason: "no_questions") => new AppError(422, "QUIZ_INVALID", "The quiz cannot be published in this state", { reason });
export const quizWorkspaceUnsupported = () =>
  new AppError(409, "QUIZ_WORKSPACE_UNSUPPORTED", "Quizzes are not available for a group that already has a workspace association");

export const quizNotOpen = (reason: "scheduled" | "closed", window: { opensAt: Date | null; closesAt: Date | null }) =>
  new AppError(409, "QUIZ_NOT_OPEN", "The quiz is not open", {
    reason,
    opensAt: window.opensAt?.toISOString() ?? null,
    closesAt: window.closesAt?.toISOString() ?? null,
  });

export const attemptFinalized = () => new AppError(409, "ATTEMPT_FINALIZED", "The attempt is already finalized");
export const attemptExpired = () => new AppError(409, "ATTEMPT_EXPIRED", "The attempt deadline has passed");
export const attemptRevisionConflict = (revision: number) => new AppError(409, "ATTEMPT_REVISION_CONFLICT", "The attempt was saved since it was read", { revision });
export const attemptNotFinalized = () => new AppError(409, "ATTEMPT_NOT_FINALIZED", "The attempt is not finalized yet");

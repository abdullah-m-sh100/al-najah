import type { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { QUIZ_SCHEMA_VERSION } from "./quiz.constants.js";
import { gradeAnswers, isPastDeadline } from "./quiz-rules.js";
import { QuizAttempt, type QuizAttemptLean } from "./models/quiz-attempt.model.js";
import type { QuizLean } from "./models/quiz.model.js";

/**
 * Lazy timeout finalisation (Q-5, contract §8). No background worker: every request that reads an `in_progress` attempt
 * past its `deadlineAt` calls this first. The update is ONE conditional write on `{ status: "in_progress", revision }`,
 * so it is idempotent (a second finaliser matches nothing) and race-safe (a save that landed meanwhile changes the
 * revision; the loop then grades the answers that were really saved). Every save/submit write filter excludes a passed
 * deadline, so the answers that count are exactly those saved BEFORE the deadline, however late this runs.
 */

const MAX_ROUNDS = 5;

export async function findAttempt(quizId: Types.ObjectId, studentId: Types.ObjectId): Promise<QuizAttemptLean | null> {
  return QuizAttempt.findOne({ quizId, studentId, schemaVersion: QUIZ_SCHEMA_VERSION }).lean<QuizAttemptLean>();
}

export async function finalizeIfOverdue(quiz: QuizLean, attempt: QuizAttemptLean, at: Date): Promise<QuizAttemptLean> {
  if (attempt.status !== "in_progress" || !isPastDeadline(attempt.deadlineAt, at)) return attempt;
  let current = attempt;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const grade = gradeAnswers(quiz.questions, current.answers);
    const done = await QuizAttempt.findOneAndUpdate(
      { _id: current._id, status: "in_progress", revision: current.revision },
      { $set: { status: "submitted", submittedAt: current.deadlineAt, finalizedBy: "deadline", ...grade }, $inc: { revision: 1 } },
      { returnDocument: "after" },
    ).lean<QuizAttemptLean>();
    if (done) {
      logger.info(`quizzes.attempt_finalized_by_deadline quizId=${quiz._id.toString()}`);
      return done;
    }
    const fresh = await QuizAttempt.findById(current._id).lean<QuizAttemptLean>();
    if (!fresh) return current;
    if (fresh.status !== "in_progress") return fresh; // another request finalised it first
    current = fresh;
  }
  return current;
}

/** Finalises every overdue attempt of a quiz (bounded) before a teacher reads participation or results. */
export async function finalizeOverdueForQuiz(quiz: QuizLean, at: Date): Promise<void> {
  if (quiz.lockedAt === null) return; // no attempt can exist before the lock
  const overdue = await QuizAttempt.find({ quizId: quiz._id, status: "in_progress", deadlineAt: { $ne: null, $lte: at }, schemaVersion: QUIZ_SCHEMA_VERSION })
    .limit(500)
    .lean<QuizAttemptLean[]>();
  for (const attempt of overdue) await finalizeIfOverdue(quiz, attempt, at);
}

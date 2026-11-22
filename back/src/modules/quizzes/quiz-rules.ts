import { Types } from "mongoose";

import { TRUE_FALSE_TEXTS, type QuizStatus, type ResultRelease } from "./quiz.constants.js";
import type { QuestionInput } from "./quiz.schemas.js";
import type { AttemptAnswer } from "./models/quiz-attempt.model.js";
import type { QuizQuestion } from "./models/quiz.model.js";

/**
 * The pure rules of Sprint 5 (contract §5–§9): grading, percentage, deadline, availability and result release. No
 * database, no clock of its own — every function takes the instant it needs, so the boundaries are testable exactly.
 */

export type Availability = "scheduled" | "open" | "closed";

/** `closesAt` itself is already closed; a quiz without a window is always open (Q-6). */
export function availabilityOf(window: { opensAt: Date | null; closesAt: Date | null }, at: Date): Availability {
  if (window.opensAt && at.getTime() < window.opensAt.getTime()) return "scheduled";
  if (window.closesAt && at.getTime() >= window.closesAt.getTime()) return "closed";
  return "open";
}

/** The earlier of `startedAt + duration` and `closesAt`; `null` when neither exists — no time limit is invented (Q-5). */
export function attemptDeadline(startedAt: Date, durationMinutes: number | null, closesAt: Date | null): Date | null {
  const byDuration = durationMinutes === null ? null : startedAt.getTime() + durationMinutes * 60_000;
  const byClose = closesAt ? closesAt.getTime() : null;
  if (byDuration === null && byClose === null) return null;
  return new Date(Math.min(byDuration ?? Infinity, byClose ?? Infinity));
}

/** The cutoff is exclusive on the saving side: an answer written at exactly `deadlineAt` is too late. */
export const isPastDeadline = (deadlineAt: Date | null, at: Date): boolean => deadlineAt !== null && at.getTime() >= deadlineAt.getTime();

/** Whole-percent, half up, integers only (Q-8): floor((earned·200 + max) / (2·max)). */
export function percentOf(earned: number, max: number): number {
  if (!Number.isSafeInteger(earned) || !Number.isSafeInteger(max) || max <= 0 || earned <= 0) return 0;
  return Math.min(100, Math.floor((earned * 200 + max) / (2 * max)));
}

export interface Grade {
  earnedPoints: number;
  maxPoints: number;
  percent: number;
}

/** Deterministic server-side grading from the stored key and the stored answers only (Q-2, Q-8). */
export function gradeAnswers(questions: readonly QuizQuestion[], answers: readonly AttemptAnswer[]): Grade {
  const chosen = new Map(answers.map((a) => [a.questionId.toString(), a.optionId.toString()]));
  let earned = 0;
  let max = 0;
  for (const q of questions) {
    max += q.points;
    if (chosen.get(q.id.toString()) === q.correctOptionId.toString()) earned += q.points;
  }
  return { earnedPoints: earned, maxPoints: max, percent: percentOf(earned, max) };
}

/** A result may be shown only when finalised AND the release mode allows it at `at` (Q-7, contract §11). */
export function resultReleased(mode: ResultRelease, finalized: boolean, closesAt: Date | null, at: Date): boolean {
  if (!finalized) return false;
  if (mode === "immediate") return true;
  return closesAt !== null && at.getTime() >= closesAt.getTime();
}

/** Builds the stored questions from the validated input. Ids are assigned here, never read from a request (contract §6). */
export function buildQuestions(input: readonly QuestionInput[]): QuizQuestion[] {
  return input.map((q) => {
    if (q.type === "true_false") {
      const yes = { id: new Types.ObjectId(), text: TRUE_FALSE_TEXTS.true };
      const no = { id: new Types.ObjectId(), text: TRUE_FALSE_TEXTS.false };
      return { id: new Types.ObjectId(), type: "true_false", text: q.text, options: [yes, no], correctOptionId: (q.correct ? yes : no).id, points: q.points };
    }
    const options = q.options.map((o) => ({ id: new Types.ObjectId(), text: o.text }));
    // `correctIndex` is validated against the option count by the schema (never read from storage here).
    const correct = options[q.correctIndex] ?? options[0];
    if (!correct) throw new Error("a multiple-choice question needs options");
    return { id: new Types.ObjectId(), type: "mcq", text: q.text, options, correctOptionId: correct.id, points: q.points };
  });
}

export const totalPointsOf = (questions: readonly { points: number }[]): number => questions.reduce((sum, q) => sum + q.points, 0);

/** `true` when the stored answers equal the submitted set (order-insensitive): a retry of an already saved write. */
export function sameAnswers(stored: readonly AttemptAnswer[], submitted: readonly { questionId: Types.ObjectId; optionId: Types.ObjectId }[]): boolean {
  if (stored.length !== submitted.length) return false;
  const key = (a: { questionId: Types.ObjectId; optionId: Types.ObjectId }) => `${a.questionId.toString()}:${a.optionId.toString()}`;
  const set = new Set(stored.map(key));
  return submitted.every((a) => set.has(key(a)));
}

export const isPublishable = (status: QuizStatus, questionCount: number): boolean => status === "draft" && questionCount > 0;

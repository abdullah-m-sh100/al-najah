import { percentOf } from "../quizzes/quiz-rules.js";
import type { SubmissionInvalidReason, SubmissionMode } from "./assignment.constants.js";

/**
 * The pure rules of Sprint 6 assignments (contract §6–§8). No database, no clock of its own: every function takes the
 * instant it needs, so the boundaries are testable exactly.
 */

/** The strict, server-authoritative cutoff (S6-09): `dueAt` itself is already closed; no deadline = never closed. */
export const isClosed = (dueAt: Date | null, at: Date): boolean => dueAt !== null && at.getTime() >= dueAt.getTime();

/** Whole-percent, half up — the Sprint 5 rule, reused (S6-12). */
export const percentOfScore = (score: number, maxScore: number): number => percentOf(score, maxScore);

/** Can the mode carry a text component / a PDF component at all? */
export const modeAllowsText = (mode: SubmissionMode): boolean => mode === "text" || mode === "text_or_pdf";
export const modeAllowsPdf = (mode: SubmissionMode): boolean => mode === "pdf" || mode === "text_or_pdf";

/**
 * After a change the submission must still hold what the mode asks for: `text` needs text, `pdf` needs the file,
 * `text_or_pdf` needs at least one (S6-07). `null` = valid.
 */
export function missingComponent(mode: SubmissionMode, hasText: boolean, hasFile: boolean): SubmissionInvalidReason | null {
  if (mode === "text") return hasText ? null : "missing_component";
  if (mode === "pdf") return hasFile ? null : "missing_component";
  return hasText || hasFile ? null : "missing_component";
}

/** Whole-number grade within `0…maxScore` (S6-12). */
export const isValidScore = (score: number, maxScore: number): boolean => Number.isSafeInteger(score) && score >= 0 && score <= maxScore;

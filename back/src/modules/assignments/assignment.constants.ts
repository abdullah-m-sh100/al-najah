/**
 * Assignments and submissions (Sprint 6 contract `docs/contracts/sprint6-assignments-discussions-contract.md`). Plain
 * data, no Mongoose. The size bounds are the owner-approved S6-08/S6-12 limits; the budgets are provisional technical
 * values (contract §18).
 */

export const ASSIGNMENT_COLLECTION = "assignments";
export const SUBMISSION_COLLECTION = "assignmentSubmissions";
export const ASSIGNMENT_SCHEMA_VERSION = 1;

export const ASSIGNMENT_STATUSES = ["draft", "published"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const SUBMISSION_MODES = ["text", "pdf", "text_or_pdf"] as const;
export type SubmissionMode = (typeof SUBMISSION_MODES)[number];

export const SUBMISSION_STATUSES = ["submitted", "graded"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const ASSIGNMENT_LIMITS = {
  title: { min: 3, max: 120 },
  instructions: { max: 5000 },
  submissionText: { max: 10000 },
  feedback: { max: 2000 },
  maxScore: { min: 1, max: 100, default: 100 },
  /** 20 MiB — the same bound as a lesson PDF. */
  pdfMaxBytes: 20 * 1024 * 1024,
  originalName: { max: 120 },
} as const;

/** Concurrent PDF uploads per student (in memory, per process). */
export const MAX_CONCURRENT_UPLOADS_PER_STUDENT = 2;

/** Why a submission change is refused as invalid (`422 SUBMISSION_INVALID`). */
export type SubmissionInvalidReason = "missing_component" | "mode_text_not_allowed" | "mode_pdf_not_allowed";

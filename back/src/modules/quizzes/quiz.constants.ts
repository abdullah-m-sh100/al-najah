/**
 * Online quizzes (Sprint 5 contract `docs/contracts/sprint5-quizzes-contract.md`). Plain data, no Mongoose.
 * The size bounds are validation limits chosen for the contract (§6, §19), not product policies.
 */

export const QUIZ_COLLECTION = "quizzes";
export const QUIZ_ATTEMPT_COLLECTION = "quizAttempts";
export const QUIZ_SCHEMA_VERSION = 1;

export const QUIZ_STATUSES = ["draft", "published"] as const;
export type QuizStatus = (typeof QUIZ_STATUSES)[number];

export const QUESTION_TYPES = ["mcq", "true_false"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const RESULT_RELEASES = ["immediate", "after_close"] as const;
export type ResultRelease = (typeof RESULT_RELEASES)[number];

export const ATTEMPT_STATUSES = ["in_progress", "submitted"] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const FINALIZED_BY = ["student", "deadline"] as const;
export type FinalizedBy = (typeof FINALIZED_BY)[number];

export const QUIZ_LIMITS = {
  title: { min: 3, max: 120 },
  description: { max: 3000 },
  questionsPerQuiz: 50,
  questionText: { min: 1, max: 1000 },
  optionText: { min: 1, max: 300 },
  mcqOptions: { min: 2, max: 6 },
  points: { min: 1, max: 100, default: 1 },
  durationMinutes: { min: 1, max: 600 },
} as const;

/**
 * The fixed true/false options. Stored as ENGLISH identifiers (the backend source holds no Arabic outside the mail module,
 * AC-LANG-05); the Frontend shows the Arabic words for them.
 */
export const TRUE_FALSE_TEXTS = { true: "true", false: "false" } as const;

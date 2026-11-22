/**
 * Private educational Q&A (Sprint 6 contract §9). Plain data, no Mongoose. A thread is a PRIVATE conversation between one
 * student and the owning teacher of one group — not a forum (S6-19).
 */

export const QA_THREAD_COLLECTION = "qaThreads";
export const QA_POST_COLLECTION = "qaPosts";
export const QA_SCHEMA_VERSION = 1;

export const QA_AUTHOR_ROLES = ["student", "teacher"] as const;
export type QaAuthorRole = (typeof QA_AUTHOR_ROLES)[number];

export const QA_LIMITS = {
  title: { min: 3, max: 120 },
  body: { min: 1, max: 3000 },
  /** New posts (threads + replies) per student per hour — in memory, per process (S6-22b). */
  studentPostsPerHour: 20,
} as const;

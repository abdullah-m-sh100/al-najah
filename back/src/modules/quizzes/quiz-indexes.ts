import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { QUIZ_ATTEMPT_COLLECTION, QUIZ_COLLECTION } from "./quiz.constants.js";

/**
 * Indexes of Sprint 5 (contract §12), read by the Mongoose schemas and by `db:ensure-indexes --scope quizzes`.
 * Only indexes that an actual query uses. None is created on `alnajah_dev` without a separate G-IDX.
 */

export const QUIZ_INDEXES: readonly IndexSpec[] = [
  // A group's quiz lists (teacher: both statuses; student: `published`), newest first.
  { name: "groupId_1_status_1__id_-1", key: { groupId: 1, status: 1, _id: -1 } },
];

export const QUIZ_ATTEMPT_INDEXES: readonly IndexSpec[] = [
  // ONE attempt per student per quiz (Q-3): the authority for concurrent starts; also the student's own lookup.
  { name: "quizId_1_studentId_1", key: { quizId: 1, studentId: 1 }, unique: true },
  // The teacher's attempt list of one quiz, paginated.
  { name: "quizId_1__id_1", key: { quizId: 1, _id: 1 } },
];

export const QUIZ_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: QUIZ_COLLECTION, indexes: QUIZ_INDEXES },
  { collection: QUIZ_ATTEMPT_COLLECTION, indexes: QUIZ_ATTEMPT_INDEXES },
];

/** The indexes the quiz writes depend on (runtime guard, the G-D-04 pattern). */
export const REQUIRED_QUIZ_INDEXES = [
  { collection: QUIZ_COLLECTION, name: "groupId_1_status_1__id_-1" },
  { collection: QUIZ_ATTEMPT_COLLECTION, name: "quizId_1_studentId_1" },
] as const;

import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { ASSIGNMENT_COLLECTION, SUBMISSION_COLLECTION } from "./assignment.constants.js";

/**
 * Indexes of Sprint 6 assignments (contract §11), read by the Mongoose schemas and by `db:ensure-indexes --scope
 * assignments`. Only indexes that an actual query uses. None is created on `alnajah_dev` without a separate G-IDX.
 */

export const ASSIGNMENT_INDEXES: readonly IndexSpec[] = [
  // A group's lists (teacher: both statuses; student: `published`), newest first.
  { name: "groupId_1_status_1__id_-1", key: { groupId: 1, status: 1, _id: -1 } },
];

export const SUBMISSION_INDEXES: readonly IndexSpec[] = [
  // ONE logical submission per student per assignment (S6-11): the authority for concurrent first submissions.
  { name: "assignmentId_1_studentId_1", key: { assignmentId: 1, studentId: 1 }, unique: true },
  // The teacher's list of one assignment, paginated.
  { name: "assignmentId_1__id_1", key: { assignmentId: 1, _id: 1 } },
];

export const ASSIGNMENT_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: ASSIGNMENT_COLLECTION, indexes: ASSIGNMENT_INDEXES },
  { collection: SUBMISSION_COLLECTION, indexes: SUBMISSION_INDEXES },
];

/** The indexes the assignment writes depend on (runtime guard, the G-D-04 pattern). */
export const REQUIRED_ASSIGNMENT_INDEXES = [
  { collection: ASSIGNMENT_COLLECTION, name: "groupId_1_status_1__id_-1" },
  { collection: SUBMISSION_COLLECTION, name: "assignmentId_1_studentId_1" },
] as const;

import { COLLECTIONS } from "../auth/auth.constants.js";
import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { MEMBERSHIP_COLLECTION } from "./membership.constants.js";

/**
 * Indexes of the Sprint 3 student milestone (implementation plan §9), as plain data read by the Mongoose schemas and
 * by `db:ensure-indexes --scope memberships`. Kept OUT of `AUTH_INDEXES` (the Sprint 1/2 scope stays exactly as it was).
 */

/** One profile per student. */
export const STUDENT_PROFILE_INDEXES: readonly IndexSpec[] = [{ name: "userId_1", key: { userId: 1 }, unique: true }];

export const MEMBERSHIP_INDEXES: readonly IndexSpec[] = [
  // One document per (group, student) over the whole lifecycle: duplicate joins are impossible by construction.
  { name: "groupId_1_studentId_1", key: { groupId: 1, studentId: 1 }, unique: true },
  // The teacher's queue of one group by status, newest first, `_id` as the stable tie-breaker.
  { name: "groupId_1_status_1_requestedAt_-1__id_-1", key: { groupId: 1, status: 1, requestedAt: -1, _id: -1 } },
  // A student's own memberships, newest first.
  { name: "studentId_1_requestedAt_-1__id_-1", key: { studentId: 1, requestedAt: -1, _id: -1 } },
];

export const MEMBERSHIP_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: COLLECTIONS.studentProfiles, indexes: STUDENT_PROFILE_INDEXES },
  { collection: MEMBERSHIP_COLLECTION, indexes: MEMBERSHIP_INDEXES },
];

/** The unique indexes every student write depends on (runtime guard, as G-D-04 for groups). */
export const REQUIRED_STUDENT_UNIQUE_INDEXES = [
  { collection: COLLECTIONS.studentProfiles, name: "userId_1" },
  { collection: MEMBERSHIP_COLLECTION, name: "groupId_1_studentId_1" },
] as const;

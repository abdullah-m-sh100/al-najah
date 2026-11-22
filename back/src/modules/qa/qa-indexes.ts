import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { QA_POST_COLLECTION, QA_THREAD_COLLECTION } from "./qa.constants.js";

/**
 * Indexes of Sprint 6 private Q&A (contract §11), read by the Mongoose schemas and by `db:ensure-indexes --scope qa`.
 * Only indexes that an actual query uses. None is created on `alnajah_dev` without a separate G-IDX.
 */

export const QA_THREAD_INDEXES: readonly IndexSpec[] = [
  // The teacher's inbox of one group, most recent activity first.
  { name: "groupId_1_lastPostAt_-1__id_-1", key: { groupId: 1, lastPostAt: -1, _id: -1 } },
  // One student's threads in one group (their own list).
  { name: "groupId_1_studentId_1_lastPostAt_-1__id_-1", key: { groupId: 1, studentId: 1, lastPostAt: -1, _id: -1 } },
];

export const QA_POST_INDEXES: readonly IndexSpec[] = [
  // The posts of one thread, in order.
  { name: "threadId_1__id_1", key: { threadId: 1, _id: 1 } },
];

export const QA_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: QA_THREAD_COLLECTION, indexes: QA_THREAD_INDEXES },
  { collection: QA_POST_COLLECTION, indexes: QA_POST_INDEXES },
];

/** The indexes the Q&A writes depend on (runtime guard, the G-D-04 pattern). */
export const REQUIRED_QA_INDEXES = [
  { collection: QA_THREAD_COLLECTION, name: "groupId_1_lastPostAt_-1__id_-1" },
  { collection: QA_THREAD_COLLECTION, name: "groupId_1_studentId_1_lastPostAt_-1__id_-1" },
  { collection: QA_POST_COLLECTION, name: "threadId_1__id_1" },
] as const;

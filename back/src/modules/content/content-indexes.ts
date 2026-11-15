import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { ATTACHMENT_COLLECTION, LESSON_COLLECTION } from "./content.constants.js";

/**
 * Indexes of Sprint 4 (contract §6), read by the Mongoose schemas and by `db:ensure-indexes --scope content`.
 * Only indexes that an actual query uses are defined (the proposed `teacherId_1_groupId_1` was dropped: every teacher
 * query is by `_id` + `teacherId` or by `groupId`, both already covered).
 */

export const LESSON_INDEXES: readonly IndexSpec[] = [
  // Teacher and student lists of one group, ordered; status is an equality or a small $in.
  { name: "groupId_1_status_1_position_1__id_1", key: { groupId: 1, status: 1, position: 1, _id: 1 } },
];

export const ATTACHMENT_INDEXES: readonly IndexSpec[] = [
  // The attachments of one lesson, ordered.
  { name: "lessonId_1_status_1_position_1", key: { lessonId: 1, status: 1, position: 1 } },
  // One record per stored file (random key). Video links have no key.
  { name: "pdf.storageKey_1", key: { "pdf.storageKey": 1 }, unique: true, partialFilterExpression: { "pdf.storageKey": { $type: "string" } } },
  // The same PDF twice in one lesson: the second finalisation fails on this index (duplicate retries).
  {
    name: "lessonId_1_pdf.sha256_1",
    key: { lessonId: 1, "pdf.sha256": 1 },
    unique: true,
    partialFilterExpression: { status: { $eq: "ready" }, kind: { $eq: "pdf" } },
  },
];

export const CONTENT_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: LESSON_COLLECTION, indexes: LESSON_INDEXES },
  { collection: ATTACHMENT_COLLECTION, indexes: ATTACHMENT_INDEXES },
];

/** The indexes the content writes depend on (runtime guard, the G-D-04 pattern). */
export const REQUIRED_CONTENT_INDEXES = [
  { collection: LESSON_COLLECTION, name: "groupId_1_status_1_position_1__id_1" },
  { collection: ATTACHMENT_COLLECTION, name: "pdf.storageKey_1" },
  { collection: ATTACHMENT_COLLECTION, name: "lessonId_1_pdf.sha256_1" },
] as const;

import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { ANNOUNCEMENT_COLLECTION } from "./announcement.constants.js";

/**
 * Indexes of Sprint 7 announcements (contract §8.1), read by the Mongoose schemas and `db:ensure-indexes --scope announcements`.
 */
export const ANNOUNCEMENT_INDEXES: readonly IndexSpec[] = [
  // Student list query: published announcements of a group, newest published first.
  {
    name: "groupId_1_status_1_publishedAt_-1__id_-1",
    key: { groupId: 1, status: 1, publishedAt: -1, _id: -1 },
  },
  // Teacher list query: all live announcements of an owned group, newest first.
  {
    name: "groupId_1_teacherId_1_deletedAt_1__id_-1",
    key: { groupId: 1, teacherId: 1, deletedAt: 1, _id: -1 },
  },
];

export const ANNOUNCEMENT_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: ANNOUNCEMENT_COLLECTION, indexes: ANNOUNCEMENT_INDEXES },
];

/** Critical indexes for announcement writes (G-D-04 fail-closed pattern). */
export const REQUIRED_ANNOUNCEMENT_INDEXES = [
  { collection: ANNOUNCEMENT_COLLECTION, name: "groupId_1_status_1_publishedAt_-1__id_-1" },
  { collection: ANNOUNCEMENT_COLLECTION, name: "groupId_1_teacherId_1_deletedAt_1__id_-1" },
] as const;

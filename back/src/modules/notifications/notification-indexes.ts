import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { NOTIFICATION_COLLECTION } from "./notification.constants.js";

/**
 * Indexes of Sprint 7 notifications (contract §8.2), read by the Mongoose schemas and `db:ensure-indexes --scope notifications`.
 */
export const NOTIFICATION_INDEXES: readonly IndexSpec[] = [
  // Unread count and unread list query:
  {
    name: "recipientId_1_readAt_1_createdAt_-1__id_-1",
    key: { recipientId: 1, readAt: 1, createdAt: -1, _id: -1 },
  },
  // Full list query:
  {
    name: "recipientId_1_createdAt_-1__id_-1",
    key: { recipientId: 1, createdAt: -1, _id: -1 },
  },
  // Authority for source-event idempotency and duplicate prevention:
  {
    name: "sourceEventId_1_recipientId_1",
    key: { sourceEventId: 1, recipientId: 1 },
    unique: true,
  },
];

export const NOTIFICATION_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: NOTIFICATION_COLLECTION, indexes: NOTIFICATION_INDEXES },
];

/** Critical indexes for direct notification mutations (G-D-04 fail-closed pattern). */
export const REQUIRED_NOTIFICATION_INDEXES = [
  { collection: NOTIFICATION_COLLECTION, name: "sourceEventId_1_recipientId_1" },
  { collection: NOTIFICATION_COLLECTION, name: "recipientId_1_readAt_1_createdAt_-1__id_-1" },
] as const;

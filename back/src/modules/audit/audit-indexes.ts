import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { AUDIT_COLLECTION } from "./audit.constants.js";

/**
 * The five indexes of `adminAuditLog` (contract 03 section 11.2, IDX-04..08; scope `audit`), as plain data read by the
 * Mongoose schema and by `db:ensure-indexes --scope audit`. Only IDX-04 is unique. There is NO TTL index and no partial
 * index: the audit log is append-only and kept without a retention limit (D11, R-49, OD-45-02).
 */

/** IDX-04: one event per transition; also what makes a retried write safe. */
export const AUDIT_DEDUPE_INDEX = "dedupeKey_1";

export const ADMIN_AUDIT_INDEXES: readonly IndexSpec[] = [
  { name: AUDIT_DEDUPE_INDEX, key: { dedupeKey: 1 }, unique: true },
  // IDX-05: the log without a filter, newest first.
  { name: "at_-1__id_-1", key: { at: -1, _id: -1 } },
  // IDX-06: the log of one entity (the account log of a student).
  { name: "targetType_1_targetId_1_at_-1__id_-1", key: { targetType: 1, targetId: 1, at: -1, _id: -1 } },
  // IDX-07: the actions of one administrator.
  { name: "actorId_1_at_-1__id_-1", key: { actorId: 1, at: -1, _id: -1 } },
  // IDX-08: one kind of event.
  { name: "action_1_at_-1__id_-1", key: { action: 1, at: -1, _id: -1 } },
];

export const ADMIN_AUDIT_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [{ collection: AUDIT_COLLECTION, indexes: ADMIN_AUDIT_INDEXES }];

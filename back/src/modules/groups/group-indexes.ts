import type { CollectionIndexes, IndexSpec } from "../auth/auth-indexes.js";
import { GROUP_COLLECTION } from "./group.constants.js";

/**
 * Indexes of the Sprint 3 contract §J, as plain data read by both the Mongoose schema and `db:ensure-indexes --scope
 * groups`. Kept OUT of `AUTH_INDEXES` on purpose: the authentication readiness checks (admin bootstrap) and the
 * default index command keep their exact Sprint 1/2 scope.
 */
export const GROUP_INDEXES: readonly IndexSpec[] = [
  // The invitation-code invariant: one code, one group, enforced by MongoDB (collision races included).
  { name: "code_1", key: { code: 1 }, unique: true },
  // "My groups, newest first": equality on teacherId, then the exact sort (createdAt, _id) of the list endpoint.
  { name: "teacherId_1_createdAt_-1__id_-1", key: { teacherId: 1, createdAt: -1, _id: -1 } },
];

export const GROUP_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [{ collection: GROUP_COLLECTION, indexes: GROUP_INDEXES }];

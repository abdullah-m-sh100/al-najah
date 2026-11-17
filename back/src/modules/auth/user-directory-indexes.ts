import { COLLECTIONS } from "./auth.constants.js";
import type { CollectionIndexes, IndexSpec } from "./auth-indexes.js";

/**
 * Sprint 4.5 P1 — the `users` indexes of the Admin Student directory (contract 03 §11.1, IDX-01..03), as plain data read
 * by the Mongoose schema and by `db:ensure-indexes --scope directory`. Kept OUT of `USER_INDEXES` / `AUTH_INDEXES`: the
 * Sprint 1/2 `auth` scope stays exactly what it was, and these need their own owner approval on a non-test database.
 *
 * Partial filters use `$eq` only (as every other partial index of the project). `email_1` (unique) already exists and
 * serves the email prefix search; it is not repeated here.
 */

/** `GET /admin/students` without a status filter: newest first (`_id` carries the creation time). */
export const STUDENT_DIRECTORY_INDEX = "role_1__id_-1";
/** The status filter (`approved` / `suspended`), newest first. */
export const STUDENT_STATUS_INDEX = "role_1_status_1__id_-1";
/** Name search: the first typed word leads the scan, the other words are filters. Students only. */
export const STUDENT_NAME_SEARCH_INDEX = "searchTokens_1__id_-1";

export const USER_DIRECTORY_INDEXES: readonly IndexSpec[] = [
  { name: STUDENT_DIRECTORY_INDEX, key: { role: 1, _id: -1 } },
  { name: STUDENT_STATUS_INDEX, key: { role: 1, status: 1, _id: -1 } },
  {
    name: STUDENT_NAME_SEARCH_INDEX,
    key: { searchTokens: 1, _id: -1 },
    partialFilterExpression: { role: { $eq: "student" } },
  },
];

export const USER_DIRECTORY_INDEX_DEFINITIONS: readonly CollectionIndexes[] = [
  { collection: COLLECTIONS.users, indexes: USER_DIRECTORY_INDEXES },
];

import { COLLECTIONS, SESSION_TTL_CLEANUP_SECONDS } from "./auth.constants.js";

/**
 * The indexes the Sprint 1 contract requires (§6.1, §6.2, §6.3), written once as plain data.
 *
 * Both the Mongoose schemas and the explicit `db:ensure-indexes` command read this list, so they cannot
 * drift apart. Names are spelled out and equal MongoDB's default names.
 */

export interface IndexSpec {
  name: string;
  key: Readonly<Record<string, 1 | -1>>;
  unique?: boolean;
  /** Only documents matching this filter are indexed. */
  partialFilterExpression?: Readonly<Record<string, unknown>>;
  /** TTL index: MongoDB removes documents this many seconds after the indexed date. */
  expireAfterSeconds?: number;
}

export interface CollectionIndexes {
  collection: string;
  indexes: readonly IndexSpec[];
}

export const USER_INDEXES: readonly IndexSpec[] = [
  { name: "email_1", key: { email: 1 }, unique: true },
  {
    name: "emailVerification.tokenHash_1",
    key: { "emailVerification.tokenHash": 1 },
    unique: true,
    partialFilterExpression: { "emailVerification.tokenHash": { $type: "string" } },
  },
  { name: "role_1_status_1_createdAt_-1", key: { role: 1, status: 1, createdAt: -1 } },
];

export const TEACHER_PROFILE_INDEXES: readonly IndexSpec[] = [{ name: "userId_1", key: { userId: 1 }, unique: true }];

export const SESSION_INDEXES: readonly IndexSpec[] = [
  { name: "tokenHash_1", key: { tokenHash: 1 }, unique: true },
  { name: "userId_1", key: { userId: 1 } },
  // Cleanup only. Whether a session is still valid is decided by comparing `expiresAt` with the server
  // clock on every request (§2.6.1); a document that is still present is never proof of validity.
  { name: "expiresAt_1", key: { expiresAt: 1 }, expireAfterSeconds: SESSION_TTL_CLEANUP_SECONDS },
];

/** Contract v0.4 §6.3a. The TTL index is cleanup only: validity is decided by comparing `expiresAt` with the clock. */
export const PENDING_REGISTRATION_INDEXES: readonly IndexSpec[] = [
  { name: "email_1", key: { email: 1 }, unique: true },
  { name: "tokenHash_1", key: { tokenHash: 1 }, unique: true },
  { name: "expiresAt_1", key: { expiresAt: 1 }, expireAfterSeconds: SESSION_TTL_CLEANUP_SECONDS },
];

export const AUTH_INDEXES: readonly CollectionIndexes[] = [
  { collection: COLLECTIONS.users, indexes: USER_INDEXES },
  { collection: COLLECTIONS.teacherProfiles, indexes: TEACHER_PROFILE_INDEXES },
  { collection: COLLECTIONS.sessions, indexes: SESSION_INDEXES },
  { collection: COLLECTIONS.pendingRegistrations, indexes: PENDING_REGISTRATION_INDEXES },
];

/** Mongoose's `schema.index(fields, options)` arguments for a spec. */
export function toSchemaIndexArgs(spec: IndexSpec): [Record<string, 1 | -1>, Record<string, unknown>] {
  const options: Record<string, unknown> = { name: spec.name };
  if (spec.unique) options.unique = true;
  if (spec.partialFilterExpression) options.partialFilterExpression = spec.partialFilterExpression;
  if (spec.expireAfterSeconds !== undefined) options.expireAfterSeconds = spec.expireAfterSeconds;
  return [{ ...spec.key }, options];
}

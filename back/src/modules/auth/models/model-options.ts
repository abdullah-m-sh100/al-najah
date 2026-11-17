import type { SchemaOptions } from "mongoose";

import { env } from "../../../config/env.js";

/**
 * Index and collection creation policy for the three authentication models (contract §6.5, R-DB4, AC-DB-06).
 *
 * Outside the test environment Mongoose never builds an index and never creates a collection by itself: a
 * server that starts against `alnajah_dev` (or production) changes nothing there. Indexes come only from the
 * explicit, reviewed `db:ensure-indexes` command. Under `NODE_ENV=test` the models build their own indexes so
 * that the `alnajah_test` database behaves like a migrated one.
 */
export function indexingPolicy(nodeEnv: string): Pick<SchemaOptions, "autoIndex" | "autoCreate"> {
  const isTest = nodeEnv === "test";
  return { autoIndex: isTest, autoCreate: isTest };
}

/** Shared schema options: explicit collection name, timestamps and the indexing policy above. */
export function baseSchemaOptions(collection: string): SchemaOptions {
  return {
    collection,
    timestamps: true,
    ...indexingPolicy(env.NODE_ENV),
  };
}

/**
 * Defence in depth for `toJSON()` / `toObject()`. Responses are produced by the allow-list mapper, never by
 * serialising a document (§6.4), but if a document is ever serialised by mistake these keys must not leave.
 */
const NEVER_SERIALISED = [
  "passwordHash",
  "passwordChangedAt",
  "emailVerification",
  "statusChangedBy",
  "statusChangedAt",
  "statusReason",
  "schemaVersion",
  "searchTokens",
  "searchTokensVersion",
  "tokenHash",
  "ip",
  "userAgent",
  "__v",
] as const;

export function stripSensitive(_doc: unknown, ret: Record<string, unknown>): Record<string, unknown> {
  for (const key of NEVER_SERIALISED) delete ret[key];
  return ret;
}

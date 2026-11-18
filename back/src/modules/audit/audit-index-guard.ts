import mongoose from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { AUDIT_COLLECTION } from "./audit.constants.js";
import { AUDIT_DEDUPE_INDEX } from "./audit-indexes.js";

/**
 * Readiness gate of the audit writes (contract 03 section 11.4, P2 contract section 6). An audit write must never happen
 * without the unique index IDX-04 (`dedupeKey_1`), because that index is what makes a retried write safe and what keeps one
 * event per transition. Without it the protected operation is refused with `503 SERVICE_UNAVAILABLE`, so a status change can
 * never go through unaudited by accident. The reads of the log need no guard.
 *
 * The guard accepts only a DEFINITION that is exactly right: the key `{ dedupeKey: 1 }`, unique, not partial, not sparse and
 * not a TTL index. A positive answer is cached per guard; a negative one is checked again on every call.
 */

/** The fields of an index description the guard looks at (the shape of `collection.indexes()`). */
export interface RawAuditIndex {
  name?: string;
  key?: Record<string, unknown>;
  unique?: boolean;
  sparse?: boolean;
  partialFilterExpression?: unknown;
  expireAfterSeconds?: unknown;
}

/** Why an existing index is not the required IDX-04, or `null` when it is exactly right. */
export function describeDedupeIndexProblem(indexes: readonly RawAuditIndex[]): string | null {
  const index = indexes.find((candidate) => candidate.name === AUDIT_DEDUPE_INDEX);
  if (index === undefined) return "missing";
  const keys = Object.entries(index.key ?? {});
  if (keys.length !== 1 || keys[0]?.[0] !== "dedupeKey" || keys[0]?.[1] !== 1) return "wrong_key";
  if (index.unique !== true) return "not_unique";
  if (index.partialFilterExpression !== undefined) return "partial";
  if (index.sparse === true) return "sparse";
  if (index.expireAfterSeconds !== undefined) return "ttl";
  return null;
}

/** Lists the indexes of the audit collection; an absent collection has none. */
export type AuditIndexProbe = () => Promise<readonly RawAuditIndex[]>;

const defaultProbe: AuditIndexProbe = async () => {
  try {
    return (await mongoose.connection.collection(AUDIT_COLLECTION).indexes()) as RawAuditIndex[];
  } catch (error) {
    // "ns does not exist": the collection has not been created yet, so it has no index.
    if (typeof error === "object" && error !== null && (error as { code?: number }).code === 26) return [];
    throw error;
  }
};

const unavailable = () => new AppError(503, "SERVICE_UNAVAILABLE", "The audit log is not available yet");

export function createAuditIndexGuard(probe: AuditIndexProbe = defaultProbe): () => Promise<void> {
  let confirmed = false;
  return async () => {
    if (confirmed) return;
    let indexes: readonly RawAuditIndex[];
    try {
      indexes = await probe();
    } catch (error) {
      logger.error(`audit.readiness_failed error=${error instanceof Error ? error.name : "unknown"}`);
      throw unavailable();
    }
    const problem = describeDedupeIndexProblem(indexes);
    if (problem !== null) {
      logger.error(`audit.index_unavailable index=${AUDIT_COLLECTION}.${AUDIT_DEDUPE_INDEX} problem=${problem} (run db:ensure-indexes --scope audit after owner approval)`);
      throw unavailable();
    }
    confirmed = true;
  };
}

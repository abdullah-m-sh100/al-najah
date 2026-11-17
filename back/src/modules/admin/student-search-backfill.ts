import mongoose from "mongoose";

import { COLLECTIONS, SCHEMA_VERSION } from "../auth/auth.constants.js";
import { normalizeSearchText, SEARCH_TOKENS_VERSION } from "./student-search.js";

/**
 * Backfill of `users.searchTokens` / `users.searchTokensVersion` for the students that were registered before Sprint 4.5
 * (contract 03 section 7, point 2; reconciliation I12). The maintenance command `npm run students:search-backfill` wraps it.
 *
 * SAFETY, by construction:
 *   - DRY RUN is the default and the only mode that runs unless `execute` is passed: it reads, counts and changes nothing.
 *   - it touches ONLY `role: "student"` documents of `schemaVersion: 1` whose `searchTokensVersion` is not the current one;
 *     teachers, admins and legacy documents are never matched;
 *   - each update is ONE conditional single-document update guarded by the very name it computed the tokens from and by
 *     "still not indexed", so a run that overlaps another run or a registration can never overwrite newer data, and a second
 *     run changes nothing (idempotent);
 *   - it writes the two derived fields only, with the native driver: `updatedAt`, the status, the sessions and every other
 *     field are left as they are;
 *   - it is bounded (`maxActions` students per run, in `_id` order, in batches) and may simply be run again;
 *   - the report holds COUNTS only: no name, no email, no id.
 */

export interface SearchBackfillOptions {
  /** `false` (default) = dry run. */
  execute?: boolean;
  /** Students handled per run (default 500, at most 100000). */
  maxActions?: number;
  /** Bulk-write batch size (default 200). */
  batchSize?: number;
}

export interface SearchBackfillReport {
  mode: "dry-run" | "execute";
  /** Students of the database (`role: "student"`, `schemaVersion: 1`). */
  studentsTotal: number;
  /** Students without the current tokens BEFORE the run - the reconciliation figure `studentsWithoutSearchTokens`. */
  studentsWithoutSearchTokens: number;
  /** Students this run looked at (at most `maxActions`). */
  examined: number;
  /** Examined students whose name yields no searchable word (they are indexed with an empty list, and can only be found by email). */
  unsearchableNames: number;
  /** Students updated (always 0 in a dry run). */
  updated: number;
  /** Examined students NOT updated because they changed or were indexed by someone else meanwhile (execute only). */
  skippedConcurrently: number;
  /** Students still without the current tokens AFTER the run (a dry run: the same as before). */
  remaining: number;
  /** `true` when `maxActions` stopped the run before every stale student was examined: run it again. */
  truncated: boolean;
}

const STUDENTS = { role: "student", schemaVersion: SCHEMA_VERSION } as const;
const STALE = { ...STUDENTS, searchTokensVersion: { $ne: SEARCH_TOKENS_VERSION } } as const;

export const BACKFILL_DEFAULTS = { maxActions: 500, batchSize: 200, maxMaxActions: 100_000 } as const;

export async function runSearchBackfill(options: SearchBackfillOptions = {}): Promise<SearchBackfillReport> {
  const execute = options.execute === true;
  const maxActions = options.maxActions ?? BACKFILL_DEFAULTS.maxActions;
  const batchSize = options.batchSize ?? BACKFILL_DEFAULTS.batchSize;
  if (!Number.isInteger(maxActions) || maxActions < 1 || maxActions > BACKFILL_DEFAULTS.maxMaxActions) {
    throw new RangeError(`maxActions must be a whole number between 1 and ${BACKFILL_DEFAULTS.maxMaxActions}`);
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new RangeError("batchSize must be a whole number between 1 and 1000");

  const users = mongoose.connection.collection(COLLECTIONS.users);
  const [studentsTotal, stale] = await Promise.all([users.countDocuments(STUDENTS), users.countDocuments(STALE)]);

  let examined = 0;
  let unsearchableNames = 0;
  let updated = 0;
  let batch: Array<{ id: unknown; fullName: string; tokens: string[] }> = [];

  const flush = async () => {
    if (batch.length === 0) return;
    const current = batch;
    batch = [];
    const result = await users.bulkWrite(
      current.map(({ id, fullName, tokens }) => ({
        updateOne: {
          // The guards: still a student of this marker, still the same name the tokens come from, still not indexed.
          filter: { _id: id, ...STUDENTS, fullName, searchTokensVersion: { $ne: SEARCH_TOKENS_VERSION } },
          update: { $set: { searchTokens: tokens, searchTokensVersion: SEARCH_TOKENS_VERSION } },
        },
      })) as never,
      { ordered: false },
    );
    updated += result.modifiedCount;
  };

  const cursor = users.find(STALE, { projection: { fullName: 1 } }).sort({ _id: 1 }).limit(maxActions);
  for await (const doc of cursor) {
    const fullName = typeof doc.fullName === "string" ? doc.fullName : "";
    const tokens = normalizeSearchText(fullName);
    examined += 1;
    if (tokens.length === 0) unsearchableNames += 1;
    if (!execute) continue;
    batch.push({ id: doc._id, fullName, tokens });
    if (batch.length >= batchSize) await flush();
  }
  if (execute) await flush();

  const remaining = execute ? await users.countDocuments(STALE) : stale;
  return {
    mode: execute ? "execute" : "dry-run",
    studentsTotal,
    studentsWithoutSearchTokens: stale,
    examined,
    unsearchableNames,
    updated,
    skippedConcurrently: execute ? examined - updated : 0,
    remaining,
    truncated: stale > examined,
  };
}

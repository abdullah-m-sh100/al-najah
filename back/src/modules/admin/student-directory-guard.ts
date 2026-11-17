import mongoose from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { STUDENT_NAME_SEARCH_INDEX } from "../auth/user-directory-indexes.js";
import { COLLECTIONS, SCHEMA_VERSION } from "../auth/auth.constants.js";
import { SEARCH_TOKENS_VERSION } from "./student-search.js";

/**
 * Readiness gate of the student NAME search (contract 03 §11.4, 07 §3.5). The name search must never return an incomplete
 * answer silently, so it is refused with `503 SERVICE_UNAVAILABLE` until BOTH are true:
 *
 *   1. the index `users.searchTokens_1__id_-1` exists (created by the owner-approved `db:ensure-indexes --scope directory`);
 *   2. every student carries the current `searchTokensVersion` (the owner-approved `students:search-backfill` has run).
 *
 * The list without `q`, the email search, the details and the memberships need neither and always work. A positive answer is
 * cached per guard (per process): new students are written WITH their tokens at registration, so completeness does not
 * decay; a negative answer is re-checked on every request (it is a cheap `findOne` that stops at the first stale student).
 */
export interface DirectoryProbes {
  /** Does the name-search index exist? */
  indexExists(): Promise<boolean>;
  /** Is there still a student without current tokens? */
  hasStudentWithoutTokens(): Promise<boolean>;
}

const defaultProbes: DirectoryProbes = {
  async indexExists() {
    try {
      return await mongoose.connection.collection(COLLECTIONS.users).indexExists(STUDENT_NAME_SEARCH_INDEX);
    } catch {
      return false; // e.g. the collection does not exist yet
    }
  },
  async hasStudentWithoutTokens() {
    const stale = await mongoose.connection.collection(COLLECTIONS.users).findOne(
      { role: "student", schemaVersion: SCHEMA_VERSION, searchTokensVersion: { $ne: SEARCH_TOKENS_VERSION } },
      { projection: { _id: 1 }, maxTimeMS: 5_000 },
    );
    return stale !== null;
  },
};

export function createNameSearchGuard(probes: DirectoryProbes = defaultProbes): () => Promise<void> {
  let confirmed = false;
  return async () => {
    if (confirmed) return;
    try {
      if (!(await probes.indexExists())) {
        logger.error(`students.index_missing index=users.${STUDENT_NAME_SEARCH_INDEX} (run db:ensure-indexes --scope directory after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Student name search is not available yet");
      }
      if (await probes.hasStudentWithoutTokens()) {
        logger.error("students.search_backfill_incomplete (run students:search-backfill after owner approval)");
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Student name search is not available yet");
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.error(`students.search_readiness_failed error=${error instanceof Error ? error.name : "unknown"}`);
      throw new AppError(503, "SERVICE_UNAVAILABLE", "Student name search is not available yet");
    }
    confirmed = true;
  };
}

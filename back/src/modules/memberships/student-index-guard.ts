import mongoose from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { REQUIRED_STUDENT_UNIQUE_INDEXES } from "./membership-indexes.js";

/**
 * Index readiness guard for student writes (plan §9, the G-D-04 pattern). Outside NODE_ENV=test nothing creates
 * indexes by itself (Sprint 1 R-DB4), so before `db:ensure-indexes --scope memberships` has run (owner-approved) an
 * insert would create an unindexed `memberships` / `studentProfiles` collection and the one-document-per-pair and
 * one-profile-per-student invariants would no longer be enforced by MongoDB. Registration completion and joining are
 * therefore refused with `503 SERVICE_UNAVAILABLE` — nothing written — until both unique indexes are seen. The positive
 * answer is cached per guard (per process).
 */
export type IndexProbe = (collection: string, index: string) => Promise<boolean>;

const defaultProbe: IndexProbe = async (collection, index) => {
  try {
    return await mongoose.connection.collection(collection).indexExists(index);
  } catch {
    return false; // e.g. the collection does not exist yet
  }
};

export function createStudentIndexGuard(probe: IndexProbe = defaultProbe): () => Promise<void> {
  let confirmed = false;
  return async () => {
    if (confirmed) return;
    for (const { collection, name } of REQUIRED_STUDENT_UNIQUE_INDEXES) {
      if (!(await probe(collection, name))) {
        logger.error(`students.index_missing index=${collection}.${name} (run db:ensure-indexes --scope memberships after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Student features are not available yet");
      }
    }
    confirmed = true;
  };
}

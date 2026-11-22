import mongoose from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { REQUIRED_QA_INDEXES } from "./qa-indexes.js";

/**
 * Index readiness (G-D-04 pattern): outside NODE_ENV=test nothing creates indexes, so the Q&A writes answer `503` until
 * `db:ensure-indexes --scope qa` has run (separate owner approval). The positive answer is cached.
 *
 * Authorisation lives in the two services and is evaluated on EVERY request from stored records only: a teacher reaches a
 * thread only through `teacherId`, a student only through `studentId` AND an approved membership of the thread's group
 * (the Sprint 4 `studentReadableGroup` rule). Anything else is `404`; an administrator never reaches these routes (403).
 */
export function createQaIndexGuard(
  probe: (collection: string, index: string) => Promise<boolean> = async (collection, index) => {
    try {
      return await mongoose.connection.collection(collection).indexExists(index);
    } catch {
      return false;
    }
  },
): () => Promise<void> {
  let confirmed = false;
  return async () => {
    if (confirmed) return;
    for (const { collection, name } of REQUIRED_QA_INDEXES) {
      if (!(await probe(collection, name))) {
        logger.error(`qa.index_missing index=${collection}.${name} (run db:ensure-indexes --scope qa after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Questions are not available yet");
      }
    }
    confirmed = true;
  };
}

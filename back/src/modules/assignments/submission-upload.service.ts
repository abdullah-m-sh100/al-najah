import type { Readable } from "node:stream";

import type { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { UploadRejectedError, type ContentStorage } from "../content/content-storage.js";
import { sanitizeOriginalName } from "../content/content.schemas.js";
import { ASSIGNMENT_LIMITS, ASSIGNMENT_SCHEMA_VERSION, MAX_CONCURRENT_UPLOADS_PER_STUDENT } from "./assignment.constants.js";
import {
  assignmentClosed,
  submissionFileInvalid,
  submissionFileTooLarge,
  submissionGraded,
  submissionInvalid,
  submissionNotFound,
  submissionRevisionConflict,
  submissionUploadIncomplete,
  submissionUploadsBusy,
} from "./assignment.errors.js";
import { toStudentSubmission, type StudentSubmissionDto } from "./assignment.mapper.js";
import { isClosed, modeAllowsPdf } from "./assignment-rules.js";
import { createAssignmentIndexGuard, readableAssignment } from "./assignment-access.js";
import { Assignment, type AssignmentLean } from "./models/assignment.model.js";
import { Submission } from "./models/submission.model.js";
import { createFirstSubmission, currentSubmission, replaceSubmission } from "./submission-writes.js";

/**
 * PDF submission (contract §7) — a bounded RAW-BINARY request (`Content-Type: application/pdf`, the body is the file).
 * Standalone MongoDB: no transaction spans the record and the file, so the protocol is ordered so that every interruption
 * leaves either nothing visible or an unreferenced file that no code ever serves:
 *
 *   authorise (published, approved membership) → mode allows a PDF → before the deadline → the named revision fits
 *   → declared size ≤ 20 MiB → per-student concurrency ≤ 2
 *   → stream to `tmp/<key>.part` (bounded, hashed, %PDF- … %%EOF checked)       [failure: temp removed, nothing else]
 *   → fsync + atomic rename to `pdf/<key>`                                      [failure: temp removed]
 *   → deadline checked AGAIN (an upload can take a while) and ONE conditional commit of `file`
 *                                              [lost / refused: the NEW, never-committed file is removed, nothing else changes]
 *
 * A replaced (superseded) file is KEPT — S6-17 forbids deleting committed files. The storage is the dedicated
 * submission root, which `content:cleanup` never reads.
 */

export interface SubmissionUploadInput {
  studentId: Types.ObjectId;
  assignmentId: string;
  revision: number;
  fileName: string | undefined;
  declaredLength: number | null;
  body: Readable;
}

export interface SubmissionUploadService {
  upload(input: SubmissionUploadInput): Promise<StudentSubmissionDto>;
}

export interface SubmissionUploadServiceOptions {
  storage: ContentStorage;
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  maxBytes?: number;
}

export function createSubmissionUploadService(options: SubmissionUploadServiceOptions): SubmissionUploadService {
  const { storage } = options;
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createAssignmentIndexGuard();
  const maxBytes = options.maxBytes ?? ASSIGNMENT_LIMITS.pdfMaxBytes;
  const active = new Map<string, number>();

  return {
    async upload(input) {
      await ensureIndexes();
      const { assignment } = await readableAssignment(input.studentId, input.assignmentId);
      if (!modeAllowsPdf(assignment.submissionMode)) throw submissionInvalid("mode_pdf_not_allowed");
      if (isClosed(assignment.dueAt, now())) throw assignmentClosed(assignment.dueAt);

      // Refuse a doomed request BEFORE reading a possibly large body (the conditional commit below stays the authority).
      const existing = await currentSubmission(assignment._id, input.studentId);
      if (input.revision === 0) {
        if (existing) throw submissionRevisionConflict(existing.revision);
      } else {
        if (!existing) throw submissionNotFound();
        if (existing.status === "graded") throw submissionGraded();
        if (existing.revision !== input.revision) throw submissionRevisionConflict(existing.revision);
      }
      if (input.declaredLength !== null && input.declaredLength > maxBytes) throw submissionFileTooLarge();

      const who = input.studentId.toString();
      if ((active.get(who) ?? 0) >= MAX_CONCURRENT_UPLOADS_PER_STUDENT) throw submissionUploadsBusy();
      active.set(who, (active.get(who) ?? 0) + 1);
      const key = storage.newKey();
      let finalised = false;
      try {
        let info;
        try {
          info = await storage.writeTemp(key, input.body, maxBytes);
        } catch (error) {
          await storage.removeTemp(key);
          if (error instanceof UploadRejectedError) {
            if (error.reason === "too_large") throw submissionFileTooLarge();
            if (error.reason === "invalid_pdf") throw submissionFileInvalid();
            throw submissionUploadIncomplete();
          }
          throw error;
        }
        try {
          await storage.finalize(key);
        } catch (error) {
          await storage.removeTemp(key);
          throw error;
        }
        finalised = true;

        // The deadline is re-read after the (possibly long) upload: the server clock decides at the moment of the commit.
        const fresh = await Assignment.findOne({ _id: assignment._id, status: "published", schemaVersion: ASSIGNMENT_SCHEMA_VERSION }).lean<AssignmentLean>();
        if (!fresh) throw submissionNotFound();
        const at = now();
        if (isClosed(fresh.dueAt, at)) throw assignmentClosed(fresh.dueAt);

        const file = { storageKey: key, originalName: sanitizeOriginalName(input.fileName, "submission"), sizeBytes: info.sizeBytes, sha256: info.sha256 };
        const saved =
          input.revision === 0
            ? await createFirstSubmission(fresh, input.studentId, { text: null, file }, at)
            : await replaceSubmission(fresh, input.studentId, input.revision, { file }, at);
        logger.info(`assignments.pdf_submitted assignmentId=${input.assignmentId}`);
        return toStudentSubmission(saved, fresh.maxScore);
      } catch (error) {
        if (finalised) {
          // The new file was never committed by an ANSWERED refusal: remove it. For an unexpected failure the commit may
          // have happened anyway (an ambiguous driver error), so a file that a record already references is never removed.
          const referenced = error instanceof AppError ? false : await Submission.exists({ "file.storageKey": key }).then((row) => row !== null, () => true);
          if (!referenced) await storage.removeFinal(key).catch(() => undefined);
        }
        throw error;
      } finally {
        const left = (active.get(who) ?? 1) - 1;
        if (left <= 0) active.delete(who);
        else active.set(who, left);
      }
    },
  };
}

import type { Types } from "mongoose";

import { isDuplicateKeyError } from "../auth/registration.repository.js";
import { ASSIGNMENT_SCHEMA_VERSION } from "./assignment.constants.js";
import { submissionGraded, submissionInvalid, submissionNotFound, submissionRevisionConflict } from "./assignment.errors.js";
import { missingComponent } from "./assignment-rules.js";
import { Assignment, type AssignmentLean } from "./models/assignment.model.js";
import { Submission, type SubmissionFile, type SubmissionLean } from "./models/submission.model.js";

/**
 * The two writes of a student's submission, shared by the text route and the PDF upload (contract §7). Both are single
 * conditional operations; nothing here deletes a file. The caller has already authorised the student, checked the mode and
 * the deadline.
 */

const MINE = { schemaVersion: ASSIGNMENT_SCHEMA_VERSION } as const;

/**
 * The FIRST submission of a student: the assignment is locked first (idempotent; freezes `maxScore` and `submissionMode`,
 * S6-15), then the document is inserted. The unique index `(assignmentId, studentId)` is the authority: a parallel first
 * submission loses with `409 SUBMISSION_REVISION_CONFLICT` carrying the winner's revision. A failed insert leaves a locked
 * assignment without a submission (conservative, documented, contract §6/§12).
 */
export async function createFirstSubmission(
  assignment: AssignmentLean,
  studentId: Types.ObjectId,
  data: { text: string | null; file: SubmissionFile | null },
  at: Date,
): Promise<SubmissionLean> {
  const invalid = missingComponent(assignment.submissionMode, data.text !== null, data.file !== null);
  if (invalid) throw submissionInvalid(invalid);
  await Assignment.updateOne({ _id: assignment._id, status: "published", lockedAt: null, ...MINE }, { $set: { lockedAt: at } });
  try {
    const created = await Submission.create({
      assignmentId: assignment._id,
      groupId: assignment.groupId,
      teacherId: assignment.teacherId,
      studentId,
      text: data.text,
      file: data.file,
      status: "submitted",
      revision: 1,
      gradeRevision: 0,
      submittedAt: at,
      schemaVersion: ASSIGNMENT_SCHEMA_VERSION,
    });
    return created.toObject() as SubmissionLean;
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const winner = await Submission.findOne({ assignmentId: assignment._id, studentId, ...MINE }).select("revision").lean<{ revision: number }>();
    if (!winner) throw error;
    throw submissionRevisionConflict(winner.revision);
  }
}

/**
 * A replacement before the deadline: ONE conditional update `{ studentId, status: "submitted", revision }` + `$inc revision`.
 * Text may become empty only while a PDF exists (the PDF is never removed by a student). A graded submission is frozen.
 */
export async function replaceSubmission(
  assignment: AssignmentLean,
  studentId: Types.ObjectId,
  expectedRevision: number,
  change: { text: string | null } | { file: SubmissionFile },
  at: Date,
): Promise<SubmissionLean> {
  const existing = await Submission.findOne({ assignmentId: assignment._id, studentId, ...MINE }).lean<SubmissionLean>();
  if (!existing) throw submissionNotFound();
  if (existing.status === "graded") throw submissionGraded();
  if ("text" in change) {
    const invalid = missingComponent(assignment.submissionMode, change.text !== null, existing.file !== null);
    if (invalid) throw submissionInvalid(invalid);
  }
  const set = "text" in change ? { text: change.text, replacedAt: at } : { file: change.file, replacedAt: at };
  const updated = await Submission.findOneAndUpdate(
    { _id: existing._id, studentId, assignmentId: assignment._id, status: "submitted", revision: expectedRevision, ...MINE },
    { $set: set, $inc: { revision: 1 } },
    { returnDocument: "after", runValidators: true },
  ).lean<SubmissionLean>();
  if (updated) return updated;
  const current = await Submission.findOne({ _id: existing._id, ...MINE }).select("status revision").lean<Pick<SubmissionLean, "status" | "revision">>();
  if (!current) throw submissionNotFound();
  if (current.status === "graded") throw submissionGraded();
  throw submissionRevisionConflict(current.revision);
}

/** The revision a client may name for the next write: `0` = create, otherwise the stored one. */
export async function currentSubmission(assignmentId: Types.ObjectId, studentId: Types.ObjectId): Promise<SubmissionLean | null> {
  return Submission.findOne({ assignmentId, studentId, ...MINE }).lean<SubmissionLean>();
}

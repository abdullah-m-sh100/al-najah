import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { ASSIGNMENT_LIMITS, ASSIGNMENT_SCHEMA_VERSION, SUBMISSION_COLLECTION, SUBMISSION_STATUSES, type SubmissionStatus } from "../assignment.constants.js";
import { SUBMISSION_INDEXES } from "../assignment-indexes.js";

/**
 * `assignmentSubmissions` (Sprint 6 contract §7): ONE per (assignment, student) — the unique index is the authority.
 * `revision` counts the STUDENT's changes, `gradeRevision` the TEACHER's. Every change is a conditional update; the score
 * fields are written only by the grading call. `file.storageKey` is an opaque key of the dedicated submission storage and
 * is never returned.
 */
export interface SubmissionFile {
  storageKey: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
}

export interface SubmissionRecord {
  assignmentId: Types.ObjectId;
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  studentId: Types.ObjectId;
  text: string | null;
  file: SubmissionFile | null;
  status: SubmissionStatus;
  revision: number;
  gradeRevision: number;
  submittedAt: Date;
  replacedAt: Date | null;
  score: number | null;
  feedback: string | null;
  gradedAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const fileSchema = new Schema<SubmissionFile>(
  {
    storageKey: { type: String, required: true, match: /^[0-9a-f]{32}$/ },
    originalName: { type: String, required: true, maxlength: ASSIGNMENT_LIMITS.originalName.max },
    sizeBytes: { type: Number, required: true, min: 1, max: ASSIGNMENT_LIMITS.pdfMaxBytes },
    sha256: { type: String, required: true, match: /^[0-9a-f]{64}$/ },
  },
  { _id: false },
);

const submissionSchema = new Schema<SubmissionRecord>(
  {
    assignmentId: { type: Schema.Types.ObjectId, ref: "Assignment", required: true, immutable: true },
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    text: { type: String, default: null, maxlength: ASSIGNMENT_LIMITS.submissionText.max },
    file: { type: fileSchema, default: null },
    status: { type: String, required: true, enum: SUBMISSION_STATUSES, default: "submitted" },
    revision: { type: Number, required: true, default: 1, min: 1 },
    gradeRevision: { type: Number, required: true, default: 0, min: 0 },
    submittedAt: { type: Date, required: true, immutable: true },
    replacedAt: { type: Date, default: null },
    score: { type: Number, default: null, min: 0, max: ASSIGNMENT_LIMITS.maxScore.max, validate: { validator: (v: number | null) => v === null || Number.isInteger(v), message: "score must be an integer" } },
    feedback: { type: String, default: null, maxlength: ASSIGNMENT_LIMITS.feedback.max },
    gradedAt: { type: Date, default: null },
    schemaVersion: { type: Number, required: true, default: ASSIGNMENT_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(SUBMISSION_COLLECTION), strict: true },
);

for (const spec of SUBMISSION_INDEXES) submissionSchema.index(...toSchemaIndexArgs(spec));

export type SubmissionDocument = HydratedDocument<SubmissionRecord>;
export type SubmissionLean = SubmissionRecord & { _id: Types.ObjectId };

export const Submission: Model<SubmissionRecord> =
  (mongoose.models.AssignmentSubmission as Model<SubmissionRecord> | undefined) ?? model<SubmissionRecord>("AssignmentSubmission", submissionSchema);

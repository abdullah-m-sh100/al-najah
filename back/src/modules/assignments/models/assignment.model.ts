import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { ASSIGNMENT_COLLECTION, ASSIGNMENT_LIMITS, ASSIGNMENT_SCHEMA_VERSION, ASSIGNMENT_STATUSES, SUBMISSION_MODES, type AssignmentStatus, type SubmissionMode } from "../assignment.constants.js";
import { ASSIGNMENT_INDEXES } from "../assignment-indexes.js";

/**
 * `assignments` (Sprint 6 contract §6). Belongs to ONE group; `groupId` and `teacherId` (copied from the stored group,
 * never from a request) are immutable. `revision` guards every edit; `lockedAt` is set by the first submission and then
 * freezes `maxScore` and `submissionMode` (S6-15). There is deliberately NO `workspaceId` (S6-02, §3).
 */
export interface AssignmentRecord {
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  title: string;
  instructions: string | null;
  status: AssignmentStatus;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: Date | null;
  revision: number;
  publishedAt: Date | null;
  lockedAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const assignmentSchema = new Schema<AssignmentRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    title: { type: String, required: true, minlength: ASSIGNMENT_LIMITS.title.min, maxlength: ASSIGNMENT_LIMITS.title.max },
    instructions: { type: String, default: null, maxlength: ASSIGNMENT_LIMITS.instructions.max },
    status: { type: String, required: true, enum: ASSIGNMENT_STATUSES },
    submissionMode: { type: String, required: true, enum: SUBMISSION_MODES },
    maxScore: {
      type: Number,
      required: true,
      default: ASSIGNMENT_LIMITS.maxScore.default,
      min: ASSIGNMENT_LIMITS.maxScore.min,
      max: ASSIGNMENT_LIMITS.maxScore.max,
      validate: { validator: Number.isInteger, message: "maxScore must be an integer" },
    },
    dueAt: { type: Date, default: null },
    revision: { type: Number, required: true, default: 1, min: 1 },
    publishedAt: { type: Date, default: null },
    lockedAt: { type: Date, default: null },
    schemaVersion: { type: Number, required: true, default: ASSIGNMENT_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(ASSIGNMENT_COLLECTION), strict: true },
);

for (const spec of ASSIGNMENT_INDEXES) assignmentSchema.index(...toSchemaIndexArgs(spec));

export type AssignmentDocument = HydratedDocument<AssignmentRecord>;
export type AssignmentLean = AssignmentRecord & { _id: Types.ObjectId };

export const Assignment: Model<AssignmentRecord> =
  (mongoose.models.Assignment as Model<AssignmentRecord> | undefined) ?? model<AssignmentRecord>("Assignment", assignmentSchema);

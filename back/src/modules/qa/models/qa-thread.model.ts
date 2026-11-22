import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { QA_AUTHOR_ROLES, QA_LIMITS, QA_SCHEMA_VERSION, QA_THREAD_COLLECTION, type QaAuthorRole } from "../qa.constants.js";
import { QA_THREAD_INDEXES } from "../qa-indexes.js";

/**
 * `qaThreads` (Sprint 6 contract §9): ONE private conversation between `studentId` and the owning teacher of `groupId`.
 * `groupId`, `teacherId`, `studentId`, `createdBy` are immutable and come from stored records, never from a request. The
 * `title` is immutable; deleting the thread ERASES it (`title: null`) and keeps the record as a tombstone. There is
 * deliberately NO `workspaceId` (S6-02).
 */
export interface QaThreadRecord {
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  studentId: Types.ObjectId;
  createdBy: QaAuthorRole;
  title: string | null;
  lastPostAt: Date;
  deletedAt: Date | null;
  deletedBy: QaAuthorRole | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const threadSchema = new Schema<QaThreadRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    createdBy: { type: String, required: true, enum: QA_AUTHOR_ROLES, immutable: true },
    title: { type: String, default: null, minlength: QA_LIMITS.title.min, maxlength: QA_LIMITS.title.max },
    lastPostAt: { type: Date, required: true },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: String, enum: [...QA_AUTHOR_ROLES, null], default: null },
    schemaVersion: { type: Number, required: true, default: QA_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(QA_THREAD_COLLECTION), strict: true },
);

for (const spec of QA_THREAD_INDEXES) threadSchema.index(...toSchemaIndexArgs(spec));

export type QaThreadDocument = HydratedDocument<QaThreadRecord>;
export type QaThreadLean = QaThreadRecord & { _id: Types.ObjectId };

export const QaThread: Model<QaThreadRecord> = (mongoose.models.QaThread as Model<QaThreadRecord> | undefined) ?? model<QaThreadRecord>("QaThread", threadSchema);

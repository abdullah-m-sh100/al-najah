import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { QA_AUTHOR_ROLES, QA_LIMITS, QA_POST_COLLECTION, QA_SCHEMA_VERSION, type QaAuthorRole } from "../qa.constants.js";
import { QA_POST_INDEXES } from "../qa-indexes.js";

/**
 * `qaPosts` (Sprint 6 contract §9). `body` is plain text; deleting a post ERASES it (`body: null`) and keeps the record as
 * a tombstone with `deletedBy`, so no response can ever leak deleted text. `revision` guards the author's edits.
 */
export interface QaPostRecord {
  threadId: Types.ObjectId;
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  studentId: Types.ObjectId;
  authorId: Types.ObjectId;
  authorRole: QaAuthorRole;
  body: string | null;
  isOpening: boolean;
  revision: number;
  editedAt: Date | null;
  deletedAt: Date | null;
  deletedBy: QaAuthorRole | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const postSchema = new Schema<QaPostRecord>(
  {
    threadId: { type: Schema.Types.ObjectId, ref: "QaThread", required: true, immutable: true },
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    authorId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    authorRole: { type: String, required: true, enum: QA_AUTHOR_ROLES, immutable: true },
    body: { type: String, default: null, minlength: QA_LIMITS.body.min, maxlength: QA_LIMITS.body.max },
    isOpening: { type: Boolean, required: true, default: false, immutable: true },
    revision: { type: Number, required: true, default: 1, min: 1 },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: String, enum: [...QA_AUTHOR_ROLES, null], default: null },
    schemaVersion: { type: Number, required: true, default: QA_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(QA_POST_COLLECTION), strict: true },
);

for (const spec of QA_POST_INDEXES) postSchema.index(...toSchemaIndexArgs(spec));

export type QaPostDocument = HydratedDocument<QaPostRecord>;
export type QaPostLean = QaPostRecord & { _id: Types.ObjectId };

export const QaPost: Model<QaPostRecord> = (mongoose.models.QaPost as Model<QaPostRecord> | undefined) ?? model<QaPostRecord>("QaPost", postSchema);

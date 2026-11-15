import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { LESSON_INDEXES } from "../content-indexes.js";
import { CONTENT_LIMITS, CONTENT_SCHEMA_VERSION, LESSON_COLLECTION, LESSON_STATUSES, type LessonStatus } from "../content.constants.js";

/**
 * `lessons` (Sprint 4 contract §3). A lesson belongs to ONE group; `groupId` and `teacherId` (copied from the stored
 * group, never from a request) are immutable. `revision` is the optimistic-concurrency counter: every edit names the
 * revision it read. `attachmentSlots` (≤ 10) is the atomic attachment quota (contract §5), `attachmentSeq` gives the
 * attachment order. Deleting is soft (`status: "deleted"`, `deletedAt`).
 */
export interface LessonHistoryEntry {
  action: "created" | "edited" | "published" | "unpublished" | "deleted";
  at: Date;
  actorId: Types.ObjectId;
}

export interface ContentSlot {
  id: Types.ObjectId;
  reservedAt: Date;
}

export interface LessonRecord {
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  title: string;
  description: string | null;
  status: LessonStatus;
  position: number;
  revision: number;
  publishedAt: Date | null;
  deletedAt: Date | null;
  attachmentSlots: ContentSlot[];
  attachmentSeq: number;
  history: LessonHistoryEntry[];
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export const slotSchema = new Schema<ContentSlot>({ id: { type: Schema.Types.ObjectId, required: true }, reservedAt: { type: Date, required: true } }, { _id: false });

const historySchema = new Schema<LessonHistoryEntry>(
  {
    action: { type: String, required: true, enum: ["created", "edited", "published", "unpublished", "deleted"] },
    at: { type: Date, required: true },
    actorId: { type: Schema.Types.ObjectId, required: true },
  },
  { _id: false },
);

const lessonSchema = new Schema<LessonRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    title: { type: String, required: true, minlength: CONTENT_LIMITS.lessonTitle.min, maxlength: CONTENT_LIMITS.lessonTitle.max },
    description: { type: String, default: null, maxlength: CONTENT_LIMITS.lessonDescription.max },
    status: { type: String, required: true, enum: LESSON_STATUSES },
    position: { type: Number, required: true },
    revision: { type: Number, required: true, default: 1, min: 1 },
    publishedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    attachmentSlots: { type: [slotSchema], default: [] },
    attachmentSeq: { type: Number, required: true, default: 0, min: 0 },
    history: { type: [historySchema], default: [] },
    schemaVersion: { type: Number, required: true, default: CONTENT_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(LESSON_COLLECTION), strict: true },
);

for (const spec of LESSON_INDEXES) lessonSchema.index(...toSchemaIndexArgs(spec));

export type LessonDocument = HydratedDocument<LessonRecord>;

export const Lesson: Model<LessonRecord> = (mongoose.models.Lesson as Model<LessonRecord> | undefined) ?? model<LessonRecord>("Lesson", lessonSchema);

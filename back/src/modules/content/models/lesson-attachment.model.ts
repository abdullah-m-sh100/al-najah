import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { ATTACHMENT_INDEXES } from "../content-indexes.js";
import {
  ATTACHMENT_COLLECTION,
  ATTACHMENT_KINDS,
  ATTACHMENT_STATUSES,
  CONTENT_LIMITS,
  CONTENT_SCHEMA_VERSION,
  STORAGE_KEY_PATTERN,
  VIDEO_PROVIDERS,
  type AttachmentKind,
  type AttachmentStatus,
  type VideoProvider,
} from "../content.constants.js";

/**
 * `lessonAttachments` (Sprint 4 contract §4). `lessonId`, `groupId` and `teacherId` are copied from the stored lesson.
 * A PDF stores only an opaque random `storageKey` (never a path, never a client name) plus display metadata; a video
 * stores only the provider and its validated id — the embed URL is always rebuilt by the server.
 */
export interface PdfMeta {
  storageKey: string;
  originalName: string;
  sizeBytes: number | null;
  sha256: string | null;
  mimeType: "application/pdf";
}

export interface VideoMeta {
  provider: VideoProvider;
  videoId: string;
  /** Vimeo unlisted-video hash (`h`), validated; `null` otherwise. */
  hash: string | null;
}

export interface LessonAttachmentRecord {
  lessonId: Types.ObjectId;
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  kind: AttachmentKind;
  title: string;
  position: number;
  status: AttachmentStatus;
  pdf: PdfMeta | null;
  video: VideoMeta | null;
  deletedAt: Date | null;
  failedAt: Date | null;
  /** Set by `content:cleanup` once the physical file of a deleted/failed attachment has been removed. */
  fileRemovedAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const pdfSchema = new Schema<PdfMeta>(
  {
    storageKey: { type: String, required: true, validate: { validator: (v: string) => STORAGE_KEY_PATTERN.test(v), message: "invalid storage key" } },
    originalName: { type: String, required: true, maxlength: CONTENT_LIMITS.originalName.max },
    sizeBytes: { type: Number, default: null, min: 1, max: CONTENT_LIMITS.pdfMaxBytes },
    sha256: { type: String, default: null, match: /^[0-9a-f]{64}$/ },
    mimeType: { type: String, required: true, enum: ["application/pdf"] },
  },
  { _id: false },
);

const videoSchema = new Schema<VideoMeta>(
  {
    provider: { type: String, required: true, enum: VIDEO_PROVIDERS },
    videoId: { type: String, required: true, maxlength: 32 },
    hash: { type: String, default: null, maxlength: 32 },
  },
  { _id: false },
);

const attachmentSchema = new Schema<LessonAttachmentRecord>(
  {
    lessonId: { type: Schema.Types.ObjectId, ref: "Lesson", required: true, immutable: true },
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    kind: { type: String, required: true, enum: ATTACHMENT_KINDS, immutable: true },
    title: { type: String, required: true, minlength: CONTENT_LIMITS.attachmentTitle.min, maxlength: CONTENT_LIMITS.attachmentTitle.max },
    position: { type: Number, required: true },
    status: { type: String, required: true, enum: ATTACHMENT_STATUSES },
    pdf: { type: pdfSchema, default: null },
    video: { type: videoSchema, default: null },
    deletedAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    fileRemovedAt: { type: Date, default: null },
    schemaVersion: { type: Number, required: true, default: CONTENT_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(ATTACHMENT_COLLECTION), strict: true },
);

for (const spec of ATTACHMENT_INDEXES) attachmentSchema.index(...toSchemaIndexArgs(spec));

export type LessonAttachmentDocument = HydratedDocument<LessonAttachmentRecord>;

export const LessonAttachment: Model<LessonAttachmentRecord> =
  (mongoose.models.LessonAttachment as Model<LessonAttachmentRecord> | undefined) ??
  model<LessonAttachmentRecord>("LessonAttachment", attachmentSchema);

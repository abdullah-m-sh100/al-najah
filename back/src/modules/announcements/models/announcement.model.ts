import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import {
  ANNOUNCEMENT_COLLECTION,
  ANNOUNCEMENT_LIMITS,
  ANNOUNCEMENT_SCHEMA_VERSION,
  ANNOUNCEMENT_STATUSES,
  type AnnouncementStatus,
} from "../announcement.constants.js";
import { ANNOUNCEMENT_INDEXES } from "../announcement-indexes.js";

/**
 * `announcements` (Sprint 7 contract §5).
 * Belongs to ONE group; `groupId` and `teacherId` are immutable.
 * `revision` guards edits and deletion.
 * No `workspaceId` (S7-04).
 */
export interface AnnouncementRecord {
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  title: string;
  body: string;
  status: AnnouncementStatus;
  publishedAt: Date | null;
  revision: number;
  deletedAt: Date | null;
  deletedBy: Types.ObjectId | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const announcementSchema = new Schema<AnnouncementRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    title: {
      type: String,
      required: true,
      minlength: ANNOUNCEMENT_LIMITS.titleMin,
      maxlength: ANNOUNCEMENT_LIMITS.titleMax,
    },
    body: {
      type: String,
      required: true,
      minlength: ANNOUNCEMENT_LIMITS.bodyMin,
      maxlength: ANNOUNCEMENT_LIMITS.bodyMax,
    },
    status: {
      type: String,
      required: true,
      enum: ANNOUNCEMENT_STATUSES,
      default: "draft",
    },
    publishedAt: { type: Date, default: null },
    revision: { type: Number, required: true, default: 1, min: 1 },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    schemaVersion: {
      type: Number,
      required: true,
      default: ANNOUNCEMENT_SCHEMA_VERSION,
      immutable: true,
      min: 1,
    },
  },
  baseSchemaOptions(ANNOUNCEMENT_COLLECTION),
);

for (const index of ANNOUNCEMENT_INDEXES) {
  const [fields, options] = toSchemaIndexArgs(index);
  announcementSchema.index(fields, options);
}

export type AnnouncementDocument = HydratedDocument<AnnouncementRecord>;
export type AnnouncementModel = Model<AnnouncementRecord>;

export const Announcement: AnnouncementModel =
  (mongoose.models[ANNOUNCEMENT_COLLECTION] as AnnouncementModel | undefined) ??
  model<AnnouncementRecord, AnnouncementModel>(ANNOUNCEMENT_COLLECTION, announcementSchema, ANNOUNCEMENT_COLLECTION);

export type AnnouncementLean = AnnouncementRecord & { _id: Types.ObjectId };

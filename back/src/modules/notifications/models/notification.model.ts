import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import {
  NOTIFICATION_COLLECTION,
  NOTIFICATION_LIMITS,
  NOTIFICATION_SCHEMA_VERSION,
  NOTIFICATION_TARGET_TYPES,
  NOTIFICATION_TYPES,
  type NotificationTargetType,
  type NotificationType,
} from "../notification.constants.js";
import { NOTIFICATION_INDEXES } from "../notification-indexes.js";

export interface NotificationRecord {
  recipientId: Types.ObjectId;
  recipientRole: "teacher" | "student";
  sourceEventId: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: NotificationTargetType;
  targetId: Types.ObjectId;
  groupId: Types.ObjectId;
  groupName: string;
  readAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<NotificationRecord>(
  {
    recipientId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    recipientRole: { type: String, required: true, enum: ["teacher", "student"], immutable: true },
    sourceEventId: { type: String, required: true, immutable: true },
    type: { type: String, required: true, enum: NOTIFICATION_TYPES, immutable: true },
    title: { type: String, required: true, maxlength: NOTIFICATION_LIMITS.titleMax },
    body: { type: String, required: true, maxlength: NOTIFICATION_LIMITS.bodyMax },
    targetType: { type: String, required: true, enum: NOTIFICATION_TARGET_TYPES, immutable: true },
    targetId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    groupName: { type: String, required: true },
    readAt: { type: Date, default: null },
    schemaVersion: {
      type: Number,
      required: true,
      default: NOTIFICATION_SCHEMA_VERSION,
      immutable: true,
      min: 1,
    },
  },
  baseSchemaOptions(NOTIFICATION_COLLECTION),
);

for (const index of NOTIFICATION_INDEXES) {
  const [fields, options] = toSchemaIndexArgs(index);
  notificationSchema.index(fields, options);
}

export type NotificationDocument = HydratedDocument<NotificationRecord>;
export type NotificationModel = Model<NotificationRecord>;

export const Notification: NotificationModel =
  (mongoose.models[NOTIFICATION_COLLECTION] as NotificationModel | undefined) ??
  model<NotificationRecord, NotificationModel>(NOTIFICATION_COLLECTION, notificationSchema, NOTIFICATION_COLLECTION);

export type NotificationLean = NotificationRecord & { _id: Types.ObjectId };

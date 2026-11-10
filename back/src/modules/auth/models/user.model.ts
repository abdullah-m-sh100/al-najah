import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import {
  type AccountStatus,
  ACCOUNT_STATUSES,
  COLLECTIONS,
  E164_PATTERN,
  EMAIL_PATTERN,
  LIMITS,
  SCHEMA_VERSION,
  USER_ROLES,
  type UserRole,
} from "../auth.constants.js";
import { toSchemaIndexArgs, USER_INDEXES } from "../auth-indexes.js";
import { baseSchemaOptions, stripSensitive } from "./model-options.js";

/**
 * `users` (contract §6.1).
 *
 * Secrets are `select: false` so a plain query never loads them: `passwordHash` and the verification token
 * hash must be requested explicitly (`.select("+passwordHash")`).
 */
export interface UserRecord {
  fullName: string;
  email: string;
  phone: string | null;
  passwordHash: string;
  passwordChangedAt: Date;
  role: UserRole;
  status: AccountStatus;
  statusReason: string | null;
  statusChangedAt: Date | null;
  statusChangedBy: Types.ObjectId | null;
  emailVerifiedAt: Date | null;
  emailVerification: {
    tokenHash: string | null;
    expiresAt: Date | null;
    lastSentAt: Date | null;
    sendCount: number;
    windowStartedAt: Date | null;
  };
  lastLoginAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<UserRecord>(
  {
    fullName: {
      type: String,
      required: true,
      minlength: LIMITS.fullName.min,
      maxlength: LIMITS.fullName.max,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      maxlength: LIMITS.email.max,
      validate: { validator: (value: string) => EMAIL_PATTERN.test(value), message: "email is not valid" },
    },
    phone: {
      type: String,
      default: null,
      // Required for teachers (service and validator); optional for the other roles.
      required: [
        function requiredForTeachers(this: { role?: string }) {
          return this.role === "teacher";
        },
        "phone is required for teachers",
      ],
      validate: {
        validator: (value: string | null) => value === null || E164_PATTERN.test(value),
        message: "phone must be in E.164 format",
      },
    },
    passwordHash: { type: String, required: true, select: false },
    passwordChangedAt: { type: Date, required: true, default: () => new Date() },
    role: { type: String, required: true, enum: USER_ROLES, immutable: true },
    status: { type: String, required: true, enum: ACCOUNT_STATUSES },
    statusReason: { type: String, default: null, maxlength: LIMITS.statusReason.max },
    statusChangedAt: { type: Date, default: null },
    statusChangedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    emailVerifiedAt: { type: Date, default: null },
    emailVerification: {
      tokenHash: { type: String, default: null, select: false },
      expiresAt: { type: Date, default: null },
      lastSentAt: { type: Date, default: null },
      sendCount: { type: Number, default: 0, min: 0 },
      windowStartedAt: { type: Date, default: null },
    },
    lastLoginAt: { type: Date, default: null },
    // The Sprint 1 marker (§6.5): every update, sweep and delete is restricted to documents that carry it.
    schemaVersion: { type: Number, required: true, default: SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.users),
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

for (const spec of USER_INDEXES) userSchema.index(...toSchemaIndexArgs(spec));

export type UserDocument = HydratedDocument<UserRecord>;

export const User: Model<UserRecord> =
  (mongoose.models.User as Model<UserRecord> | undefined) ?? model<UserRecord>("User", userSchema);

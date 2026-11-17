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
import { USER_DIRECTORY_INDEXES } from "../user-directory-indexes.js";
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
  /**
   * Sprint 4.5 P1 (contract 03 section 7): the normalised words of a STUDENT's name, for the admin prefix search. Absent on
   * teachers and admins and on students not yet backfilled. Private: `select: false`, never returned by any mapper.
   */
  searchTokens?: string[];
  /** The normalisation version `searchTokens` was written with (absent = not indexed yet). */
  searchTokensVersion?: number;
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
    searchTokens: {
      type: [String],
      select: false,
      default: undefined,
      validate: {
        validator: (value: string[] | undefined) => value === undefined || (value.length <= 8 && value.every((word) => word.length > 0 && Array.from(word).length <= 50)),
        message: "searchTokens holds at most 8 words of at most 50 characters",
      },
    },
    searchTokensVersion: { type: Number, default: undefined, min: 1 },
    // The Sprint 1 marker (§6.5): every update, sweep and delete is restricted to documents that carry it.
    schemaVersion: { type: Number, required: true, default: SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.users),
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

// The directory indexes (Sprint 4.5 P1) are built by Mongoose only under NODE_ENV=test; elsewhere by the owner-approved
// `db:ensure-indexes --scope directory`. They are NOT part of the Sprint 1/2 `auth` scope.
for (const spec of [...USER_INDEXES, ...USER_DIRECTORY_INDEXES]) userSchema.index(...toSchemaIndexArgs(spec));

export type UserDocument = HydratedDocument<UserRecord>;

export const User: Model<UserRecord> =
  (mongoose.models.User as Model<UserRecord> | undefined) ?? model<UserRecord>("User", userSchema);

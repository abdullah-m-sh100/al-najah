import mongoose, { model, Schema, type HydratedDocument, type Model } from "mongoose";

import { COLLECTIONS, EMAIL_PATTERN, LIMITS, REGISTRATION_ROLES, SCHEMA_VERSION, type RegistrationRole } from "../auth.constants.js";
import { PENDING_REGISTRATION_INDEXES, toSchemaIndexArgs } from "../auth-indexes.js";
import { baseSchemaOptions, stripSensitive } from "./model-options.js";

/** SHA-256 as lower-case hex: the raw token is never stored (contract §6.3a). */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * `pendingRegistrations` (contract v0.4 §6.3a, decision D-21): an email-ownership challenge that has not been
 * completed. It is NOT a user — it cannot log in — and it deliberately has no password, name, phone, profile or
 * user reference, so nothing an unverified requester sends is ever stored (invariant I-3).
 *
 * `role` (Sprint 3 §P): which completion form the link opens. It is the role of the LATEST request for the address
 * (a new request replaces the token and the role, exactly as a resend replaces the token); a resend keeps it.
 */
export interface PendingRegistrationRecord {
  email: string;
  role: RegistrationRole;
  tokenHash: string;
  expiresAt: Date;
  lastSentAt: Date;
  sendCount: number;
  windowStartedAt: Date;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const pendingRegistrationSchema = new Schema<PendingRegistrationRecord>(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      maxlength: LIMITS.email.max,
      validate: { validator: (value: string) => EMAIL_PATTERN.test(value), message: "email is not valid" },
    },
    role: { type: String, required: true, enum: REGISTRATION_ROLES },
    tokenHash: {
      type: String,
      required: true,
      select: false,
      validate: { validator: (value: string) => SHA256_HEX.test(value), message: "tokenHash must be SHA-256 hex" },
    },
    expiresAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, required: true, min: 1 },
    windowStartedAt: { type: Date, required: true },
    schemaVersion: { type: Number, required: true, default: SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.pendingRegistrations),
    strict: true,
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

for (const spec of PENDING_REGISTRATION_INDEXES) pendingRegistrationSchema.index(...toSchemaIndexArgs(spec));

export type PendingRegistrationDocument = HydratedDocument<PendingRegistrationRecord>;

export const PendingRegistration: Model<PendingRegistrationRecord> =
  (mongoose.models.PendingRegistration as Model<PendingRegistrationRecord> | undefined) ??
  model<PendingRegistrationRecord>("PendingRegistration", pendingRegistrationSchema);

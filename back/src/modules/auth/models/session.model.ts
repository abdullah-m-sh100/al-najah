import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { COLLECTIONS, LIMITS } from "../auth.constants.js";
import { SESSION_INDEXES, toSchemaIndexArgs } from "../auth-indexes.js";
import { baseSchemaOptions, stripSensitive } from "./model-options.js";

/** SHA-256 as lower-case hex (contract S-2): the raw cookie token is never stored. */
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * `sessions` (contract §6.3). Opaque server-side sessions; only the SHA-256 hash of the token exists here.
 * `expiresAt` is authoritative and compared with the server clock on every request; the TTL index only
 * removes dead documents later.
 */
export interface SessionRecord {
  userId: Types.ObjectId;
  tokenHash: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  revokedAt: Date | null;
  userAgent: string | null;
  ip: string | null;
  updatedAt: Date;
}

const sessionSchema = new Schema<SessionRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    tokenHash: {
      type: String,
      required: true,
      select: false,
      validate: { validator: (value: string) => SHA256_HEX.test(value), message: "tokenHash must be SHA-256 hex" },
    },
    createdAt: { type: Date, required: true, immutable: true },
    lastUsedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true, immutable: true },
    revokedAt: { type: Date, default: null },
    userAgent: { type: String, default: null, maxlength: LIMITS.userAgent.max },
    ip: { type: String, default: null, maxlength: LIMITS.ip.max },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.sessions),
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

for (const spec of SESSION_INDEXES) sessionSchema.index(...toSchemaIndexArgs(spec));

export type SessionDocument = HydratedDocument<SessionRecord>;

export const Session: Model<SessionRecord> =
  (mongoose.models.Session as Model<SessionRecord> | undefined) ?? model<SessionRecord>("Session", sessionSchema);

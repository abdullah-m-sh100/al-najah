import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { env } from "../../../config/env.js";
import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { indexingPolicy } from "../../auth/models/model-options.js";
import { ADMIN_AUDIT_INDEXES } from "../audit-indexes.js";
import {
  AUDIT_ACTIONS,
  AUDIT_ACTOR_TYPES,
  AUDIT_COLLECTION,
  AUDIT_LIMITS,
  AUDIT_SCHEMA_VERSION,
  AUDIT_TARGET_TYPES,
  type AuditAction,
  type AuditActorType,
  type AuditTargetType,
} from "../audit.constants.js";

/**
 * `adminAuditLog` (contract 03 section 6): an append-only record of sensitive administrative actions. One document per
 * transition, identified by the unique `dedupeKey`. The collection holds no password, token, cookie or session secret, no
 * e-mail, name or phone: only identifiers, statuses and the restricted `meta`. The `reason` is internal to administrators.
 *
 * Append-only in the application: there is no `updatedAt`, no TTL, and every update or delete operation of this model is
 * refused (the service offers `record`, `has` and `list` only). Indexes are never built outside the test environment: they
 * come from the reviewed `db:ensure-indexes --scope audit`.
 */

export interface AuditStatusSnapshot {
  status: string;
}

export interface AdminAuditEventRecord {
  at: Date;
  actorType: AuditActorType;
  actorId: Types.ObjectId | null;
  actorLabel: string | null;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: Types.ObjectId | null;
  before: AuditStatusSnapshot | null;
  after: AuditStatusSnapshot | null;
  reason: string | null;
  meta: Record<string, string | number | boolean>;
  dedupeKey: string;
  schemaVersion: number;
}

const snapshotSchema = new Schema<AuditStatusSnapshot>(
  { status: { type: String, required: true, maxlength: AUDIT_LIMITS.statusMax } },
  { _id: false, strict: "throw" },
);

/** Defence in depth (the service validates first): at most 10 keys, primitive values only. */
function isSafeMeta(value: unknown): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  if (entries.length > AUDIT_LIMITS.metaMaxKeys) return false;
  return entries.every(([, v]) => typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)));
}

const eventSchema = new Schema<AdminAuditEventRecord>(
  {
    at: { type: Date, required: true, immutable: true },
    actorType: { type: String, required: true, enum: AUDIT_ACTOR_TYPES, immutable: true },
    actorId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    actorLabel: { type: String, default: null, maxlength: AUDIT_LIMITS.actorLabelMax, immutable: true },
    action: { type: String, required: true, enum: AUDIT_ACTIONS, immutable: true },
    targetType: { type: String, required: true, enum: AUDIT_TARGET_TYPES, immutable: true },
    targetId: { type: Schema.Types.ObjectId, default: null, immutable: true },
    before: { type: snapshotSchema, default: null, immutable: true },
    after: { type: snapshotSchema, default: null, immutable: true },
    // Counted in characters as a person counts them (an astral character is two UTF-16 units).
    reason: {
      type: String,
      default: null,
      immutable: true,
      validate: { validator: (v: string | null) => v === null || Array.from(v).length <= AUDIT_LIMITS.reasonMax, message: "reason too long" },
    },
    meta: { type: Schema.Types.Mixed, required: true, default: () => ({}), immutable: true, validate: { validator: isSafeMeta, message: "invalid meta" } },
    dedupeKey: { type: String, required: true, maxlength: AUDIT_LIMITS.dedupeKeyMax, immutable: true },
    schemaVersion: { type: Number, required: true, default: AUDIT_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    collection: AUDIT_COLLECTION,
    // No timestamps (`at` is the one time of an event), no version key, and an empty `meta` stays `{}`.
    timestamps: false,
    versionKey: false,
    minimize: false,
    strict: "throw",
    ...indexingPolicy(env.NODE_ENV),
  },
);

for (const spec of ADMIN_AUDIT_INDEXES) eventSchema.index(...toSchemaIndexArgs(spec));

const APPEND_ONLY = "adminAuditLog is append-only: updates and deletes are not allowed";

// Every way of changing or removing an existing event through this model is refused.
eventSchema.pre(
  ["updateOne", "updateMany", "findOneAndUpdate", "findOneAndReplace", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"],
  function () {
    throw new Error(APPEND_ONLY);
  },
);
eventSchema.pre(["updateOne", "deleteOne"], { document: true, query: false }, function () {
  throw new Error(APPEND_ONLY);
});
eventSchema.pre("bulkWrite", function () {
  throw new Error(APPEND_ONLY);
});
// Validation runs before the other save hooks, so the refusal is stated first and in plain words.
eventSchema.pre("validate", function () {
  if (!this.isNew) throw new Error(APPEND_ONLY);
});
eventSchema.pre("save", function () {
  if (!this.isNew) throw new Error(APPEND_ONLY);
});

export type AdminAuditEventDocument = HydratedDocument<AdminAuditEventRecord>;

export const AdminAuditEvent: Model<AdminAuditEventRecord> =
  (mongoose.models.AdminAuditEvent as Model<AdminAuditEventRecord> | undefined) ?? model<AdminAuditEventRecord>("AdminAuditEvent", eventSchema);

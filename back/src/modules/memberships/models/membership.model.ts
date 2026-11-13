import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { MEMBERSHIP_INDEXES } from "../membership-indexes.js";
import {
  MEMBERSHIP_COLLECTION,
  MEMBERSHIP_REASON_MAX,
  MEMBERSHIP_REMOVERS,
  MEMBERSHIP_SCHEMA_VERSION,
  MEMBERSHIP_STATUSES,
  type MembershipActor,
  type MembershipRemover,
  type MembershipStatus,
} from "../membership.constants.js";

/**
 * `memberships` (Sprint 3 contract §P, plan §5): one document per (group, student) for the whole lifecycle — the unique
 * index makes a second one impossible, and re-requests reuse it. `teacherId` is the group's owner, copied from the stored
 * group (never from a request) so every teacher query can be scoped by it. Every status change is ONE conditional atomic
 * update (see the service); `history` keeps the latest transitions as audit evidence.
 */
export interface MembershipHistoryEntry {
  status: MembershipStatus;
  at: Date;
  actor: MembershipActor;
  reason?: string | null;
}

export interface MembershipRecord {
  groupId: Types.ObjectId;
  studentId: Types.ObjectId;
  teacherId: Types.ObjectId;
  status: MembershipStatus;
  removedBy: MembershipRemover | null;
  requestedAt: Date;
  statusChangedAt: Date;
  statusChangedBy: Types.ObjectId;
  rejectionReason: string | null;
  requestCount: number;
  history: MembershipHistoryEntry[];
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const historySchema = new Schema<MembershipHistoryEntry>(
  {
    status: { type: String, required: true, enum: MEMBERSHIP_STATUSES },
    at: { type: Date, required: true },
    actor: { type: String, required: true, enum: ["student", "teacher"] },
    reason: { type: String, default: null, maxlength: MEMBERSHIP_REASON_MAX },
  },
  { _id: false },
);

const membershipSchema = new Schema<MembershipRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    status: { type: String, required: true, enum: MEMBERSHIP_STATUSES },
    removedBy: { type: String, enum: [...MEMBERSHIP_REMOVERS, null], default: null },
    requestedAt: { type: Date, required: true },
    statusChangedAt: { type: Date, required: true },
    statusChangedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    rejectionReason: { type: String, default: null, maxlength: MEMBERSHIP_REASON_MAX },
    requestCount: { type: Number, required: true, default: 1, min: 1 },
    history: { type: [historySchema], default: [] },
    schemaVersion: { type: Number, required: true, default: MEMBERSHIP_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(MEMBERSHIP_COLLECTION), strict: true },
);

for (const spec of MEMBERSHIP_INDEXES) membershipSchema.index(...toSchemaIndexArgs(spec));

export type MembershipDocument = HydratedDocument<MembershipRecord>;

export const Membership: Model<MembershipRecord> =
  (mongoose.models.Membership as Model<MembershipRecord> | undefined) ?? model<MembershipRecord>("Membership", membershipSchema);

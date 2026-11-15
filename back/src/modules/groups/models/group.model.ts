import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { GROUP_COLLECTION, GROUP_LIMITS, GROUP_SCHEMA_VERSION } from "../group.constants.js";
import { isGroupCode } from "../group-code.js";
import { GROUP_INDEXES } from "../group-indexes.js";

/**
 * `groups` (Sprint 3 contract §A). One group belongs to exactly one approved teacher. No member list is embedded:
 * memberships will be their own collection (§E), so a group document never grows with its students.
 *
 * `teacherId`, `code` and `schemaVersion` are immutable. The indexing policy is the Sprint 1 one: Mongoose builds
 * indexes only under NODE_ENV=test; elsewhere they come from `db:ensure-indexes --scope groups` (owner-approved).
 */
/** One reserved place among the group's approved memberships (contract §P.8; managed by `memberships/group-seats.ts`). */
export interface GroupSeat {
  membershipId: Types.ObjectId;
  reservedAt: Date;
}

/**
 * Sprint 4 (content contract §5): the group's lesson quota and order. `lessonSlots` (≤ 300 `{ id, reservedAt }`, one per
 * non-deleted lesson) is reserved atomically before a lesson is inserted; `lessonSeq` hands out positions; `orderVersion`
 * serialises reordering. Absent on older groups (= no lesson). Never returned by any mapper.
 */
export interface GroupContentState {
  lessonSlots: Array<{ id: Types.ObjectId; reservedAt: Date }>;
  lessonSeq: number;
  orderVersion: number;
}

export interface GroupRecord {
  teacherId: Types.ObjectId;
  name: string;
  description: string | null;
  code: string;
  /** ≤ 200 seats, never returned by any mapper. Absent on groups created before the capacity rule (= no seat). */
  seats: GroupSeat[];
  content?: GroupContentState;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const groupSchema = new Schema<GroupRecord>(
  {
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    name: { type: String, required: true, minlength: GROUP_LIMITS.name.min, maxlength: GROUP_LIMITS.name.max },
    description: { type: String, default: null, maxlength: GROUP_LIMITS.description.max },
    code: {
      type: String,
      required: true,
      immutable: true,
      validate: { validator: isGroupCode, message: "code is not a valid group code" },
    },
    seats: {
      type: [new Schema<GroupSeat>({ membershipId: { type: Schema.Types.ObjectId, required: true }, reservedAt: { type: Date, required: true } }, { _id: false })],
      default: [],
    },
    content: {
      type: new Schema<GroupContentState>(
        {
          lessonSlots: {
            type: [new Schema({ id: { type: Schema.Types.ObjectId, required: true }, reservedAt: { type: Date, required: true } }, { _id: false })],
            default: [],
          },
          lessonSeq: { type: Number, default: 0, min: 0 },
          orderVersion: { type: Number, default: 0, min: 0 },
        },
        { _id: false },
      ),
      default: undefined,
    },
    schemaVersion: { type: Number, required: true, default: GROUP_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  baseSchemaOptions(GROUP_COLLECTION),
);

for (const spec of GROUP_INDEXES) groupSchema.index(...toSchemaIndexArgs(spec));

export type GroupDocument = HydratedDocument<GroupRecord>;

export const Group: Model<GroupRecord> =
  (mongoose.models.Group as Model<GroupRecord> | undefined) ?? model<GroupRecord>("Group", groupSchema);

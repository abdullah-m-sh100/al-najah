import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { COLLECTIONS, SCHEMA_VERSION } from "../auth.constants.js";
import { toSchemaIndexArgs } from "../auth-indexes.js";
import { STUDENT_PROFILE_INDEXES } from "../../memberships/membership-indexes.js";
import { baseSchemaOptions, stripSensitive } from "./model-options.js";

/**
 * `studentProfiles` (Sprint 3 contract §P.2, plan §3). Deliberately minimal: it records the age category the person
 * DECLARED at registration and how it was obtained. `self_declared` is not verified age (OD-S3-03); there is no birth
 * date, no guardian and no consent field — minor registration does not exist. Phone and name live on `users`.
 */
export interface StudentProfileRecord {
  userId: Types.ObjectId;
  ageCategory: "adult";
  ageAssurance: "self_declared";
  ageDeclaredAt: Date;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const studentProfileSchema = new Schema<StudentProfileRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    // Only the adult path exists. A minor category cannot be stored even by a programming mistake.
    ageCategory: { type: String, required: true, enum: ["adult"], immutable: true },
    ageAssurance: { type: String, required: true, enum: ["self_declared"] },
    ageDeclaredAt: { type: Date, required: true },
    schemaVersion: { type: Number, required: true, default: SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.studentProfiles),
    strict: true,
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

for (const spec of STUDENT_PROFILE_INDEXES) studentProfileSchema.index(...toSchemaIndexArgs(spec));

export type StudentProfileDocument = HydratedDocument<StudentProfileRecord>;

export const StudentProfile: Model<StudentProfileRecord> =
  (mongoose.models.StudentProfile as Model<StudentProfileRecord> | undefined) ??
  model<StudentProfileRecord>("StudentProfile", studentProfileSchema);

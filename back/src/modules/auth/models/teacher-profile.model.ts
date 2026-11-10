import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { COLLECTIONS, GRADE_LEVELS, LIMITS, SCHEMA_VERSION, type GradeLevel } from "../auth.constants.js";
import { TEACHER_PROFILE_INDEXES, toSchemaIndexArgs } from "../auth-indexes.js";
import { baseSchemaOptions, stripSensitive } from "./model-options.js";

/**
 * `teacherProfiles` (contract §6.2). The collection name is explicit: Mongoose would otherwise create
 * `teacherprofiles`. Approval state is not duplicated here; it is `users.status`.
 */
export interface TeacherProfileRecord {
  userId: Types.ObjectId;
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number;
  bio: string;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const teacherProfileSchema = new Schema<TeacherProfileRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    subjects: {
      type: [String],
      required: true,
      validate: [
        {
          validator: (value: string[]) =>
            value.length >= LIMITS.subjects.minItems && value.length <= LIMITS.subjects.maxItems,
          message: `subjects must have ${LIMITS.subjects.minItems}-${LIMITS.subjects.maxItems} items`,
        },
        {
          validator: (value: string[]) =>
            value.every((item) => item.length >= LIMITS.subjects.itemMin && item.length <= LIMITS.subjects.itemMax),
          message: `each subject must be ${LIMITS.subjects.itemMin}-${LIMITS.subjects.itemMax} characters`,
        },
        {
          validator: (value: string[]) => new Set(value.map((item) => item.toLowerCase())).size === value.length,
          message: "subjects must be unique",
        },
      ],
    },
    gradeLevels: {
      type: [{ type: String, enum: GRADE_LEVELS }],
      required: true,
      validate: [
        {
          validator: (value: string[]) =>
            value.length >= LIMITS.gradeLevels.minItems && value.length <= LIMITS.gradeLevels.maxItems,
          message: `gradeLevels must have ${LIMITS.gradeLevels.minItems}-${LIMITS.gradeLevels.maxItems} items`,
        },
        {
          validator: (value: string[]) => new Set(value).size === value.length,
          message: "gradeLevels must be unique",
        },
      ],
    },
    yearsOfExperience: {
      type: Number,
      required: true,
      min: LIMITS.yearsOfExperience.min,
      max: LIMITS.yearsOfExperience.max,
      validate: { validator: Number.isInteger, message: "yearsOfExperience must be an integer" },
    },
    bio: { type: String, required: true, minlength: LIMITS.bio.min, maxlength: LIMITS.bio.max },
    schemaVersion: { type: Number, required: true, default: SCHEMA_VERSION, immutable: true, min: 1 },
  },
  {
    ...baseSchemaOptions(COLLECTIONS.teacherProfiles),
    toJSON: { transform: stripSensitive },
    toObject: { transform: stripSensitive },
  },
);

for (const spec of TEACHER_PROFILE_INDEXES) teacherProfileSchema.index(...toSchemaIndexArgs(spec));

export type TeacherProfileDocument = HydratedDocument<TeacherProfileRecord>;

export const TeacherProfile: Model<TeacherProfileRecord> =
  (mongoose.models.TeacherProfile as Model<TeacherProfileRecord> | undefined) ??
  model<TeacherProfileRecord>("TeacherProfile", teacherProfileSchema);

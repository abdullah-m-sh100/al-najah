import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { QUIZ_INDEXES } from "../quiz-indexes.js";
import { QUESTION_TYPES, QUIZ_COLLECTION, QUIZ_LIMITS, QUIZ_SCHEMA_VERSION, QUIZ_STATUSES, RESULT_RELEASES, type QuestionType, type QuizStatus, type ResultRelease } from "../quiz.constants.js";

/**
 * `quizzes` (Sprint 5 contract §5, §6). A quiz belongs to ONE group; `groupId` and `teacherId` (copied from the stored
 * group, never from a request) are immutable. The question set (≤ 50) is embedded and replaced as a whole by an edit
 * that holds the expected `revision` and `lockedAt: null` (Q-9). There is deliberately NO `workspaceId` (Q-12, §3).
 */
export interface QuizOption {
  id: Types.ObjectId;
  text: string;
}

export interface QuizQuestion {
  id: Types.ObjectId;
  type: QuestionType;
  text: string;
  options: QuizOption[];
  correctOptionId: Types.ObjectId;
  points: number;
}

export interface QuizRecord {
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  title: string;
  description: string | null;
  status: QuizStatus;
  questions: QuizQuestion[];
  totalPoints: number;
  opensAt: Date | null;
  closesAt: Date | null;
  durationMinutes: number | null;
  resultRelease: ResultRelease;
  revision: number;
  publishedAt: Date | null;
  lockedAt: Date | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const optionSchema = new Schema<QuizOption>(
  { id: { type: Schema.Types.ObjectId, required: true }, text: { type: String, required: true, minlength: QUIZ_LIMITS.optionText.min, maxlength: QUIZ_LIMITS.optionText.max } },
  { _id: false },
);

const questionSchema = new Schema<QuizQuestion>(
  {
    id: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true, enum: QUESTION_TYPES },
    text: { type: String, required: true, minlength: QUIZ_LIMITS.questionText.min, maxlength: QUIZ_LIMITS.questionText.max },
    options: { type: [optionSchema], required: true },
    correctOptionId: { type: Schema.Types.ObjectId, required: true },
    points: { type: Number, required: true, min: QUIZ_LIMITS.points.min, max: QUIZ_LIMITS.points.max, validate: { validator: Number.isInteger, message: "points must be an integer" } },
  },
  { _id: false },
);

const quizSchema = new Schema<QuizRecord>(
  {
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    title: { type: String, required: true, minlength: QUIZ_LIMITS.title.min, maxlength: QUIZ_LIMITS.title.max },
    description: { type: String, default: null, maxlength: QUIZ_LIMITS.description.max },
    status: { type: String, required: true, enum: QUIZ_STATUSES },
    questions: { type: [questionSchema], default: [], validate: { validator: (v: unknown[]) => v.length <= QUIZ_LIMITS.questionsPerQuiz, message: "too many questions" } },
    totalPoints: { type: Number, required: true, default: 0, min: 0 },
    opensAt: { type: Date, default: null },
    closesAt: { type: Date, default: null },
    durationMinutes: { type: Number, default: null, min: QUIZ_LIMITS.durationMinutes.min, max: QUIZ_LIMITS.durationMinutes.max },
    resultRelease: { type: String, required: true, enum: RESULT_RELEASES, default: "immediate" },
    revision: { type: Number, required: true, default: 1, min: 1 },
    publishedAt: { type: Date, default: null },
    lockedAt: { type: Date, default: null },
    schemaVersion: { type: Number, required: true, default: QUIZ_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(QUIZ_COLLECTION), strict: true },
);

for (const spec of QUIZ_INDEXES) quizSchema.index(...toSchemaIndexArgs(spec));

export type QuizDocument = HydratedDocument<QuizRecord>;
export type QuizLean = QuizRecord & { _id: Types.ObjectId };

export const Quiz: Model<QuizRecord> = (mongoose.models.Quiz as Model<QuizRecord> | undefined) ?? model<QuizRecord>("Quiz", quizSchema);

import mongoose, { model, Schema, type HydratedDocument, type Model, type Types } from "mongoose";

import { toSchemaIndexArgs } from "../../auth/auth-indexes.js";
import { baseSchemaOptions } from "../../auth/models/model-options.js";
import { QUIZ_ATTEMPT_INDEXES } from "../quiz-indexes.js";
import { ATTEMPT_STATUSES, FINALIZED_BY, QUIZ_ATTEMPT_COLLECTION, QUIZ_LIMITS, QUIZ_SCHEMA_VERSION, type AttemptStatus, type FinalizedBy } from "../quiz.constants.js";

/**
 * `quizAttempts` (Sprint 5 contract §7). ONE per (quiz, student): the unique index `quizId_1_studentId_1` is the authority.
 * Every change is a conditional update on `status: "in_progress"` (+ the expected `revision`); a finalised attempt is
 * never updated again. The score fields are written only by the server, in the same update that finalises the attempt.
 */
export interface AttemptAnswer {
  questionId: Types.ObjectId;
  optionId: Types.ObjectId;
}

export interface QuizAttemptRecord {
  quizId: Types.ObjectId;
  groupId: Types.ObjectId;
  teacherId: Types.ObjectId;
  studentId: Types.ObjectId;
  status: AttemptStatus;
  startedAt: Date;
  deadlineAt: Date | null;
  answers: AttemptAnswer[];
  revision: number;
  submittedAt: Date | null;
  finalizedBy: FinalizedBy | null;
  earnedPoints: number | null;
  maxPoints: number | null;
  percent: number | null;
  schemaVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const answerSchema = new Schema<AttemptAnswer>(
  { questionId: { type: Schema.Types.ObjectId, required: true }, optionId: { type: Schema.Types.ObjectId, required: true } },
  { _id: false },
);

const attemptSchema = new Schema<QuizAttemptRecord>(
  {
    quizId: { type: Schema.Types.ObjectId, ref: "Quiz", required: true, immutable: true },
    groupId: { type: Schema.Types.ObjectId, ref: "Group", required: true, immutable: true },
    teacherId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    studentId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    status: { type: String, required: true, enum: ATTEMPT_STATUSES, default: "in_progress" },
    startedAt: { type: Date, required: true, immutable: true },
    deadlineAt: { type: Date, default: null, immutable: true },
    answers: { type: [answerSchema], default: [], validate: { validator: (v: unknown[]) => v.length <= QUIZ_LIMITS.questionsPerQuiz, message: "too many answers" } },
    revision: { type: Number, required: true, default: 1, min: 1 },
    submittedAt: { type: Date, default: null },
    finalizedBy: { type: String, enum: [...FINALIZED_BY, null], default: null },
    earnedPoints: { type: Number, default: null, min: 0 },
    maxPoints: { type: Number, default: null, min: 0 },
    percent: { type: Number, default: null, min: 0, max: 100 },
    schemaVersion: { type: Number, required: true, default: QUIZ_SCHEMA_VERSION, immutable: true, min: 1 },
  },
  { ...baseSchemaOptions(QUIZ_ATTEMPT_COLLECTION), strict: true },
);

for (const spec of QUIZ_ATTEMPT_INDEXES) attemptSchema.index(...toSchemaIndexArgs(spec));

export type QuizAttemptDocument = HydratedDocument<QuizAttemptRecord>;
export type QuizAttemptLean = QuizAttemptRecord & { _id: Types.ObjectId };

export const QuizAttempt: Model<QuizAttemptRecord> =
  (mongoose.models.QuizAttempt as Model<QuizAttemptRecord> | undefined) ?? model<QuizAttemptRecord>("QuizAttempt", attemptSchema);

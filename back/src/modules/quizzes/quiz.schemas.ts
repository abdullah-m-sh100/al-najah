import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { idParamsSchema, listQuerySchema } from "../content/content.schemas.js";
import { QUIZ_LIMITS, RESULT_RELEASES } from "./quiz.constants.js";

/**
 * Request validation of the quiz API (Sprint 5 contract §6, §10). Every object is strict: `groupId`, `teacherId`,
 * `status`, `score`, `earnedPoints`, `startedAt`, `deadlineAt`, `correctOptionId`, `id` … are `unrecognized_key`. Text is
 * PLAIN TEXT (never HTML; clients render text only); control characters are refused. The server assigns every id.
 */

export { idParamsSchema, listQuerySchema };

type Ctx = z.core.$RefinementCtx;
const fail = (ctx: Ctx, code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code } });
};
const failAt = (ctx: Ctx, path: (string | number)[], code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code }, path });
};
const length = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI_OVERRIDE = /[‪-‮⁦-⁩]/u;

const singleLine = (min: number, max: number) =>
  z.string().transform((raw, ctx) => {
    const value = raw.trim().replace(/\s+/g, " ");
    const size = length(value);
    if (size < min) fail(ctx, size === 0 ? "required" : "too_short");
    else if (size > max) fail(ctx, "too_long");
    else if (CONTROL.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
    return value;
  });

/** Multi-line plain text: CR/LF → LF, trimmed, control characters other than LF refused. */
const multiLine = (min: number, max: number) =>
  z.string().transform((raw, ctx) => {
    const value = raw.replace(/\r\n?/g, "\n").trim();
    const size = length(value);
    if (size < min) fail(ctx, size === 0 ? "required" : "too_short");
    else if (size > max) fail(ctx, "too_long");
    else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
    return value;
  });

const description = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === null) return null;
    const value = raw.replace(/\r\n?/g, "\n").trim();
    if (value === "") return null;
    if (length(value) > QUIZ_LIMITS.description.max) fail(ctx, "too_long");
    else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
    return value;
  });

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** `null`/absent → `null`; otherwise a real ISO-8601 UTC instant (`…Z`). */
const utcInstant = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx): Date | null => {
    if (raw === undefined || raw === null) return null;
    const date = new Date(raw);
    if (!INSTANT.test(raw) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 19) !== raw.slice(0, 19)) {
      fail(ctx, "invalid_format");
      return null;
    }
    return date;
  });

const integer = (min: number, max: number) =>
  z.number().transform((value, ctx) => {
    if (!Number.isSafeInteger(value)) fail(ctx, "invalid_type");
    else if (value < min || value > max) fail(ctx, "out_of_range");
    return value;
  });

const points = integer(QUIZ_LIMITS.points.min, QUIZ_LIMITS.points.max)
  .optional()
  .transform((value) => value ?? QUIZ_LIMITS.points.default);

const duration = z
  .number()
  .nullable()
  .optional()
  .transform((value, ctx): number | null => {
    if (value === undefined || value === null) return null;
    if (!Number.isSafeInteger(value)) fail(ctx, "invalid_type");
    else if (value < QUIZ_LIMITS.durationMinutes.min || value > QUIZ_LIMITS.durationMinutes.max) fail(ctx, "out_of_range");
    return value;
  });

const questionText = multiLine(QUIZ_LIMITS.questionText.min, QUIZ_LIMITS.questionText.max);
const optionText = singleLine(QUIZ_LIMITS.optionText.min, QUIZ_LIMITS.optionText.max);

const mcqQuestion = z
  .strictObject({
    type: z.literal("mcq"),
    text: questionText,
    options: z.array(z.strictObject({ text: optionText })).min(QUIZ_LIMITS.mcqOptions.min).max(QUIZ_LIMITS.mcqOptions.max),
    correctIndex: z.number(),
    points,
  })
  .superRefine((q, ctx) => {
    if (!Number.isSafeInteger(q.correctIndex)) failAt(ctx, ["correctIndex"], "invalid_type");
    else if (q.correctIndex < 0 || q.correctIndex >= q.options.length) failAt(ctx, ["correctIndex"], "out_of_range");
  });

const trueFalseQuestion = z.strictObject({ type: z.literal("true_false"), text: questionText, correct: z.boolean(), points });

const question = z.discriminatedUnion("type", [mcqQuestion, trueFalseQuestion]);
export type QuestionInput = z.output<typeof question>;

const quizFields = {
  title: singleLine(QUIZ_LIMITS.title.min, QUIZ_LIMITS.title.max),
  description,
  opensAt: utcInstant,
  closesAt: utcInstant,
  durationMinutes: duration,
  resultRelease: z.enum(RESULT_RELEASES).optional().default("immediate"),
  questions: z.array(question).max(QUIZ_LIMITS.questionsPerQuiz).optional().default([]),
};

type Settings = { opensAt: Date | null; closesAt: Date | null; resultRelease: string };
const settingsRules = (value: Settings, ctx: Ctx): void => {
  if (value.opensAt && value.closesAt && value.opensAt.getTime() >= value.closesAt.getTime()) failAt(ctx, ["closesAt"], "out_of_range");
  if (value.resultRelease === "after_close" && value.closesAt === null) failAt(ctx, ["resultRelease"], "invalid_format");
};

export const createQuizSchema = z.strictObject(quizFields).superRefine(settingsRules);
export type CreateQuizInput = z.output<typeof createQuizSchema>;

const revision = z.number().transform((value, ctx) => {
  if (!Number.isSafeInteger(value) || value < 1) fail(ctx, "invalid_type");
  return value;
});

/** Edit replaces the WHOLE content (like lessons: both always sent, no partial-merge surprises). */
export const updateQuizSchema = z.strictObject({ revision, ...quizFields }).superRefine(settingsRules);
export type UpdateQuizInput = z.output<typeof updateQuizSchema>;

export const publishQuizSchema = z.strictObject({ revision });

const hexId = z.string().transform((raw, ctx) => {
  if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
  return raw.toLowerCase();
});

const answerSet = z
  .array(z.strictObject({ questionId: hexId, optionId: hexId }))
  .max(QUIZ_LIMITS.questionsPerQuiz)
  .superRefine((answers, ctx) => {
    const seen = new Set<string>();
    answers.forEach((a, index) => {
      if (seen.has(a.questionId)) failAt(ctx, [index, "questionId"], "invalid_format");
      seen.add(a.questionId);
    });
  });

/** Autosave and submit both carry the whole answer set and the revision the client last saw (contract §8). */
export const saveAnswersSchema = z.strictObject({ revision, answers: answerSet });
export type SaveAnswersInput = z.output<typeof saveAnswersSchema>;

export const studentListQuerySchema = listQuerySchema.extend({
  groupId: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

export const attemptParamsSchema = z.strictObject({
  id: idParamsSchema.shape.id,
  attemptId: idParamsSchema.shape.id,
});

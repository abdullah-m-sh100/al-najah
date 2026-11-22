import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { idParamsSchema, listQuerySchema } from "../content/content.schemas.js";
import { ASSIGNMENT_LIMITS, SUBMISSION_MODES } from "./assignment.constants.js";

/**
 * Request validation of the assignments API (Sprint 6 contract §6–§8, §10). Every object is strict: `groupId`,
 * `teacherId`, `studentId`, `status`, `score` (outside grading), `submittedAt`, `storageKey`, … are `unrecognized_key`.
 * Text is PLAIN TEXT (never HTML; clients render text only); control characters are refused.
 */

export { idParamsSchema, listQuerySchema };

type Ctx = z.core.$RefinementCtx;
const fail = (ctx: Ctx, code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code } });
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

/** Optional multi-line plain text: absent/null/blank → `null`; CR/LF → LF; no control character but LF. */
const optionalText = (max: number) =>
  z
    .string()
    .nullable()
    .optional()
    .transform((raw, ctx): string | null => {
      if (raw === undefined || raw === null) return null;
      const value = raw.replace(/\r\n?/g, "\n").trim();
      if (value === "") return null;
      if (length(value) > max) fail(ctx, "too_long");
      else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
      return value;
    });

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const dueAt = z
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

const revision = z.number().transform((value, ctx) => {
  if (!Number.isSafeInteger(value) || value < 1) fail(ctx, "invalid_type");
  return value;
});
/** `0` = "no submission yet" (create); otherwise the revision the client read. */
const revisionOrZero = z.number().transform((value, ctx) => {
  if (!Number.isSafeInteger(value) || value < 0) fail(ctx, "invalid_type");
  return value;
});

const maxScore = integer(ASSIGNMENT_LIMITS.maxScore.min, ASSIGNMENT_LIMITS.maxScore.max)
  .optional()
  .transform((value) => value ?? ASSIGNMENT_LIMITS.maxScore.default);

const assignmentFields = {
  title: singleLine(ASSIGNMENT_LIMITS.title.min, ASSIGNMENT_LIMITS.title.max),
  instructions: optionalText(ASSIGNMENT_LIMITS.instructions.max),
  submissionMode: z.enum(SUBMISSION_MODES),
  maxScore,
  dueAt,
};

export const createAssignmentSchema = z.strictObject(assignmentFields);
export type CreateAssignmentInput = z.output<typeof createAssignmentSchema>;

/** Edit sends the whole editable set (like lessons and quizzes: no partial-merge surprises). */
export const updateAssignmentSchema = z.strictObject({ revision, ...assignmentFields });
export type UpdateAssignmentInput = z.output<typeof updateAssignmentSchema>;

export const publishAssignmentSchema = z.strictObject({ revision });

/** `POST /student/assignments/:id/submission` — the text component. A blank text is `null`. */
export const submitTextSchema = z.strictObject({ revision: revisionOrZero, text: optionalText(ASSIGNMENT_LIMITS.submissionText.max) });
export type SubmitTextInput = z.output<typeof submitTextSchema>;

/** `POST …/grade` — the submission revision and the grade revision the teacher read. */
export const gradeSchema = z.strictObject({
  revision,
  gradeRevision: revisionOrZero,
  score: z.number().transform((value, ctx) => {
    if (!Number.isSafeInteger(value)) fail(ctx, "invalid_type");
    else if (value < 0 || value > ASSIGNMENT_LIMITS.maxScore.max) fail(ctx, "out_of_range");
    return value;
  }),
  feedback: optionalText(ASSIGNMENT_LIMITS.feedback.max),
});
export type GradeInput = z.output<typeof gradeSchema>;

export const studentListQuerySchema = listQuerySchema.extend({
  groupId: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

export const submissionParamsSchema = z.strictObject({ id: idParamsSchema.shape.id, submissionId: idParamsSchema.shape.id });

/** `?revision=<n>&filename=<name>` of the PDF upload (the body is the raw file). */
export const uploadQuerySchema = z.strictObject({
  revision: z.string().transform((raw, ctx) => {
    if (!/^(0|[1-9][0-9]{0,8})$/.test(raw)) {
      fail(ctx, "invalid_format");
      return 0;
    }
    return Number(raw);
  }),
  filename: z.string().max(400).optional(),
});

/** `GET …/file?download=1` — inline by default. */
export const fileQuerySchema = z.strictObject({ download: z.enum(["1"]).optional() });

import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { emptySchema, idParamsSchema, listQuerySchema } from "../content/content.schemas.js";
import { QA_LIMITS } from "./qa.constants.js";

/**
 * Request validation of the Q&A API (Sprint 6 contract §9, §10). Every object is strict: `studentId`, `teacherId`,
 * `authorId`, `authorRole`, `createdBy`, `deletedBy`, … are `unrecognized_key`. Titles and bodies are PLAIN TEXT (never
 * HTML; clients render text only); control characters and bidi overrides are refused. No attachments exist.
 */

export { emptySchema, idParamsSchema, listQuerySchema };

type Ctx = z.core.$RefinementCtx;
const fail = (ctx: Ctx, code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code } });
};
const length = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI_OVERRIDE = /[‪-‮⁦-⁩]/u;

const title = z.string().transform((raw, ctx) => {
  const value = raw.trim().replace(/\s+/g, " ");
  const size = length(value);
  if (size < QA_LIMITS.title.min) fail(ctx, size === 0 ? "required" : "too_short");
  else if (size > QA_LIMITS.title.max) fail(ctx, "too_long");
  else if (CONTROL.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
  return value;
});

/** Required multi-line plain text: CR/LF → LF, trimmed, control characters other than LF refused. */
const body = z.string().transform((raw, ctx) => {
  const value = raw.replace(/\r\n?/g, "\n").trim();
  const size = length(value);
  if (size < QA_LIMITS.body.min) fail(ctx, "required");
  else if (size > QA_LIMITS.body.max) fail(ctx, "too_long");
  else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
  return value;
});

const hexId = z.string().transform((raw, ctx) => {
  if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
  return raw.toLowerCase();
});

const revision = z.number().transform((value, ctx) => {
  if (!Number.isSafeInteger(value) || value < 1) fail(ctx, "invalid_type");
  return value;
});

/** A student's new question: the group comes from the body, everything else from stored records. */
export const studentCreateThreadSchema = z.strictObject({ groupId: hexId, title, body });
export type StudentCreateThreadInput = z.output<typeof studentCreateThreadSchema>;

/** The teacher's thread for ONE approved student, named by the MEMBERSHIP id (teacher DTOs never carry user ids). */
export const teacherCreateThreadSchema = z.strictObject({ membershipId: hexId, title, body });
export type TeacherCreateThreadInput = z.output<typeof teacherCreateThreadSchema>;

export const postBodySchema = z.strictObject({ body });
export type PostBodyInput = z.output<typeof postBodySchema>;

export const editPostSchema = z.strictObject({ revision, body });
export type EditPostInput = z.output<typeof editPostSchema>;

export const studentThreadListQuerySchema = listQuerySchema.extend({ groupId: hexId });

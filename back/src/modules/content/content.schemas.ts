import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { CONTENT_LIMITS, CONTENT_LIST_LIMITS } from "./content.constants.js";

/**
 * Request validation of the content API (Sprint 4 contract §9). Every object is strict: `groupId`, `teacherId`,
 * `status`, `position`, `storageKey`, `embedHtml`, `iframe` … are `unrecognized_key`. Titles and descriptions are PLAIN
 * TEXT (never HTML; clients render text only); control characters are refused.
 */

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

/** Optional; absent / null / blank → `null`. CR/LF → LF, trimmed, ≤ 3000, no control character but LF. */
const description = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === null) return null;
    const value = raw.replace(/\r\n?/g, "\n").trim();
    if (value === "") return null;
    if (length(value) > CONTENT_LIMITS.lessonDescription.max) fail(ctx, "too_long");
    else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
    return value;
  });

const lessonTitle = singleLine(CONTENT_LIMITS.lessonTitle.min, CONTENT_LIMITS.lessonTitle.max);
export const attachmentTitle = singleLine(CONTENT_LIMITS.attachmentTitle.min, CONTENT_LIMITS.attachmentTitle.max);

const revision = z.number().transform((value, ctx) => {
  if (!Number.isSafeInteger(value) || value < 1) fail(ctx, "invalid_type");
  return value;
});

export const createLessonSchema = z.strictObject({ title: lessonTitle, description });
export type CreateLessonInput = z.infer<typeof createLessonSchema>;

/** Edit: the revision read, and the full title/description (both always sent; no partial merge surprises). */
export const updateLessonSchema = z.strictObject({ revision, title: lessonTitle, description });
export type UpdateLessonInput = z.infer<typeof updateLessonSchema>;

/** Publish / unpublish / delete: the revision read (a stale screen cannot publish or delete what it did not see). */
export const revisionSchema = z.strictObject({ revision });

export const moveLessonSchema = z.strictObject({
  direction: z.enum(["up", "down"]),
  orderVersion: z.number().transform((value, ctx) => {
    if (!Number.isSafeInteger(value) || value < 0) fail(ctx, "invalid_type");
    return value;
  }),
});
export type MoveLessonInput = z.infer<typeof moveLessonSchema>;

export const addVideoSchema = z.strictObject({
  title: attachmentTitle,
  url: z.string().transform((raw, ctx) => {
    if (raw.trim() === "") fail(ctx, "required");
    else if (raw.length > CONTENT_LIMITS.videoUrl.max) fail(ctx, "too_long");
    return raw;
  }),
});
export type AddVideoInput = z.infer<typeof addVideoSchema>;

export const emptySchema = z.strictObject({});

const positiveInt = (max: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined) return fallback;
      if (!/^[1-9][0-9]{0,6}$/.test(raw)) {
        fail(ctx, "invalid_format");
        return fallback;
      }
      const value = Number(raw);
      if (value > max) fail(ctx, "out_of_range");
      return value;
    });

export const listQuerySchema = z.strictObject({
  page: positiveInt(CONTENT_LIST_LIMITS.maxPage, 1),
  pageSize: positiveInt(CONTENT_LIST_LIMITS.maxPageSize, CONTENT_LIST_LIMITS.defaultPageSize),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

/** `GET …/file?download=1` — inline by default. */
export const fileQuerySchema = z.strictObject({ download: z.enum(["1"]).optional() });

/** `PUT /content-uploads/lessons/:id/pdf?title=&filename=` (the body is the raw PDF). */
export const uploadQuerySchema = z.strictObject({
  title: attachmentTitle,
  filename: z.string().max(400).optional(),
});

export const idParamsSchema = z.strictObject({
  id: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

/**
 * A client file name, for DISPLAY and the download name only (never a path): the last path segment, control/bidi
 * characters and path separators removed, whitespace collapsed, bounded, `.pdf` ensured.
 */
export function sanitizeOriginalName(raw: string | undefined, fallbackTitle: string): string {
  const base = (raw ?? "").split(/[\\/]/).pop() ?? "";
  let name = base
    .replace(/\p{Cc}|\p{Cf}/gu, "")
    .replace(/[<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  if (name === "") name = fallbackTitle.replace(/[\\/<>:"|?*]/g, "").trim() || "document";
  if (!/\.pdf$/i.test(name)) name = `${name}.pdf`;
  const chars = Array.from(name);
  if (chars.length > CONTENT_LIMITS.originalName.max) name = `${chars.slice(0, CONTENT_LIMITS.originalName.max - 4).join("")}.pdf`;
  return name;
}

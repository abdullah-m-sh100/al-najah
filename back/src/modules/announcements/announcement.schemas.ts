import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { ANNOUNCEMENT_LIMITS } from "./announcement.constants.js";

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

const multiLineText = (min: number, max: number) =>
  z.string().transform((raw, ctx) => {
    const value = raw.replace(/\r\n?/g, "\n").trim();
    const size = length(value);
    if (size < min) fail(ctx, size === 0 ? "required" : "too_short");
    else if (size > max) fail(ctx, "too_long");
    else if (CONTROL_EXCEPT_LF.test(value) || BIDI_OVERRIDE.test(value)) fail(ctx, "invalid_format");
    return value;
  });

export const createAnnouncementSchema = z
  .object({
    title: singleLine(ANNOUNCEMENT_LIMITS.titleMin, ANNOUNCEMENT_LIMITS.titleMax),
    body: multiLineText(ANNOUNCEMENT_LIMITS.bodyMin, ANNOUNCEMENT_LIMITS.bodyMax),
  })
  .strict();

export const updateAnnouncementSchema = z
  .object({
    revision: z.number().int().min(1),
    title: singleLine(ANNOUNCEMENT_LIMITS.titleMin, ANNOUNCEMENT_LIMITS.titleMax),
    body: multiLineText(ANNOUNCEMENT_LIMITS.bodyMin, ANNOUNCEMENT_LIMITS.bodyMax),
  })
  .strict();

export const publishAnnouncementSchema = z
  .object({
    revision: z.number().int().min(1),
  })
  .strict();

export const deleteAnnouncementSchema = z
  .object({
    revision: z.number().int().min(1),
  })
  .strict();

export const announcementListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(ANNOUNCEMENT_LIMITS.pageMax).default(1),
    limit: z.coerce.number().int().min(1).max(ANNOUNCEMENT_LIMITS.pageSizeMax).default(ANNOUNCEMENT_LIMITS.pageSizeDefault),
  })
  .strict();

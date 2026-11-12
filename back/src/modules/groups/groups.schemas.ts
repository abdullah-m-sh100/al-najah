import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { GROUP_LIMITS, GROUP_LIST_LIMITS } from "./group.constants.js";

/**
 * Request validation of the teacher groups API (Sprint 3 contract §A, §I). Every object is strict: `teacherId`,
 * `code`, `status`, `students`, `_id` … are `unrecognized_key`, never ignored. Names and descriptions are PLAIN TEXT:
 * nothing is HTML-stripped or "sanitised into safe HTML"; control characters are refused; clients render text only.
 */

type Ctx = z.core.$RefinementCtx;
const fail = (ctx: Ctx, code: FieldIssueCode): void => {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code } });
};
const length = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;

/** Trimmed, inner whitespace collapsed to one space, 3–80 characters, no control character. */
const name = z.string().transform((raw, ctx) => {
  const value = raw.trim().replace(/\s+/g, " ");
  const size = length(value);
  if (size < GROUP_LIMITS.name.min) fail(ctx, "too_short");
  else if (size > GROUP_LIMITS.name.max) fail(ctx, "too_long");
  else if (CONTROL.test(value)) fail(ctx, "invalid_format");
  return value;
});

/** Optional; absent, `null` or blank → `null`. CR/LF → LF, trimmed, ≤ 500 characters, no control character but LF. */
const description = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === null) return null;
    const value = raw.replace(/\r\n?/g, "\n").trim();
    if (value === "") return null;
    if (length(value) > GROUP_LIMITS.description.max) fail(ctx, "too_long");
    else if (CONTROL_EXCEPT_LF.test(value)) fail(ctx, "invalid_format");
    return value;
  });

/** `POST /teacher/groups`. */
export const createGroupSchema = z.strictObject({ name, description });
export type CreateGroupInput = z.infer<typeof createGroupSchema>;

/** A positive integer written plainly in a query string; anything else is refused (no unbounded list). */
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

/** `GET /teacher/groups?page=&pageSize=`. */
export const listGroupsQuerySchema = z.strictObject({
  page: positiveInt(GROUP_LIST_LIMITS.maxPage, 1),
  pageSize: positiveInt(GROUP_LIST_LIMITS.maxPageSize, GROUP_LIST_LIMITS.defaultPageSize),
});
export type ListGroupsQuery = z.infer<typeof listGroupsQuerySchema>;

/** `:id` — 24 hexadecimal characters, normalised to lower case. */
export const groupIdParamsSchema = z.strictObject({
  id: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

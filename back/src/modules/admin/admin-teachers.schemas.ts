import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { LIMITS } from "../auth/auth.constants.js";

/**
 * Request validation of the admin teacher-management API (Sprint 2 teacher-approval contract §5).
 *
 * Every object is strict, as in Sprint 1: an unknown key — `status`, `role`, `statusChangedBy`, … — is
 * `unrecognized_key`, never ignored. The client can therefore not choose the new status, the actor or anything else:
 * the route decides the status and the session decides the actor.
 */

type Ctx = z.core.$RefinementCtx;

export function fail(ctx: Ctx, code: FieldIssueCode, path: Array<string | number> = []): void {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code }, path });
}

/** Characters as a person counts them. */
const length = (value: string): number => Array.from(value).length;

/** The statuses an admin can filter the teacher list by (contract §5.1). */
export const TEACHER_LIST_STATUSES = ["pending_approval", "approved", "rejected", "suspended"] as const;
export type TeacherListStatus = (typeof TEACHER_LIST_STATUSES)[number];

export const TEACHER_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 50, maxPage: 1000 } as const;

/** A positive integer sent as a query string ("1", "20"). Anything else — "01", "1.5", "-1", " 2" — is refused. */
export const positiveInt = (max: number, fallback: number) =>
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

/**
 * `GET /admin/teachers` query. A repeated parameter (`?status=a&status=b`) arrives as an array and is `invalid_type`;
 * an unknown parameter is `unrecognized_key`.
 */
export const listTeachersQuerySchema = z.strictObject({
  status: z.enum(TEACHER_LIST_STATUSES).optional(),
  page: positiveInt(TEACHER_LIST_LIMITS.maxPage, 1),
  pageSize: positiveInt(TEACHER_LIST_LIMITS.maxPageSize, TEACHER_LIST_LIMITS.defaultPageSize),
});
export type ListTeachersQuery = z.infer<typeof listTeachersQuerySchema>;

/** `:id` — a 24-character hexadecimal id (contract §3.1). Normalised to lower case. */
export const teacherIdParamsSchema = z.strictObject({
  id: z.string().transform((raw, ctx) => {
    if (!/^[0-9a-fA-F]{24}$/.test(raw)) fail(ctx, "invalid_format");
    return raw.toLowerCase();
  }),
});

/** `POST /admin/teachers/:id/approve` takes no field at all (`{}`). */
export const approveTeacherSchema = z.strictObject({});

/** Control characters other than a line feed (carriage returns are normalised to one first), as for `bio`. */
const REASON_FORBIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;

/**
 * The optional rejection reason (contract §5.4, OD-08 default): plain text written FOR THE TEACHER, who sees it at
 * login. Trimmed; 1–500 characters; no control characters except a line feed; it must contain Arabic letters,
 * because the platform speaks Arabic only. Absent or `null` = no reason.
 */
export const optionalArabicReason = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === null) return null;
    const value = raw.replace(/\r\n?/g, "\n").trim();
    const size = length(value);
    if (size < 1) fail(ctx, "too_short");
    else if (size > LIMITS.statusReason.max) fail(ctx, "too_long");
    else if (REASON_FORBIDDEN.test(value) || !ARABIC_LETTER.test(value)) fail(ctx, "invalid_format");
    return value;
  });

/** `POST /admin/teachers/:id/reject`. */
export const rejectTeacherSchema = z.strictObject({ reason: optionalArabicReason });

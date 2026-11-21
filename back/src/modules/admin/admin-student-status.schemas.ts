import { z } from "zod";

import { LIMITS } from "../auth/auth.constants.js";
import { fail, optionalArabicReason } from "./admin-teachers.schemas.js";

/**
 * Request validation of the Admin Student status actions (Sprint 4.5 P2, contract sections 13.1 and 13.2).
 *
 * Both bodies are strict: an unknown key (`status`, `role`, `statusChangedBy`, `sessionsRevoked`, ...) is `unrecognized_key`,
 * so the client can choose neither the new status nor the actor nor anything the server decides. The reason follows the
 * rule the project already uses for a written decision (`optionalArabicReason`, Sprint 2): trimmed, 1-500 characters, no
 * control character except a line feed, and it must contain Arabic letters.
 */

const FORBIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;

/** Characters as a person counts them. */
const length = (value: string): number => Array.from(value).length;

/** The suspension reason: the same rule as `optionalArabicReason`, but it must be present (a missing or `null` value is refused). */
const requiredArabicReason = z.string().transform((raw, ctx) => {
  const value = raw.replace(/\r\n?/g, "\n").trim();
  const size = length(value);
  if (size < 1) fail(ctx, "too_short");
  else if (size > LIMITS.statusReason.max) fail(ctx, "too_long");
  else if (FORBIDDEN.test(value) || !ARABIC_LETTER.test(value)) fail(ctx, "invalid_format");
  return value;
});

/** `POST /admin/students/:id/suspend`: `{ reason }`, mandatory. */
export const suspendStudentSchema = z.strictObject({ reason: requiredArabicReason });
export type SuspendStudentBody = z.infer<typeof suspendStudentSchema>;

/** `POST /admin/students/:id/reactivate`: `{}` or `{ reason }`; the note is optional (decision D-P2-6). */
export const reactivateStudentSchema = z.strictObject({ reason: optionalArabicReason });
export type ReactivateStudentBody = z.infer<typeof reactivateStudentSchema>;

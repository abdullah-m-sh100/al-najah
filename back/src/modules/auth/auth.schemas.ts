import { z } from "zod";

import type { FieldIssueCode } from "../../types/api.js";
import { fieldIssueMessage } from "../../utils/validation.js";
import { GRADE_LEVELS, LIMITS, E164_PATTERN, STUDENT_AGE_CATEGORIES, type GradeLevel, type StudentAgeCategory } from "./auth.constants.js";

/**
 * Request validation for the registration endpoints (contract §4.1–§4.3, F-1 issue codes, AC-REG-07, AC-VER-04).
 *
 * Every object is strict: an unknown key (`role`, `status`, …) is `unrecognized_key`, never ignored (AC-REG-08).
 * Normalisation happens here, so the services only ever see clean data. Issue codes are the contract's stable
 * `FieldIssueCode`s; messages are fixed texts and never echo what was submitted.
 */

type Ctx = z.core.$RefinementCtx;

/** Adds an issue with a contract code (`mapZodIssues` reads `params.code`). */
function fail(ctx: Ctx, code: FieldIssueCode, path: Array<string | number> = []): void {
  ctx.addIssue({ code: "custom", message: fieldIssueMessage(code), params: { code }, path });
}

/** Characters as a person counts them (a letter outside the BMP is one character). */
const length = (value: string): number => Array.from(value).length;

/** Trim and collapse every run of whitespace (including no-break and ideographic spaces) into one space. */
const collapse = (value: string): string => value.trim().replace(/\s+/g, " ");

// ---------------------------------------------------------------- fullName

/** Unicode letters and marks, then spaces and `. ' -` (§4.1). */
const FULL_NAME_CHARS = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;

const fullName = z.string().transform((raw, ctx) => {
  const value = collapse(raw);
  const size = length(value);
  if (size < LIMITS.fullName.min) fail(ctx, "too_short");
  else if (size > LIMITS.fullName.max) fail(ctx, "too_long");
  else if (!FULL_NAME_CHARS.test(value) || value.split(" ").length < 2) fail(ctx, "invalid_format");
  return value;
});

// ------------------------------------------------------------------- email

/** Normalised (trim + lower case) and validated; shared by registration and resend. */
export const emailField = z.string().transform((raw, ctx) => {
  const value = raw.trim().toLowerCase();
  if (value.length > LIMITS.email.max) {
    fail(ctx, "too_long");
    return value;
  }
  if (!z.email().safeParse(value).success) fail(ctx, "invalid_email");
  return value;
});

// ------------------------------------------------------------------- phone

const phone = z.string().transform((raw, ctx) => {
  const value = raw.trim();
  if (!E164_PATTERN.test(value)) fail(ctx, "invalid_phone");
  return value;
});

// ---------------------------------------------------------------- password

const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\p{Nd}/u;

/**
 * Length first (so an oversized password can never reach the hasher, AC-PWD-07), then the policy of §2.7.4.
 * The cross-field rule (not equal to the email's local part or the phone's digits) is on the object.
 * Not trimmed: spaces are part of a password.
 */
const password = z.string().transform((value, ctx) => {
  const size = length(value);
  if (size < 8) fail(ctx, "too_short");
  else if (size > 128) fail(ctx, "too_long");
  else if (!HAS_LETTER.test(value) || !HAS_DIGIT.test(value)) fail(ctx, "weak_password");
  return value;
});

// ---------------------------------------------------------------- subjects

const SUBJECT_CHARS = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} &+-]*$/u;

/** Items are normalised, checked one by one (path `subjects.<index>`), de-duplicated case-insensitively, then counted. */
const subjects = z.array(z.string()).transform((items, ctx) => {
  const kept: string[] = [];
  const seen = new Set<string>();
  items.forEach((raw, index) => {
    const value = collapse(raw);
    const size = length(value);
    if (size < LIMITS.subjects.itemMin) return fail(ctx, "too_short", [index]);
    if (size > LIMITS.subjects.itemMax) return fail(ctx, "too_long", [index]);
    if (!SUBJECT_CHARS.test(value)) return fail(ctx, "invalid_format", [index]);
    const key = value.toLocaleLowerCase("en");
    if (seen.has(key)) return;
    seen.add(key);
    kept.push(value);
  });
  if (kept.length < LIMITS.subjects.minItems) fail(ctx, "too_few_items");
  else if (kept.length > LIMITS.subjects.maxItems) fail(ctx, "too_many_items");
  return kept;
});

// ------------------------------------------------------------- gradeLevels

const gradeLevels = z
  .array(z.enum(GRADE_LEVELS))
  .min(1)
  .transform((items): GradeLevel[] => [...new Set(items)]);

// -------------------------------------------------------- yearsOfExperience

/** A JSON number. `"5"` and `2.5` are `invalid_type`; outside 0-60 is `out_of_range` (AC-REG-07). */
const yearsOfExperience = z.number().transform((value, ctx) => {
  if (!Number.isInteger(value)) fail(ctx, "invalid_type");
  else if (value < LIMITS.yearsOfExperience.min || value > LIMITS.yearsOfExperience.max) fail(ctx, "out_of_range");
  return value;
});

// --------------------------------------------------------------------- bio

/** Control characters other than a line feed (carriage returns are normalised to one first). */
const BIO_FORBIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

const bio = z.string().transform((raw, ctx) => {
  const value = raw.replace(/\r\n?/g, "\n").trim();
  const size = length(value);
  if (size < LIMITS.bio.min) fail(ctx, "too_short");
  else if (size > LIMITS.bio.max) fail(ctx, "too_long");
  else if (BIO_FORBIDDEN.test(value)) fail(ctx, "invalid_format");
  return value;
});

// ----------------------------------------------------------------- schemas

/**
 * `POST /auth/teacher/register` (§4.1, v0.4): the email is the ONLY field. A password, a name or any other key is
 * `unrecognized_key`, so nothing an unverified requester sends can be stored (I-3, AC-REG-06).
 */
export const registerTeacherSchema = z.strictObject({ email: emailField });
export type RegisterTeacherInput = z.output<typeof registerTeacherSchema>;

/**
 * `POST /auth/teacher/complete-registration` (§4.3a): the token plus everything the teacher chooses. The email is
 * NOT a field (it comes from the token), and the cross-field password rule runs in the service once the email is known.
 */
export const completeRegistrationSchema = z.strictObject({
  token: z.string().min(1),
  fullName,
  phone,
  password,
  subjects,
  gradeLevels,
  yearsOfExperience,
  bio,
});
export type CompleteRegistrationInput = z.output<typeof completeRegistrationSchema>;

/** §2.7.4: the password must not equal the email's local part or the phone's digits (case-insensitive for the email). */
export function passwordEqualsIdentity(password: string, email: string, phone: string | null): boolean {
  const localPart = email.split("@")[0] ?? "";
  const digits = phone === null ? "" : phone.replace(/\D/g, "");
  return password.toLowerCase() === localPart || (digits !== "" && password === digits);
}

/** `POST /auth/verify-email` (§4.2): a non-empty string; whether it is a real token is decided later. */
export const verifyEmailSchema = z.strictObject({
  token: z.string().min(1),
});
export type VerifyEmailInput = z.output<typeof verifyEmailSchema>;

/** `POST /auth/resend-verification` (§4.3). */
export const resendVerificationSchema = z.strictObject({ email: emailField });
export type ResendVerificationInput = z.output<typeof resendVerificationSchema>;

/**
 * `POST /auth/login` (§4.4): the password is only "a string of 1-128 characters" — NO policy check, so old passwords
 * keep working and the policy is not leaked. Length is counted in characters, as at registration.
 */
const loginPassword = z.string().transform((value, ctx) => {
  const size = length(value);
  if (size < 1) fail(ctx, "too_short");
  else if (size > 128) fail(ctx, "too_long");
  return value;
});
export const loginSchema = z.strictObject({ email: emailField, password: loginPassword });
export type LoginInput = z.output<typeof loginSchema>;

/** `POST /auth/logout` (§4.5): an empty object (the Frontend always sends `{}`). */
export const logoutSchema = z.strictObject({});

/**
 * Input of the first-admin bootstrap command (T-11, §2.8). Never an HTTP body: it is used only by the operator-run CLI.
 * The same field rules as teacher registration (name, email, password policy); no phone (optional for admins), and
 * no `role`/`status` — the command fixes them. The cross-field rule (password ≠ email local part) runs in the service.
 */
export const adminBootstrapSchema = z.strictObject({ email: emailField, fullName, password });
export type AdminBootstrapInput = z.output<typeof adminBootstrapSchema>;

/** The non-secret part of the bootstrap input, validated before any password is asked for (dry run). */
export const adminBootstrapIdentitySchema = z.strictObject({ email: emailField, fullName });

// ------------------------------------------------------------------ students (Sprint 3 contract §P)

/**
 * The declared age category, required at both student steps: `adult` | `minor_13_17` | `under_13`. Anything else
 * (absent, another string, a number) is a validation error; the service then refuses every value but `adult` with
 * `403 STUDENT_REGISTRATION_UNAVAILABLE`. A self-declaration, never called verified age (OD-S3-03).
 */
const ageCategory = z.string().transform((raw, ctx): StudentAgeCategory => {
  if (!(STUDENT_AGE_CATEGORIES as readonly string[]).includes(raw)) fail(ctx, "invalid_enum");
  return raw as StudentAgeCategory;
});

/**
 * `POST /auth/student/register`: the email and the age category, nothing else (no password, name, birth date,
 * guardian or consent field: `unrecognized_key`).
 */
export const registerStudentSchema = z.strictObject({ email: emailField, ageCategory });
export type RegisterStudentInput = z.output<typeof registerStudentSchema>;

/** OD-S3-02: optional. Absent, `null` or blank → `null`; otherwise E.164 like the teacher phone. */
const optionalPhone = z
  .string()
  .nullable()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === null || raw.trim() === "") return null;
    const value = raw.trim();
    if (!E164_PATTERN.test(value)) fail(ctx, "invalid_phone");
    return value;
  });

/**
 * The group code as typed. Only its type and a sanity length are checked here: whether it is a real code is decided
 * by the service, which answers malformed and unknown codes with the SAME generic `INVALID_GROUP_CODE` (§P.5).
 */
export const groupCodeInput = z.string().transform((raw, ctx) => {
  if (raw.trim() === "") fail(ctx, "required");
  else if (raw.length > 64) fail(ctx, "too_long");
  return raw;
});

/** `POST /auth/student/complete-registration`. The email comes from the token, as for teachers. */
export const completeStudentRegistrationSchema = z.strictObject({
  token: z.string().min(1),
  ageCategory,
  fullName,
  password,
  phone: optionalPhone,
  groupCode: groupCodeInput,
});
export type CompleteStudentRegistrationInput = z.output<typeof completeStudentRegistrationSchema>;

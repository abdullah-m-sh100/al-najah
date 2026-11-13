import type {
  ApiFieldIssue,
  CompleteTeacherRegistrationRequest,
  FieldIssueCode,
  GradeLevel,
  LoginRequest,
  RegisterTeacherRequest,
  CompleteStudentRegistrationRequest,
  StudentAgeCategory,
} from "./types";

/**
 * Client-side validation — mirrors the server rules of contract §4.1 and §2.7.4 so users get instant feedback.
 * The server result always wins (§7.7): this file never decides anything the server will not re-check.
 *
 * Pure functions. Keep the imports of this file type-only: the unit tests load it directly with Node.
 * Passwords are only measured, never stored, logged or returned in an error.
 */

/** A server field-issue code, or the one rule that exists only in the browser (the confirmation field). */
export type ClientFieldCode = FieldIssueCode | "password_mismatch";
/** Field path (`email`, `subjects.2`, ...) → code. */
export type FieldErrors = Record<string, ClientFieldCode>;

export const LIMITS = {
  fullName: { min: 3, max: 100, minWords: 2 },
  email: { max: 254 },
  password: { min: 8, max: 128 },
  subjects: { min: 1, max: 10, itemMin: 2, itemMax: 50 },
  yearsOfExperience: { min: 0, max: 60 },
  bio: { min: 20, max: 500 },
} as const;

/** `grade_1` … `grade_12` and `university` (§4.1). */
export const GRADE_LEVELS: readonly GradeLevel[] = [
  "grade_1",
  "grade_2",
  "grade_3",
  "grade_4",
  "grade_5",
  "grade_6",
  "grade_7",
  "grade_8",
  "grade_9",
  "grade_10",
  "grade_11",
  "grade_12",
  "university",
];

// ---------------------------------------------------------------- normalisation

export const collapseWhitespace = (value: string): string => value.replace(/\s+/g, " ").trim();

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits → Western digits (the platform default, assumption A-14). */
export function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
}

/**
 * Phone as typed → the shape the API expects. Removes spaces, dashes, dots, parentheses and direction marks,
 * converts Arabic digits, and turns a leading `00` into `+`. It never invents a country code: the user must
 * type one (the default dial code is an open decision, OD-06).
 */
export function normalizePhone(raw: string): string {
  const cleaned = normalizeDigits(raw).replace(/[\s\-().‎‏‪-‮⁦-⁩]/g, "");
  return cleaned.startsWith("00") ? `+${cleaned.slice(2)}` : cleaned;
}

export const normalizeEmail = (raw: string): string => raw.trim().toLowerCase();

/** Trim, collapse whitespace, drop empties, and remove case-insensitive duplicates (kept in first-seen order). */
export function normalizeSubjects(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const subject = collapseWhitespace(item);
    const key = subject.toLowerCase();
    if (subject === "" || seen.has(key)) continue;
    seen.add(key);
    result.push(subject);
  }
  return result;
}

// ---------------------------------------------------------------- single fields

const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;
const PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const SUBJECT_PATTERN = /^[\p{L}\p{M}\p{Nd} &+-]+$/u;
const FORBIDDEN_BIO_CHARACTERS = /[\u0000-\u0009\u000B-\u001F\u007F]/;

export function validateFullName(raw: string): { value: string; error?: ClientFieldCode } {
  const value = collapseWhitespace(raw);
  const { min, max, minWords } = LIMITS.fullName;
  if (value === "") return { value, error: "required" };
  if (value.length < min) return { value, error: "too_short" };
  if (value.length > max) return { value, error: "too_long" };
  if (!NAME_PATTERN.test(value) || value.split(" ").length < minWords) return { value, error: "invalid_format" };
  return { value };
}

export function validateEmail(raw: string): { value: string; error?: ClientFieldCode } {
  const value = normalizeEmail(raw);
  if (value === "") return { value, error: "required" };
  if (value.length > LIMITS.email.max) return { value, error: "too_long" };
  if (!EMAIL_PATTERN.test(value)) return { value, error: "invalid_email" };
  return { value };
}

export function validatePhone(raw: string): { value: string; error?: ClientFieldCode } {
  const value = normalizePhone(raw);
  if (value === "") return { value, error: "required" };
  if (!PHONE_PATTERN.test(value)) return { value, error: "invalid_phone" };
  return { value };
}

/** Registration password policy (§2.7.4). `email` and `phone` are the already-normalised values. */
export function validateNewPassword(password: string, email: string, phone: string): ClientFieldCode | undefined {
  const { min, max } = LIMITS.password;
  if (password === "") return "required";
  if (password.length < min) return "too_short";
  if (password.length > max) return "too_long";
  if (!/\p{L}/u.test(password) || !/\p{Nd}/u.test(password)) return "weak_password";
  const localPart = email.split("@")[0]?.toLowerCase() ?? "";
  const phoneDigits = phone.replace(/\D/g, "");
  if ((localPart !== "" && password.toLowerCase() === localPart) || (phoneDigits !== "" && password === phoneDigits)) {
    return "weak_password";
  }
  return undefined;
}

/** Login does not apply the registration policy (§2.7.4): only "present and not longer than 128". */
export function validateLoginPassword(password: string): ClientFieldCode | undefined {
  if (password === "") return "required";
  if (password.length > LIMITS.password.max) return "too_long";
  return undefined;
}

export function validateYearsOfExperience(raw: string): { value: number | null; error?: ClientFieldCode } {
  const text = normalizeDigits(raw).trim();
  if (text === "") return { value: null, error: "required" };
  if (!/^\d+$/.test(text)) return { value: null, error: "invalid_type" }; // decimals, signs, letters
  const value = Number(text);
  const { min, max } = LIMITS.yearsOfExperience;
  if (value < min || value > max) return { value, error: "out_of_range" };
  return { value };
}

export function validateBio(raw: string): { value: string; error?: ClientFieldCode } {
  const value = raw.trim();
  const { min, max } = LIMITS.bio;
  if (value === "") return { value, error: "required" };
  if (value.length < min) return { value, error: "too_short" };
  if (value.length > max) return { value, error: "too_long" };
  if (FORBIDDEN_BIO_CHARACTERS.test(value)) return { value, error: "invalid_format" };
  return { value };
}

/** One subject, after normalisation. */
export function validateSubject(subject: string): ClientFieldCode | undefined {
  const { itemMin, itemMax } = LIMITS.subjects;
  if (subject.length < itemMin) return "too_short";
  if (subject.length > itemMax) return "too_long";
  if (!SUBJECT_PATTERN.test(subject)) return "invalid_format";
  return undefined;
}

// ---------------------------------------------------------------- forms

/** Step 1 of the email-first flow: the email is the only field (contract v0.4 §4.1). */
export interface EmailRequestValues {
  email: string;
}

export interface ValidationResult<T> {
  errors: FieldErrors;
  /** Present only when `errors` is empty. */
  payload: T | null;
}

export function validateEmailRequest(values: EmailRequestValues): ValidationResult<RegisterTeacherRequest> {
  const email = validateEmail(values.email);
  if (email.error) return { errors: { email: email.error }, payload: null };
  return { errors: {}, payload: { email: email.value } };
}

/** Step 3: everything the teacher chooses after the mailbox was proven. The email is shown, not typed. */
export interface CompletionFormValues {
  fullName: string;
  phone: string;
  password: string;
  confirmPassword: string;
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: string;
  bio: string;
}

/**
 * Validates the completion form. `email` is the address the token belongs to (returned by verify-email); it is
 * used only for the rule "the password must not equal the email's local part" and is never sent back.
 * `token` goes into the payload untouched.
 */
export function validateCompletion(
  values: CompletionFormValues,
  email: string,
  token: string,
): ValidationResult<CompleteTeacherRegistrationRequest> {
  const errors: FieldErrors = {};

  const fullName = validateFullName(values.fullName);
  if (fullName.error) errors.fullName = fullName.error;

  const phone = validatePhone(values.phone);
  if (phone.error) errors.phone = phone.error;

  const passwordError = validateNewPassword(values.password, email, phone.value);
  if (passwordError) errors.password = passwordError;
  if (values.confirmPassword !== values.password) errors.confirmPassword = "password_mismatch";

  const subjects = normalizeSubjects(values.subjects);
  if (subjects.length < LIMITS.subjects.min) errors.subjects = "too_few_items";
  else if (subjects.length > LIMITS.subjects.max) errors.subjects = "too_many_items";
  subjects.forEach((subject, index) => {
    const error = validateSubject(subject);
    if (error) errors[`subjects.${index}`] = error;
  });

  const gradeLevels = GRADE_LEVELS.filter((grade) => values.gradeLevels.includes(grade));
  if (gradeLevels.length === 0) errors.gradeLevels = "too_few_items";

  const years = validateYearsOfExperience(values.yearsOfExperience);
  if (years.error) errors.yearsOfExperience = years.error;

  const bio = validateBio(values.bio);
  if (bio.error) errors.bio = bio.error;

  if (Object.keys(errors).length > 0 || years.value === null) return { errors, payload: null };

  return {
    errors,
    payload: {
      token,
      fullName: fullName.value,
      phone: phone.value,
      password: values.password,
      subjects,
      gradeLevels,
      yearsOfExperience: years.value,
      bio: bio.value,
    },
  };
}

export interface LoginFormValues {
  email: string;
  password: string;
}

export function validateLogin(values: LoginFormValues): ValidationResult<LoginRequest> {
  const errors: FieldErrors = {};
  const email = validateEmail(values.email);
  if (email.error) errors.email = email.error;
  const passwordError = validateLoginPassword(values.password);
  if (passwordError) errors.password = passwordError;
  if (Object.keys(errors).length > 0) return { errors, payload: null };
  return { errors, payload: { email: email.value, password: values.password } };
}

// ---------------------------------------------------------------- server issues

/** `VALIDATION_ERROR` details → `{ path → code }`. When a path repeats, the first issue wins. */
export function issuesToFieldErrors(issues: readonly ApiFieldIssue[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    if (!(issue.path in errors)) errors[issue.path] = issue.code;
  }
  return errors;
}

/** The error of a field, falling back to the first error of one of its items (`subjects` → `subjects.2`). */
export function errorFor(errors: FieldErrors, field: string): ClientFieldCode | undefined {
  const direct = errors[field];
  if (direct !== undefined) return direct;
  const itemKey = Object.keys(errors).find((key) => key.startsWith(`${field}.`));
  return itemKey === undefined ? undefined : errors[itemKey];
}

// ---------------------------------------------------------------- students (Sprint 3 contract §P)

/** The 32-symbol alphabet of the server (no 0, O, 1, I). */
export const GROUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_PATTERN = new RegExp(`^[${GROUP_CODE_ALPHABET}]{8}$`);

/**
 * As the server normalises a typed code: trim, drop spaces and hyphens, upper-case. `null` when the result is not
 * 8 symbols of the alphabet. Look-alikes are NOT mapped (an `O` stays invalid). The format is public; whether the code
 * exists is only ever decided by the server, which answers every wrong code the same way.
 */
export function normalizeGroupCodeInput(raw: string): string | null {
  const value = raw.trim().replace(/[\s-]+/g, "").toUpperCase();
  return CODE_PATTERN.test(value) ? value : null;
}

export type GroupCodeCheck = { ok: true; groupCode: string } | { ok: false; error: "required" | "invalid_format" };

export function checkGroupCode(raw: string): GroupCodeCheck {
  if (raw.trim() === "") return { ok: false, error: "required" };
  const groupCode = normalizeGroupCodeInput(raw);
  return groupCode === null ? { ok: false, error: "invalid_format" } : { ok: true, groupCode };
}

/**
 * Adult student registration — pure decisions mirroring the server (contract §P). The server decides everything again:
 * the release gate, the age policy, the token, the code. Nothing here can open a path the server keeps closed.
 */

export const STUDENT_AGE_OPTIONS: readonly StudentAgeCategory[] = ["adult", "minor_13_17", "under_13"];

/** Only adults can continue. Minor categories show an explanation, never a form (OD-S3-03). */
export const ageCategoryAllowsRegistration = (category: StudentAgeCategory | null, allowed: readonly StudentAgeCategory[]): boolean =>
  category === "adult" && allowed.includes("adult");

/** Optional phone (OD-S3-02): blank → absent; otherwise the international format. */
export function validateOptionalPhone(raw: string): { value: string | null; error?: "invalid_phone" } {
  if (raw.trim() === "") return { value: null };
  const value = normalizePhone(raw);
  return PHONE_PATTERN.test(value) ? { value } : { value, error: "invalid_phone" };
}

export interface StudentCompletionValues {
  fullName: string;
  phone: string;
  password: string;
  confirmPassword: string;
  groupCode: string;
  /** The adult self-declaration checkbox. A declaration, not verification. */
  ageConfirmed: boolean;
}

export function validateStudentCompletion(
  values: StudentCompletionValues,
  email: string,
  token: string,
): ValidationResult<CompleteStudentRegistrationRequest> {
  const errors: FieldErrors = {};
  const fullName = validateFullName(values.fullName);
  if (fullName.error) errors.fullName = fullName.error;
  const phone = validateOptionalPhone(values.phone);
  if (phone.error) errors.phone = phone.error;
  const passwordError = validateNewPassword(values.password, email, phone.value ?? "");
  if (passwordError) errors.password = passwordError;
  if (values.confirmPassword !== values.password) errors.confirmPassword = "password_mismatch";
  const code = checkGroupCode(values.groupCode);
  if (!code.ok) errors.groupCode = code.error;
  if (!values.ageConfirmed) errors.ageConfirmation = "required";

  if (Object.keys(errors).length > 0 || !code.ok) return { errors, payload: null };
  return {
    errors,
    payload: {
      token,
      ageCategory: "adult",
      fullName: fullName.value,
      password: values.password,
      ...(phone.value ? { phone: phone.value } : {}),
      groupCode: code.groupCode,
    },
  };
}

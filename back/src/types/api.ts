export interface ApiSuccessResponse<T = unknown> {
  success: true;
  data: T;
  message: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  /** Optional machine-readable details (e.g. validation issues). */
  details?: unknown;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorBody;
}

/**
 * Stable per-field validation codes (contract §3.3). The Frontend maps these to
 * Arabic text, so they must not be renamed or reused.
 */
export const FIELD_ISSUE_CODES = [
  "required",
  "invalid_type",
  "too_short",
  "too_long",
  "invalid_format",
  "invalid_email",
  "invalid_phone",
  "weak_password",
  "invalid_enum",
  "too_few_items",
  "too_many_items",
  "out_of_range",
  "unrecognized_key",
] as const;

export type FieldIssueCode = (typeof FIELD_ISSUE_CODES)[number];

export interface ApiFieldIssue {
  /** Dotted path with array indexes, e.g. "email" or "subjects.2". "" for a root-level issue. */
  path: string;
  code: FieldIssueCode;
  /** English, for logs/developers. Never contains the submitted value. */
  message: string;
}

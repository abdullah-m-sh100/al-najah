import type { ZodError, ZodType } from "zod";

import { FIELD_ISSUE_CODES, type ApiFieldIssue, type FieldIssueCode } from "../types/api.js";
import { logger } from "./logger.js";

type ZodIssue = ZodError["issues"][number];

/**
 * Fixed English texts per code. Zod's own messages are deliberately not used:
 * some embed key names, and a fixed catalogue can never echo a submitted value.
 */
const MESSAGES: Record<FieldIssueCode, string> = {
  required: "This field is required",
  invalid_type: "Value has an invalid type",
  too_short: "Value is too short",
  too_long: "Value is too long",
  invalid_format: "Value has an invalid format",
  invalid_email: "Invalid email address",
  invalid_phone: "Invalid phone number",
  weak_password: "Password does not meet the password policy",
  invalid_enum: "Value is not one of the allowed options",
  too_few_items: "Too few items",
  too_many_items: "Too many items",
  out_of_range: "Value is out of the allowed range",
  unrecognized_key: "Unrecognized field",
};

/** The fixed developer-facing text of a code (never contains a submitted value). */
export const fieldIssueMessage = (code: FieldIssueCode): string => MESSAGES[code];

const isFieldIssueCode = (value: unknown): value is FieldIssueCode =>
  typeof value === "string" && (FIELD_ISSUE_CODES as readonly string[]).includes(value);

const toPath = (path: ReadonlyArray<PropertyKey>): string => path.map(String).join(".");

function issue(path: ReadonlyArray<PropertyKey>, code: FieldIssueCode, message?: string): ApiFieldIssue {
  return { path: toPath(path), code, message: message ?? MESSAGES[code] };
}

function sizeCode(origin: unknown, kind: "small" | "big"): FieldIssueCode {
  if (origin === "string") return kind === "small" ? "too_short" : "too_long";
  if (origin === "array" || origin === "set") return kind === "small" ? "too_few_items" : "too_many_items";
  return "out_of_range";
}

/**
 * Converts Zod 4 issues to the contract's field issues (§9.1 F-1 mapping table).
 *
 * `required` vs `invalid_type` needs the submitted value to be `undefined`, which Zod only
 * reports when parsing runs with `reportInput: true` (see {@link parseBody}). `input` is read
 * here to choose a code and is never copied into the result.
 */
export function mapZodIssues(issues: readonly ZodIssue[]): ApiFieldIssue[] {
  const result: ApiFieldIssue[] = [];

  for (const zodIssue of issues) {
    switch (zodIssue.code) {
      case "invalid_type": {
        const missing = "input" in zodIssue && zodIssue.input === undefined;
        result.push(issue(zodIssue.path, missing ? "required" : "invalid_type"));
        break;
      }
      case "too_small":
        result.push(issue(zodIssue.path, sizeCode(zodIssue.origin, "small")));
        break;
      case "too_big":
        result.push(issue(zodIssue.path, sizeCode(zodIssue.origin, "big")));
        break;
      case "invalid_format":
        result.push(issue(zodIssue.path, zodIssue.format === "email" ? "invalid_email" : "invalid_format"));
        break;
      case "invalid_value":
        result.push(issue(zodIssue.path, "invalid_enum"));
        break;
      case "unrecognized_keys":
        for (const key of zodIssue.keys) {
          result.push(issue([...zodIssue.path, key], "unrecognized_key"));
        }
        break;
      case "custom": {
        const code = (zodIssue.params as { code?: unknown } | undefined)?.code;
        result.push(
          isFieldIssueCode(code)
            ? issue(zodIssue.path, code, zodIssue.message)
            : issue(zodIssue.path, "invalid_format"),
        );
        break;
      }
      default:
        // Log the Zod code only: never the input and never the message.
        logger.warn(`validation.unmapped_issue zodCode=${zodIssue.code}`);
        result.push(issue(zodIssue.path, "invalid_format"));
    }
  }

  return result;
}

/**
 * The one way controllers validate request data. Runs Zod with `reportInput` so a missing field
 * is reported as `required`; throws a ZodError that the central error handler turns into a
 * `400 VALIDATION_ERROR` response.
 */
export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  return schema.parse(body ?? {}, { reportInput: true });
}

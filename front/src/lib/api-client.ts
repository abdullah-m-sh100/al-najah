import {
  API_ERROR_CODES,
  FIELD_ISSUE_CODES,
  type AccountBlockedDetails,
  type ApiError,
  type ApiErrorCode,
  type ApiFieldIssue,
  type FieldIssueCode,
  type MembershipConflictDetails,
  type NotApprovedDetails,
  type RateLimitedDetails,
  type TeacherStatusConflictDetails,
} from "@/features/auth/types";
import { env } from "@/lib/env";

/**
 * Typed API client — contract §7.2.
 *
 * - Base URL is `env.apiBaseUrl` (NEXT_PUBLIC_API_BASE_URL, default http://localhost:4000/api/v1).
 * - Every request sends `credentials: "include"` and `Accept: application/json`; write requests also send
 *   `Content-Type: application/json` and always a JSON body (`{}` when empty), a GET sends neither (F-6).
 *   Nothing is ever stored in localStorage/sessionStorage: the session lives in an HttpOnly cookie the
 *   browser handles by itself.
 * - The `{ success, data, message }` envelope is unwrapped; failures throw {@link ApiRequestError}.
 * - A rejected `fetch` becomes `NETWORK_ERROR` with status 0.
 * - The server's English `message` is kept for logs only. UI text comes from the message catalogue.
 */

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiRequestOptions {
  method?: HttpMethod;
  /** JSON body for write requests. Defaults to `{}`; ignored for GET. */
  body?: unknown;
  signal?: AbortSignal;
}

export class ApiRequestError extends Error implements ApiError {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: ApiError["details"];

  constructor(status: number, code: ApiErrorCode, message: string, details?: ApiError["details"]) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const isApiError = (value: unknown): value is ApiRequestError => value instanceof ApiRequestError;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isErrorCode = (value: unknown): value is ApiErrorCode =>
  typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);

const isFieldIssueCode = (value: unknown): value is FieldIssueCode =>
  typeof value === "string" && (FIELD_ISSUE_CODES as readonly string[]).includes(value);

/** Keeps only `details` whose shape matches what the contract promises for that error code. */
export function normalizeDetails(code: ApiErrorCode, raw: unknown): ApiError["details"] | undefined {
  switch (code) {
    case "VALIDATION_ERROR": {
      if (!Array.isArray(raw)) return undefined;
      const issues: ApiFieldIssue[] = [];
      for (const item of raw) {
        if (isRecord(item) && typeof item.path === "string" && isFieldIssueCode(item.code)) {
          issues.push({
            path: item.path,
            code: item.code,
            message: typeof item.message === "string" ? item.message : "",
          });
        }
      }
      return issues;
    }
    case "ACCOUNT_REJECTED":
    case "ACCOUNT_SUSPENDED": {
      if (!isRecord(raw)) return undefined;
      const details: AccountBlockedDetails = { reason: typeof raw.reason === "string" ? raw.reason : null };
      return details;
    }
    case "RATE_LIMITED": {
      if (!isRecord(raw) || typeof raw.retryAfterSeconds !== "number") return undefined;
      const details: RateLimitedDetails = { retryAfterSeconds: raw.retryAfterSeconds };
      return details;
    }
    case "ACCOUNT_NOT_APPROVED": {
      if (!isRecord(raw) || typeof raw.status !== "string") return undefined;
      return { status: raw.status } as NotApprovedDetails;
    }
    case "TEACHER_STATUS_CONFLICT":
    case "STUDENT_STATUS_CONFLICT": {
      if (!isRecord(raw) || typeof raw.status !== "string") return undefined;
      return { status: raw.status } as TeacherStatusConflictDetails;
    }
    case "LESSON_REVISION_CONFLICT":
    case "QUIZ_REVISION_CONFLICT":
    case "ATTEMPT_REVISION_CONFLICT":
    case "ASSIGNMENT_REVISION_CONFLICT":
    case "SUBMISSION_REVISION_CONFLICT":
    case "QA_POST_REVISION_CONFLICT":
    case "ANNOUNCEMENT_REVISION_CONFLICT": {
      if (!isRecord(raw) || typeof raw.revision !== "number") return undefined;
      return { revision: raw.revision } as unknown as ApiError["details"];
    }
    case "GRADE_REVISION_CONFLICT": {
      if (!isRecord(raw) || typeof raw.gradeRevision !== "number") return undefined;
      return { gradeRevision: raw.gradeRevision } as unknown as ApiError["details"];
    }
    case "SUBMISSION_INVALID": {
      if (!isRecord(raw) || typeof raw.reason !== "string") return undefined;
      return { reason: raw.reason } as unknown as ApiError["details"];
    }
    case "ASSIGNMENT_CLOSED": {
      if (!isRecord(raw)) return undefined;
      return { dueAt: typeof raw.dueAt === "string" ? raw.dueAt : null } as unknown as ApiError["details"];
    }
    case "ASSIGNMENT_STATUS_CONFLICT":
    case "QUIZ_STATUS_CONFLICT": {
      if (!isRecord(raw) || typeof raw.status !== "string") return undefined;
      return { status: raw.status } as unknown as ApiError["details"];
    }
    case "QUIZ_NOT_OPEN": {
      if (!isRecord(raw) || (raw.reason !== "scheduled" && raw.reason !== "closed")) return undefined;
      const stamp = (value: unknown): string | null => (typeof value === "string" ? value : null);
      return { reason: raw.reason, opensAt: stamp(raw.opensAt), closesAt: stamp(raw.closesAt) } as unknown as ApiError["details"];
    }
    case "STUDENT_REGISTRATION_UNAVAILABLE": {
      if (!isRecord(raw) || (raw.reason !== "disabled" && raw.reason !== "age_not_supported")) return undefined;
      return { reason: raw.reason };
    }
    case "MEMBERSHIP_STATUS_CONFLICT": {
      if (!isRecord(raw) || !["pending", "approved", "rejected", "removed"].includes(String(raw.status))) return undefined;
      return { status: raw.status } as MembershipConflictDetails;
    }
    case "MEMBERSHIP_REAPPLICATION_TOO_EARLY": {
      if (!isRecord(raw) || typeof raw.retryAfterSeconds !== "number" || typeof raw.availableAt !== "string") return undefined;
      return { retryAfterSeconds: raw.retryAfterSeconds, availableAt: raw.availableAt };
    }
    default:
      return undefined;
  }
}

function toNetworkError(): ApiRequestError {
  return new ApiRequestError(0, "NETWORK_ERROR", "The server could not be reached");
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  // Contract §2.14.4 / §7.2 (task F-6): `Content-Type: application/json` goes only on requests that carry a
  // body. Every write sends one (`{}` when there is nothing to send); a GET has none, so it stays a CORS
  // "simple" request and triggers no preflight.
  const headers: Record<string, string> = { Accept: "application/json" };
  const init: RequestInit = { method, credentials: "include", cache: "no-store", headers };
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body ?? {});
  }
  if (options.signal) init.signal = options.signal;

  let response: Response;
  try {
    response = await fetch(`${env.apiBaseUrl}${path}`, init);
  } catch (error) {
    // A caller-initiated abort is not an API failure: let it through unchanged.
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw toNetworkError();
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    // Not JSON at all (an HTML error page from a proxy, an empty body, ...).
    throw new ApiRequestError(response.status, "INTERNAL_SERVER_ERROR", "Unexpected response from the server");
  }

  if (isRecord(payload) && payload.success === true && response.ok) {
    return payload.data as T;
  }

  if (isRecord(payload) && payload.success === false && isRecord(payload.error)) {
    const { code, message, details } = payload.error;
    const knownCode = isErrorCode(code) ? code : "INTERNAL_SERVER_ERROR";
    throw new ApiRequestError(
      response.status,
      knownCode,
      typeof message === "string" ? message : "",
      normalizeDetails(knownCode, details),
    );
  }

  throw new ApiRequestError(response.status, "INTERNAL_SERVER_ERROR", "Unexpected response from the server");
}

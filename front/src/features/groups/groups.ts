import type { ApiErrorCode } from "../auth/types";
import type { CreateGroupRequest } from "./types";

/**
 * Teacher groups — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. Rules mirror the backend (`groups.schemas.ts`, contract §A, §I).
 */

export const GROUP_ROUTES = {
  list: "/teacher/groups",
  create: "/teacher/groups/new",
  details: "/teacher/groups/details",
} as const;

export const GROUP_PAGE_SIZE = 20;
export const GROUP_MAX_PAGE = 1000;
export const GROUP_NAME_LIMITS = { min: 3, max: 80 } as const;
export const GROUP_DESCRIPTION_MAX = 500;

/** `?page=` from the address bar; anything unexpected is page 1 (the URL is user input). */
export function parsePage(params: { get(name: string): string | null }): number {
  const raw = params.get("page");
  const page = raw !== null && /^[1-9][0-9]{0,3}$/.test(raw) ? Number(raw) : 1;
  return page <= GROUP_MAX_PAGE ? page : 1;
}

export const listHref = (page: number): string => (page > 1 ? `${GROUP_ROUTES.list}?page=${page}` : GROUP_ROUTES.list);
export const listApiPath = (page: number): string => `/teacher/groups?page=${page}&pageSize=${GROUP_PAGE_SIZE}`;

export const isGroupId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);
export const groupApiPath = (id: string): string => `/teacher/groups/${encodeURIComponent(id)}`;
export const detailsHref = (id: string): string => `${GROUP_ROUTES.details}?id=${encodeURIComponent(id)}`;

/** `K7M3QX9P` → `K7M3-QX9P` (display only; the server stores and returns the 8 symbols). */
export const formatGroupCode = (code: string): string => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

// ----------------------------------------------------------------- the create form

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;

/** As the server normalises the name: trimmed, inner whitespace collapsed. */
export const normalizeGroupName = (raw: string): string => raw.trim().replace(/\s+/g, " ");
/** As the server normalises the description: CR/LF → LF, trimmed. */
export const normalizeGroupDescription = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();

export const groupNameLength = (raw: string): number => chars(normalizeGroupName(raw));
export const groupDescriptionLength = (raw: string): number => chars(normalizeGroupDescription(raw));

export type GroupFieldCode = "required" | "too_short" | "too_long" | "invalid_format";

export type GroupFormCheck =
  | { ok: true; body: CreateGroupRequest }
  | { ok: false; errors: Partial<Record<"name" | "description", GroupFieldCode>> };

/**
 * The same rules as the API, checked before sending. The body carries `name` and, only when it is not blank,
 * `description` — never an owner, a code, a role or a status (the server generates the code).
 */
export function checkGroupForm(rawName: string, rawDescription: string): GroupFormCheck {
  const errors: Partial<Record<"name" | "description", GroupFieldCode>> = {};
  const name = normalizeGroupName(rawName);
  if (name === "") errors.name = "required";
  else if (chars(name) < GROUP_NAME_LIMITS.min) errors.name = "too_short";
  else if (chars(name) > GROUP_NAME_LIMITS.max) errors.name = "too_long";
  else if (CONTROL.test(name)) errors.name = "invalid_format";

  const description = normalizeGroupDescription(rawDescription);
  if (chars(description) > GROUP_DESCRIPTION_MAX) errors.description = "too_long";
  else if (CONTROL_EXCEPT_LF.test(description)) errors.description = "invalid_format";

  if (errors.name || errors.description) return { ok: false, errors };
  return { ok: true, body: description === "" ? { name } : { name, description } };
}

// ----------------------------------------------------------------- errors

export type GroupFailureKind =
  | "not_found"
  | "validation"
  /** 401 / blocked / not approved: the auth provider redirects or refreshes. */
  | "session"
  | "forbidden"
  | "rate_limited"
  /** 503 SERVICE_UNAVAILABLE: the groups index is not ready on this database. */
  | "unavailable"
  | "profile_missing"
  | "network"
  | "generic";

export function classifyGroupFailure(error: { code: ApiErrorCode }): GroupFailureKind {
  switch (error.code) {
    case "NOT_FOUND":
      return "not_found";
    case "VALIDATION_ERROR":
      return "validation";
    case "UNAUTHENTICATED":
    case "SESSION_EXPIRED":
    case "ACCOUNT_REJECTED":
    case "ACCOUNT_SUSPENDED":
    case "ACCOUNT_NOT_APPROVED":
      return "session";
    case "FORBIDDEN":
      return "forbidden";
    case "RATE_LIMITED":
      return "rate_limited";
    case "SERVICE_UNAVAILABLE":
      return "unavailable";
    case "TEACHER_PROFILE_MISSING":
      return "profile_missing";
    case "NETWORK_ERROR":
      return "network";
    default:
      return "generic";
  }
}

/** A failed READ may be retried by the user (a button, never a loop). */
export const offersRetry = (kind: GroupFailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited";

/**
 * After a failed CREATE we may not know whether the group was created (the request may have reached the server):
 * network failures and server errors are ambiguous. The UI then sends the teacher to check the list first and never
 * resubmits by itself.
 */
export const isAmbiguousCreateFailure = (kind: GroupFailureKind): boolean => kind === "network" || kind === "generic";

/** `details.retryAfterSeconds` of a 429 when it is a sane whole number (1–3600). */
export function retryAfterOf(error: { details?: unknown }): number | null {
  const value = (error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3600 ? value : null;
}

const DATE = new Intl.DateTimeFormat("ar", { dateStyle: "long", calendar: "gregory", numberingSystem: "latn" });
export const formatGroupDate = (iso: string): string => DATE.format(new Date(iso));

// ----------------------------------------------------------------- dashboard home

/** Groups the dashboard home shows (newest first). Also the most it will ever ask the membership API about. */
export const HOME_GROUP_LIMIT = 6;

/** The home's bounded request: page 1 with a few rows. Only those rows and `pagination.total` (the real count) are used. */
export const groupsSummaryApiPath = (pageSize: number = HOME_GROUP_LIMIT): string =>
  `/teacher/groups?page=1&pageSize=${Math.min(Math.max(Math.trunc(pageSize), 1), GROUP_PAGE_SIZE)}`;

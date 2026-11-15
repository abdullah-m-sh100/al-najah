import type { ApiErrorCode } from "../auth/types";
import type { AdminTeacherDetails, TeacherListStatus } from "./types";

/**
 * Teacher management — pure decisions (no React, no network), so the unit tests load this file directly with Node.
 * Keep its imports type-only. Values follow the Sprint 2 teacher-approval contract (§4, §5).
 */

export const TEACHERS_ROUTE = "/admin/teachers";
export const TEACHER_DETAILS_ROUTE = "/admin/teachers/details";

/** The list filters the UI offers: the API's statuses plus "all" (= no `status` parameter). */
export const TEACHER_FILTERS = ["pending_approval", "approved", "rejected", "all"] as const;
export type TeacherFilter = (typeof TEACHER_FILTERS)[number];
export const DEFAULT_FILTER: TeacherFilter = "pending_approval";

/** Contract §4.1: default 20, at most 50 per page, pages 1–1000. The UI always asks for the default size. */
export const PAGE_SIZE = 20;
export const MAX_PAGE = 1000;

export interface ListQuery {
  filter: TeacherFilter;
  page: number;
}

const isFilter = (value: string | null): value is TeacherFilter =>
  value !== null && (TEACHER_FILTERS as readonly string[]).includes(value);

/**
 * Reads `?status=&page=` from the address bar. Anything unexpected falls back to the defaults (the URL is user input;
 * it is never trusted for anything but choosing what to ask the API for).
 */
export function parseListParams(params: { get(name: string): string | null }): ListQuery {
  const status = params.get("status");
  const rawPage = params.get("page");
  const page = rawPage !== null && /^[1-9][0-9]{0,3}$/.test(rawPage) ? Number(rawPage) : 1;
  return { filter: isFilter(status) ? status : DEFAULT_FILTER, page: page <= MAX_PAGE ? page : 1 };
}

/** The query string of a list view: defaults are left out (`/admin/teachers` = pending, page 1). */
export function listSearch({ filter, page }: ListQuery): string {
  const parts: string[] = [];
  if (filter !== DEFAULT_FILTER) parts.push(`status=${filter}`);
  if (page > 1) parts.push(`page=${page}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

/** Changing the filter always goes back to page 1. */
export const filterHref = (filter: TeacherFilter): string => `${TEACHERS_ROUTE}${listSearch({ filter, page: 1 })}`;

/** Pagination keeps the active filter. */
export const pageHref = (query: ListQuery): string => `${TEACHERS_ROUTE}${listSearch(query)}`;

/** The API path for a list view. "all" sends no `status`. */
export function listApiPath({ filter, page }: ListQuery): string {
  const status = filter === "all" ? "" : `status=${filter satisfies TeacherListStatus}&`;
  return `/admin/teachers?${status}page=${page}&pageSize=${PAGE_SIZE}`;
}

/** Rows the dashboard home shows of the newest pending requests. */
export const HOME_RECENT_LIMIT = 5;

/**
 * The dashboard home's bounded summary request for one status: page 1 with a small page size. Only the first rows and
 * `pagination.total` (the server's count for that status) are used; nothing is ever fetched page by page.
 */
export function summaryApiPath(status: TeacherListStatus, pageSize: number): string {
  const size = Math.min(Math.max(Math.trunc(pageSize), 1), PAGE_SIZE);
  return `/admin/teachers?status=${status}&page=1&pageSize=${size}`;
}

/** Contract §4: a 24-character hexadecimal id. Anything else is not even sent to the API. */
export const isTeacherId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

export const teacherApiPath = (id: string): string => `/admin/teachers/${encodeURIComponent(id)}`;

/**
 * The details page link: `/admin/teachers/details?id=<id>`. `from` remembers the list view (filter and page) so "back"
 * returns to it; it is parsed again on arrival, so a crafted value can only ever produce a list URL.
 */
export const detailsHref = (id: string, from: ListQuery): string => {
  const search = listSearch(from);
  return `${TEACHER_DETAILS_ROUTE}?id=${encodeURIComponent(id)}${search ? `&from=${encodeURIComponent(search.slice(1))}` : ""}`;
};

export function backToListHref(rawFrom: string | null): string {
  if (rawFrom === null) return TEACHERS_ROUTE;
  return pageHref(parseListParams(new URLSearchParams(rawFrom)));
}

// ----------------------------------------------------------------- decisions

/** Approve and reject are offered only for a teacher still waiting, whose profile exists (contract §3, §5). */
export const canDecide = (teacher: Pick<AdminTeacherDetails, "status" | "teacherProfile">): boolean =>
  teacher.status === "pending_approval" && teacher.teacherProfile !== null;

export const REASON_MAX_LENGTH = 500;

/** As the API normalises it: CR/LF → LF, trimmed (contract §4.4). */
export const normalizeReason = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();

/** Characters as a person counts them (and as the API counts them). */
export const reasonLength = (raw: string): number => Array.from(normalizeReason(raw)).length;

const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;
/** Control characters except the line feed. */
const CONTROL = /(?!\n)\p{Cc}/u;

export type ReasonCheck = { ok: true; reason: string | null } | { ok: false; code: "too_long" | "invalid_format" };

/**
 * The same rules as the API (contract §4.4), checked before sending so the admin gets the answer at once. An empty
 * field is NOT an error: it means "no reason", and the request is sent without one. The UI never invents a reason.
 */
export function checkReason(raw: string): ReasonCheck {
  const value = normalizeReason(raw);
  if (value === "") return { ok: true, reason: null };
  if (Array.from(value).length > REASON_MAX_LENGTH) return { ok: false, code: "too_long" };
  if (CONTROL.test(value) || !ARABIC_LETTER.test(value)) return { ok: false, code: "invalid_format" };
  return { ok: true, reason: value };
}

// ----------------------------------------------------------------- errors

export type FailureKind =
  /** 409 TEACHER_STATUS_CONFLICT: decided meanwhile → tell the admin and reload from the server. */
  | "conflict"
  /** 409 TEACHER_PROFILE_MISSING → explain, reload. */
  | "profile_missing"
  | "not_found"
  | "validation"
  /** 401 / blocked account / not approved: the auth provider redirects or refreshes. */
  | "session"
  | "forbidden"
  /** 429 RATE_LIMITED (TA-D-12): too many admin requests in a short time. Never retried automatically. */
  | "rate_limited"
  | "network"
  | "generic";

export function classifyFailure(error: { code: ApiErrorCode }): FailureKind {
  switch (error.code) {
    case "TEACHER_STATUS_CONFLICT":
      return "conflict";
    case "TEACHER_PROFILE_MISSING":
      return "profile_missing";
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
    case "NETWORK_ERROR":
      return "network";
    default:
      return "generic";
  }
}

/** After these failures of a decision the page reloads the teacher from the server (never guesses the new state). */
export const reloadsAfter = (kind: FailureKind): boolean => kind === "conflict" || kind === "profile_missing" || kind === "not_found";

/** A failed LOAD (GET) may be retried by the admin; a failed decision is never retried automatically. */
export const offersRetry = (kind: FailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited";

/**
 * `details.retryAfterSeconds` of a `429`, if it is a sane whole number of seconds (1–3600); anything else is ignored,
 * so a malformed or hostile value can never reach the screen.
 */
export function retryAfterOf(error: { details?: unknown }): number | null {
  const value = (error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3600 ? value : null;
}

// ----------------------------------------------------------------- dates

const DATE = new Intl.DateTimeFormat("ar", { dateStyle: "long", calendar: "gregory", numberingSystem: "latn" });
const DATE_TIME = new Intl.DateTimeFormat("ar", {
  dateStyle: "long",
  timeStyle: "short",
  calendar: "gregory",
  numberingSystem: "latn",
});

export const formatDate = (iso: string): string => DATE.format(new Date(iso));
export const formatDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

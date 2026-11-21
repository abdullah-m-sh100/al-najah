import type { AccountStatus, ApiErrorCode } from "../auth/types";
import type { FailureKind } from "./teachers";
import type { AdminAuditEvent, StudentListStatus, StudentMembershipCounts, StudentMembershipStatus } from "./types";

/**
 * Student directory — pure decisions (no React, no network), so the unit tests load this file directly with Node. Keep its
 * imports type-only (the unit tests load it with plain Node, which resolves no extensionless runtime import). Values
 * follow the Sprint 4.5 contracts (04 §L–§N, 08 §3.1–§3.2).
 */

export const STUDENTS_ROUTE = "/admin/students";
export const STUDENT_DETAILS_ROUTE = "/admin/students/details";

/** The list filters the UI offers: the API's two statuses plus "all" (= no `status` parameter). */
export const STUDENT_FILTERS = ["all", "approved", "suspended"] as const;
export type StudentFilter = (typeof STUDENT_FILTERS)[number];

/** Contract 04 §L: 20 per page by default, 50 at most, pages 1–1000. The UI always asks for the default size. */
export const STUDENT_PAGE_SIZE = 20;
export const STUDENT_MAX_PAGE = 1000;

/** Contract 04 §L / 08 §3.1: `q` is 2–100 characters; the UI sends it 350 ms after the last keystroke. */
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;
export const SEARCH_DEBOUNCE_MS = 350;

export interface StudentListQuery {
  filter: StudentFilter;
  /** The trimmed search text ("" = no search). */
  q: string;
  page: number;
}

/** Characters as a person (and the API) counts them. */
export const textLength = (value: string): number => Array.from(value).length;

const isFilter = (value: string | null): value is StudentFilter =>
  value !== null && (STUDENT_FILTERS as readonly string[]).includes(value);

/** What the user typed, made safe to keep in the address bar: trimmed, one line, at most 100 characters. */
export function cleanSearchText(raw: string): string {
  const oneLine = raw.replace(/\p{Cc}+/gu, " ").trim();
  return Array.from(oneLine).slice(0, SEARCH_MAX_LENGTH).join("").trim();
}

/** Whether a search text may be SENT: empty means "no search", otherwise at least two characters. */
export const isSendableSearch = (q: string): boolean => q === "" || textLength(q) >= SEARCH_MIN_LENGTH;

/**
 * Reads `?status=&q=&page=` from the address bar. The URL is user input: anything unexpected falls back to the defaults,
 * and a search shorter than two characters is not kept (it would be refused by the API).
 */
export function parseStudentListParams(params: { get(name: string): string | null }): StudentListQuery {
  const status = params.get("status");
  const rawPage = params.get("page");
  const page = rawPage !== null && /^[1-9][0-9]{0,3}$/.test(rawPage) ? Number(rawPage) : 1;
  const q = cleanSearchText(params.get("q") ?? "");
  return {
    filter: isFilter(status) ? status : "all",
    q: isSendableSearch(q) ? q : "",
    page: page <= STUDENT_MAX_PAGE ? page : 1,
  };
}

/** The query string of a list view: defaults are left out (`/admin/students` = everyone, page 1). */
export function studentListSearch({ filter, q, page }: StudentListQuery): string {
  const parts: string[] = [];
  if (filter !== "all") parts.push(`status=${filter}`);
  if (q !== "") parts.push(`q=${encodeURIComponent(q)}`);
  if (page > 1) parts.push(`page=${page}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export const studentListHref = (query: StudentListQuery): string => `${STUDENTS_ROUTE}${studentListSearch(query)}`;

/** Changing the filter goes back to page 1 and keeps the search. */
export const filterHref = (filter: StudentFilter, q: string): string => studentListHref({ filter, q, page: 1 });

/** The identity of one request: when it changes, the previous answer is no longer shown. */
export const studentListKey = ({ filter, q, page }: StudentListQuery): string => `${filter}|${q}|${page}`;

/** The API path of a list view. "all" sends no `status`. */
export function studentListApiPath({ filter, q, page }: StudentListQuery): string {
  const parts: string[] = [];
  if (filter !== "all") parts.push(`status=${filter satisfies StudentListStatus}`);
  if (q !== "") parts.push(`q=${encodeURIComponent(q)}`);
  parts.push(`page=${page}`, `pageSize=${STUDENT_PAGE_SIZE}`);
  return `/admin/students?${parts.join("&")}`;
}

/** Contract 04 §0: a 24-character hexadecimal id. Anything else is not even sent to the API. */
export const isStudentId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

export const studentApiPath = (id: string): string => `/admin/students/${encodeURIComponent(id)}`;

export const MEMBERSHIP_FILTERS = ["all", "pending", "approved", "rejected", "removed"] as const;
export type MembershipFilter = (typeof MEMBERSHIP_FILTERS)[number];
export const MEMBERSHIP_PAGE_SIZE = 10;

export function studentMembershipsApiPath(id: string, filter: MembershipFilter, page: number): string {
  const parts: string[] = [];
  if (filter !== "all") parts.push(`status=${filter satisfies StudentMembershipStatus}`);
  parts.push(`page=${page}`, `pageSize=${MEMBERSHIP_PAGE_SIZE}`);
  return `${studentApiPath(id)}/memberships?${parts.join("&")}`;
}

/**
 * The details page link: `/admin/students/details?id=<id>`. `from` remembers the list view so "back" returns to it; it is
 * parsed again on arrival, so a crafted value can only ever produce a list URL.
 */
export function studentDetailsHref(id: string, from: StudentListQuery): string {
  const search = studentListSearch(from);
  return `${STUDENT_DETAILS_ROUTE}?id=${encodeURIComponent(id)}${search ? `&from=${encodeURIComponent(search.slice(1))}` : ""}`;
}

export function backToStudentsHref(rawFrom: string | null): string {
  if (rawFrom === null) return STUDENTS_ROUTE;
  return studentListHref(parseStudentListParams(new URLSearchParams(rawFrom)));
}

/** The statuses shown in a summary line, in a fixed order, only when above zero. */
export const MEMBERSHIP_ORDER: readonly StudentMembershipStatus[] = ["approved", "pending", "rejected", "removed"];

export function nonZeroMemberships(counts: StudentMembershipCounts): Array<{ status: StudentMembershipStatus; count: number }> {
  return MEMBERSHIP_ORDER.map((status) => ({ status, count: counts[status] })).filter((entry) => entry.count > 0);
}

export const totalMemberships = (counts: StudentMembershipCounts): number =>
  counts.pending + counts.approved + counts.rejected + counts.removed;

// ----------------------------------------------------------------- errors

export type StudentFailureKind = FailureKind | "unavailable";

/**
 * The same classification as the teacher screens (`classifyFailure` in `teachers.ts`), plus 503: the NAME search is not
 * ready yet while the list and the email search keep working.
 */
export function classifyStudentFailure(error: { code: ApiErrorCode }): StudentFailureKind {
  switch (error.code) {
    case "SERVICE_UNAVAILABLE":
      return "unavailable";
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

/** A failed LOAD may be retried by the admin. */
export const offersStudentRetry = (kind: StudentFailureKind): boolean =>
  kind === "network" || kind === "generic" || kind === "rate_limited" || kind === "unavailable";

/** Whether a search text is an email prefix (the API decides by the same "@" rule). */
export const isEmailSearch = (q: string): boolean => q.includes("@");

// ----------------------------------------------------------------- Sprint 4.5 P2: suspension, reactivation, account history

/** Which action the header offers (08 §3.2): suspend an active student, reactivate a suspended one, nothing otherwise. */
export function statusActionFor(status: AccountStatus): "suspend" | "reactivate" | null {
  if (status === "approved") return "suspend";
  if (status === "suspended") return "reactivate";
  return null;
}

/** The reason rule of the API (P2 §13.1): trimmed, CR/LF → LF, 1–500 characters, Arabic letters, no control character. */
export const STATUS_REASON_MAX_LENGTH = 500;
const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;

export const normalizeStatusReason = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const statusReasonLength = (raw: string): number => Array.from(normalizeStatusReason(raw)).length;

export type StatusReasonCheck = { ok: true; reason: string | null } | { ok: false; code: "required" | "too_long" | "invalid_format" };

function checkText(value: string): StatusReasonCheck {
  if (Array.from(value).length > STATUS_REASON_MAX_LENGTH) return { ok: false, code: "too_long" };
  if (CONTROL_EXCEPT_LF.test(value) || !ARABIC_LETTER.test(value)) return { ok: false, code: "invalid_format" };
  return { ok: true, reason: value };
}

/** The suspension reason is MANDATORY. */
export function checkSuspensionReason(raw: string): StatusReasonCheck {
  const value = normalizeStatusReason(raw);
  if (value === "") return { ok: false, code: "required" };
  return checkText(value);
}

/** The reactivation note is optional: empty = no note (`{}` is sent). */
export function checkReactivationNote(raw: string): StatusReasonCheck {
  const value = normalizeStatusReason(raw);
  if (value === "") return { ok: true, reason: null };
  return checkText(value);
}

/**
 * What a failed status action means for the screen (P2 §14.1):
 *   conflict      409: the status changed meanwhile → say so and show the server's record
 *   unavailable   503: the audit log is not ready → nothing changed
 *   ambiguous     network error or 500: the change MAY have happened → never retried, the record is read again
 *   not_found     404 → read again
 *   validation    400 → the field explains
 *   session       401 / blocked admin → the auth provider takes over
 *   forbidden / rate_limited / generic → explained in the dialog, the admin decides
 */
export type StatusActionFailure = "conflict" | "unavailable" | "ambiguous" | "not_found" | "validation" | "session" | "forbidden" | "rate_limited" | "generic";

export function classifyStatusActionFailure(error: { code: ApiErrorCode; status?: number }): StatusActionFailure {
  switch (error.code) {
    case "STUDENT_STATUS_CONFLICT":
      return "conflict";
    case "SERVICE_UNAVAILABLE":
      return "unavailable";
    case "NETWORK_ERROR":
    case "INTERNAL_SERVER_ERROR":
      return "ambiguous";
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
    default:
      return "generic";
  }
}

/** After these the dialog closes and the student is read again from the server (nothing is guessed locally). */
export const reloadsAfterStatusAction = (kind: StatusActionFailure): boolean => kind === "conflict" || kind === "ambiguous" || kind === "not_found";

/** The account history: 10 events per page, newest first (the API's order). */
export const AUDIT_PAGE_SIZE = 10;

export const studentAuditApiPath = (id: string, page: number): string =>
  `/admin/audit-log?targetType=student&targetId=${encodeURIComponent(id)}&page=${page}&pageSize=${AUDIT_PAGE_SIZE}`;

/** A reason written during a repair of the log (A-9): it is NOT the confirmed original reason and is labelled as such. */
export const isRepairReason = (event: Pick<AdminAuditEvent, "meta">): boolean =>
  event.meta.repaired === true && event.meta.reasonSource === "repair_request";

export const isRepairedEvent = (event: Pick<AdminAuditEvent, "meta">): boolean => event.meta.repaired === true;

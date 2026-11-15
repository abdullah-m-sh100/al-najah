import type { ApiErrorCode } from "../auth/types";
import type { MembershipStatus, StudentMembership } from "./types";

/**
 * Group memberships — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. Rules mirror the backend (`memberships.schemas.ts`, `group-code.ts`, contract §B, §P).
 */

export const MEMBERSHIP_ROUTES = {
  studentHome: "/student",
  teacherStudents: "/teacher/groups/students",
} as const;

export const MEMBERSHIP_PAGE_SIZE = 20;
export const MEMBERSHIP_STATUSES: readonly MembershipStatus[] = ["pending", "approved", "rejected", "removed"];
export const REJECTION_REASON_MAX = 500;

// Group-code input rules live in `../auth/validation.ts` (`checkGroupCode`), shared with the registration form.

// ----------------------------------------------------------------- paths

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);

export const studentMembershipsApiPath = (pageNumber: number): string =>
  `/student/memberships?page=${page(pageNumber)}&pageSize=${MEMBERSHIP_PAGE_SIZE}`;

export const teacherQueueApiPath = (groupId: string, status: MembershipStatus, pageNumber: number): string =>
  `/teacher/groups/${encodeURIComponent(groupId)}/memberships?status=${status}&page=${page(pageNumber)}&pageSize=${MEMBERSHIP_PAGE_SIZE}`;

export const membershipActionApiPath = (side: "student" | "teacher", id: string, action: "leave" | "approve" | "reject" | "remove"): string =>
  `/${side}/memberships/${encodeURIComponent(id)}/${action}`;

export const studentsHref = (groupId: string): string => `${MEMBERSHIP_ROUTES.teacherStudents}?id=${encodeURIComponent(groupId)}`;

export const isMembershipId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

/** `?status=` of the teacher's students page; anything unexpected is the pending queue. */
export function parseStatusTab(params: { get(name: string): string | null }): MembershipStatus {
  const raw = params.get("status");
  return (MEMBERSHIP_STATUSES as readonly string[]).includes(raw ?? "") ? (raw as MembershipStatus) : "pending";
}

// ----------------------------------------------------------------- rejection reason (OD-S3-12)

const ARABIC_LETTER = /(?=\p{L})\p{Script=Arabic}/u;
const REASON_FORBIDDEN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

export type ReasonCheck = { ok: true; reason: string | null } | { ok: false; error: "too_long" | "invalid_format" };

/** Optional; blank → no reason. ≤ 500 characters, Arabic letters, no control characters except a line feed. */
export function checkRejectionReason(raw: string): ReasonCheck {
  const value = raw.replace(/\r\n?/g, "\n").trim();
  if (value === "") return { ok: true, reason: null };
  if (Array.from(value).length > REJECTION_REASON_MAX) return { ok: false, error: "too_long" };
  if (REASON_FORBIDDEN.test(value) || !ARABIC_LETTER.test(value)) return { ok: false, error: "invalid_format" };
  return { ok: true, reason: value };
}

// ----------------------------------------------------------------- the student's list

export interface GroupedMemberships {
  approved: StudentMembership[];
  pending: StudentMembership[];
  rejected: StudentMembership[];
  removed: StudentMembership[];
}

export function groupByStatus(memberships: readonly StudentMembership[]): GroupedMemberships {
  const grouped: GroupedMemberships = { approved: [], pending: [], rejected: [], removed: [] };
  for (const membership of memberships) grouped[membership.status].push(membership);
  return grouped;
}

/** May the student send a new request for this membership now (rejected / left, cooldown over)? */
export function canRequestAgain(membership: Pick<StudentMembership, "reapplyAvailableAt">, now: Date = new Date()): boolean {
  return membership.reapplyAvailableAt !== null && Date.parse(membership.reapplyAvailableAt) <= now.getTime();
}

// ----------------------------------------------------------------- errors

export type MembershipFailureKind =
  | "invalid_code"
  | "validation"
  | "not_found"
  | "conflict"
  | "too_early"
  | "rejoin_not_allowed"
  | "profile_missing"
  | "capacity"
  | "session"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "network"
  | "generic";

export function classifyMembershipFailure(error: { code: ApiErrorCode }): MembershipFailureKind {
  switch (error.code) {
    case "INVALID_GROUP_CODE":
      return "invalid_code";
    case "VALIDATION_ERROR":
      return "validation";
    case "NOT_FOUND":
      return "not_found";
    case "MEMBERSHIP_STATUS_CONFLICT":
      return "conflict";
    case "MEMBERSHIP_REAPPLICATION_TOO_EARLY":
      return "too_early";
    case "MEMBERSHIP_REJOIN_NOT_ALLOWED":
      return "rejoin_not_allowed";
    case "STUDENT_PROFILE_MISSING":
      return "profile_missing";
    case "GROUP_CAPACITY_REACHED":
      return "capacity";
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
    case "NETWORK_ERROR":
      return "network";
    default:
      return "generic";
  }
}

/** A failed READ may be retried by the user (a button, never a loop). Writes are never retried automatically. */
export const offersReadRetry = (kind: MembershipFailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited";

/** A failed decision or leave whose list should be reloaded because the membership changed or vanished meanwhile. */
export const needsRefresh = (kind: MembershipFailureKind): boolean => kind === "conflict" || kind === "not_found" || kind === "capacity";

/** Contract §P.8. The server enforces it; the UI only shows it and avoids offering an approval that cannot succeed. */
export const GROUP_MAX_APPROVED = 200;

export const isGroupFull = (capacity: { approved: number; max: number }): boolean => capacity.approved >= capacity.max;

/** `details.retryAfterSeconds` (429 or too-early) when it is a sane whole number. */
export function retryAfterSecondsOf(error: { details?: unknown }): number | null {
  const value = (error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 7 * 24 * 3600 ? value : null;
}

/** "3 ساعات و5 دقائق" style wait, Western digits; for the too-early and rate-limit messages. */
export function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const unit = (n: number, one: string, two: string, few: string) => (n === 0 ? "" : n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${one}`);
  const h = unit(hours, "ساعة", "ساعتين", "ساعات");
  const m = unit(rest, "دقيقة", "دقيقتين", "دقائق");
  return h && m ? `${h} و${m}` : h || m;
}

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "long", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatMembershipDate = (iso: string): string => DATE_TIME.format(new Date(iso));

// ----------------------------------------------------------------- summaries (dashboard home, group details)

/**
 * One group's bounded summary request: page 1 of a status queue with a tiny page size. Only `pagination.total` (the
 * server's count for that status) and `capacity` (the server's approved count and limit) are used.
 */
export const queueSummaryApiPath = (groupId: string, status: MembershipStatus, pageSize = 1): string =>
  `/teacher/groups/${encodeURIComponent(groupId)}/memberships?status=${status}&page=1&pageSize=${Math.min(Math.max(Math.trunc(pageSize), 1), MEMBERSHIP_PAGE_SIZE)}`;

/** From this share of the limit a group is "almost full" (180 of 200). */
export const NEAR_FULL_RATIO = 0.9;
export type CapacityLevel = "open" | "near" | "full";

/** Always from the API's own capacity (approved memberships of the group), never from a loaded page of rows. */
export function capacityLevel(capacity: { approved: number; max: number }): CapacityLevel {
  if (capacity.approved >= capacity.max) return "full";
  if (capacity.approved >= Math.ceil(capacity.max * NEAR_FULL_RATIO)) return "near";
  return "open";
}

/** Percentage of the limit, clamped to 0–100 (for the bar only; the text always states the numbers). */
export const capacityPercent = (capacity: { approved: number; max: number }): number =>
  capacity.max > 0 ? Math.min(100, Math.max(0, Math.round((capacity.approved / capacity.max) * 100))) : 0;

/**
 * A total over ALL the teacher's groups, or `null` when it cannot be known exactly: only when every group was loaded
 * (`loaded === totalGroups`) and every per-group value is known. Never a sum over an incomplete page.
 */
export function completeSum(values: ReadonlyArray<number | null>, totalGroups: number): number | null {
  if (values.length !== totalGroups || values.some((v) => v === null)) return null;
  return (values as number[]).reduce((sum, v) => sum + v, 0);
}

/**
 * Per-status counts of the student's memberships — only when this response holds ALL of them (one page, every row
 * present). With several pages a count taken from page 1 would be wrong, so the caller shows no counts at all.
 */
export function completeCounts(
  memberships: readonly Pick<StudentMembership, "status">[],
  pagination: { total: number; totalPages: number },
): Record<MembershipStatus, number> | null {
  if (pagination.totalPages > 1 || memberships.length !== pagination.total) return null;
  const counts: Record<MembershipStatus, number> = { pending: 0, approved: 0, rejected: 0, removed: 0 };
  for (const membership of memberships) counts[membership.status] += 1;
  return counts;
}

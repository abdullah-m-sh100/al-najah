import type { ApiErrorCode } from "../auth/types";
import type { QaPost, QaThreadSummary } from "./types";

/**
 * Private Q&A — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports type-only.
 * The rules mirror the backend (`qa.schemas.ts`, contract §9); the server decides again in every case.
 */

export const QA_ROUTES = {
  teacherQa: "/teacher/groups/qa",
  teacherQaThread: "/teacher/groups/qa/thread",
  studentGroupQa: "/student/groups/qa",
  studentQaThread: "/student/qa/thread",
} as const;

export const QA_LIMITS = {
  title: { min: 3, max: 120 },
  body: { min: 1, max: 3000 },
  studentPostsPerHour: 20,
} as const;

export const QA_PAGE_SIZE = 20;
/** A thread view loads up to this many posts per page (the server's maximum). */
export const QA_POSTS_PAGE_SIZE = 50;

export const isQaId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

const q = (id: string) => encodeURIComponent(id);
export const teacherQaHref = (groupId: string) => `${QA_ROUTES.teacherQa}?id=${q(groupId)}`;
export const teacherQaThreadHref = (threadId: string) => `${QA_ROUTES.teacherQaThread}?id=${q(threadId)}`;
export const studentGroupQaHref = (groupId: string) => `${QA_ROUTES.studentGroupQa}?id=${q(groupId)}`;
export const studentQaThreadHref = (threadId: string) => `${QA_ROUTES.studentQaThread}?id=${q(threadId)}`;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
export const teacherThreadsApiPath = (groupId: string, p: number) => `/teacher/groups/${q(groupId)}/qa/threads?page=${page(p)}&pageSize=${QA_PAGE_SIZE}`;
export const studentThreadsApiPath = (groupId: string, p: number) => `/student/qa/threads?groupId=${q(groupId)}&page=${page(p)}&pageSize=${QA_PAGE_SIZE}`;
export const teacherThreadApiPath = (threadId: string, p: number) => `/teacher/qa/threads/${q(threadId)}?page=${page(p)}&pageSize=${QA_POSTS_PAGE_SIZE}`;
export const studentThreadApiPath = (threadId: string, p: number) => `/student/qa/threads/${q(threadId)}?page=${page(p)}&pageSize=${QA_POSTS_PAGE_SIZE}`;

// ----------------------------------------------------------------- text rules

export type QaFieldCode = "required" | "too_short" | "too_long" | "invalid_format";

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI = /[‪-‮⁦-⁩]/u;
export const normalizeLine = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizeBody = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const bodyLength = (raw: string): number => chars(normalizeBody(raw));

export function titleCode(raw: string): QaFieldCode | null {
  const value = normalizeLine(raw);
  if (value === "") return "required";
  if (chars(value) < QA_LIMITS.title.min) return "too_short";
  if (chars(value) > QA_LIMITS.title.max) return "too_long";
  if (CONTROL.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

export function bodyCode(raw: string): QaFieldCode | null {
  const value = normalizeBody(raw);
  if (value === "") return "required";
  if (chars(value) > QA_LIMITS.body.max) return "too_long";
  if (CONTROL_EXCEPT_LF.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

export type NewThreadCheck = { ok: true; title: string; body: string } | { ok: false; errors: Partial<Record<"title" | "body", QaFieldCode>> };

/** A new thread: a title and an opening text. The same rules the server applies. */
export function checkNewThread(rawTitle: string, rawBody: string): NewThreadCheck {
  const errors: Partial<Record<"title" | "body", QaFieldCode>> = {};
  const title = titleCode(rawTitle);
  if (title) errors.title = title;
  const body = bodyCode(rawBody);
  if (body) errors.body = body;
  if (errors.title || errors.body) return { ok: false, errors };
  return { ok: true, title: normalizeLine(rawTitle), body: normalizeBody(rawBody) };
}

export type PostCheck = { ok: true; body: string } | { ok: false; code: QaFieldCode };

export function checkPostBody(raw: string): PostCheck {
  const code = bodyCode(raw);
  return code ? { ok: false, code } : { ok: true, body: normalizeBody(raw) };
}

// ----------------------------------------------------------------- who may do what (the server decides again)

export type QaSide = "student" | "teacher";

/** Edit only the viewer's own live post; the teacher never edits a student's text. */
export const canEditPost = (post: Pick<QaPost, "mine" | "deleted">): boolean => post.mine && !post.deleted;

/** A student deletes their own posts; the owning teacher deletes any post (moderation). */
export const canDeletePost = (side: QaSide, post: Pick<QaPost, "mine" | "deleted">): boolean => !post.deleted && (side === "teacher" || post.mine);

/** A student deletes a thread they started; the owning teacher deletes any thread. */
export const canDeleteThread = (side: QaSide, thread: Pick<QaThreadSummary, "createdBy" | "deleted">): boolean => !thread.deleted && (side === "teacher" || thread.createdBy === "student");

/** Replies are possible in a live thread only (the server refuses a deleted one). */
export const canReply = (thread: Pick<QaThreadSummary, "deleted">): boolean => !thread.deleted;

/** Who removed a deleted post: its own author, or the teacher's moderation of a student's post. */
export const deletionBy = (post: Pick<QaPost, "authorRole" | "deletedBy">): "author" | "moderator" => (post.deletedBy === null || post.deletedBy === post.authorRole ? "author" : "moderator");

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatQaDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

// ----------------------------------------------------------------- errors

export type QaFailureKind = "not_found" | "validation" | "post_conflict" | "workspace" | "session" | "forbidden" | "rate_limited" | "unavailable" | "network" | "generic";

export function classifyQaFailure(error: { code: ApiErrorCode }): QaFailureKind {
  switch (error.code) {
    case "NOT_FOUND":
      return "not_found";
    case "VALIDATION_ERROR":
      return "validation";
    case "QA_POST_REVISION_CONFLICT":
      return "post_conflict";
    case "QA_WORKSPACE_UNSUPPORTED":
      return "workspace";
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

/** A failed READ may be retried by hand. Writes are never retried automatically. */
export const offersQaReadRetry = (kind: QaFailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited" || kind === "unavailable";

export function conflictRevision(error: { details?: unknown }): number | null {
  const value = (error.details as { revision?: unknown } | undefined)?.revision;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

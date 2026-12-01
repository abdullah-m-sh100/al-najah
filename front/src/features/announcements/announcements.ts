/**
 * Announcements — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. The rules mirror the backend (`announcement.schemas.ts`, contract §5); the server decides again.
 */

export const ANNOUNCEMENT_ROUTES = {
  teacherAnnouncements: "/teacher/groups/announcements",
  teacherAnnouncementNew: "/teacher/groups/announcements/new",
  teacherAnnouncementEdit: "/teacher/groups/announcements/edit",
  studentGroupAnnouncements: "/student/groups/announcements",
} as const;

export const ANNOUNCEMENT_LIMITS = {
  title: { min: 3, max: 120 },
  body: { min: 1, max: 5000 },
} as const;

export const isAnnouncementId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

const q = (id: string) => encodeURIComponent(id);
export const teacherAnnouncementsHref = (groupId: string) => `${ANNOUNCEMENT_ROUTES.teacherAnnouncements}?id=${q(groupId)}`;
export const teacherAnnouncementNewHref = (groupId: string) => `${ANNOUNCEMENT_ROUTES.teacherAnnouncementNew}?id=${q(groupId)}`;
export const teacherAnnouncementEditHref = (id: string) => `${ANNOUNCEMENT_ROUTES.teacherAnnouncementEdit}?id=${q(id)}`;
export const studentGroupAnnouncementsHref = (groupId: string) => `${ANNOUNCEMENT_ROUTES.studentGroupAnnouncements}?id=${q(groupId)}`;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
export const teacherAnnouncementsApiPath = (groupId: string, p = 1) => `/teacher/groups/${q(groupId)}/announcements?page=${page(p)}`;
export const teacherAnnouncementApiPath = (id: string) => `/teacher/announcements/${q(id)}`;
export const studentAnnouncementsApiPath = (groupId: string, p = 1) => `/student/groups/${q(groupId)}/announcements?page=${page(p)}`;
export const studentAnnouncementApiPath = (id: string) => `/student/announcements/${q(id)}`;

// ----------------------------------------------------------------- the teacher's form

export type AnnouncementFieldCode = "required" | "too_short" | "too_long" | "invalid_format";

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI = /[\u202A-\u202E\u2066-\u2069]/u;

export const normalizeTitle = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizeBody = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const titleLength = (raw: string): number => chars(normalizeTitle(raw));
export const bodyLength = (raw: string): number => chars(normalizeBody(raw));

function codeOf(value: string, limits: { min: number; max: number }, forbidden: RegExp): AnnouncementFieldCode | null {
  if (value === "") return "required";
  if (chars(value) < limits.min) return "too_short";
  if (chars(value) > limits.max) return "too_long";
  if (forbidden.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

export type AnnouncementCheck =
  | { ok: true; title: string; body: string }
  | { ok: false; errors: Partial<Record<"title" | "body", AnnouncementFieldCode>> };

/** The same rules the server applies, on the same normalised text. */
export function checkAnnouncement(rawTitle: string, rawBody: string): AnnouncementCheck {
  const title = normalizeTitle(rawTitle);
  const body = normalizeBody(rawBody);
  const titleError = codeOf(title, ANNOUNCEMENT_LIMITS.title, CONTROL);
  const bodyError = codeOf(body, ANNOUNCEMENT_LIMITS.body, CONTROL_EXCEPT_LF);
  if (titleError || bodyError) {
    return { ok: false, errors: { ...(titleError ? { title: titleError } : {}), ...(bodyError ? { body: bodyError } : {}) } };
  }
  return { ok: true, title, body };
}

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatAnnouncementDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

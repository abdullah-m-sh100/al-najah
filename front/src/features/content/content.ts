import type { ApiErrorCode } from "../auth/types";
import type { VideoProvider } from "./types";

/**
 * Educational content — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. The rules mirror the backend (`content.schemas.ts`, `video-links.ts`, contract §7–§9); the server decides
 * again in every case.
 */

export const CONTENT_ROUTES = {
  teacherLessons: "/teacher/groups/lessons",
  teacherLessonNew: "/teacher/groups/lessons/new",
  teacherLessonEdit: "/teacher/groups/lessons/edit",
  studentGroupContent: "/student/groups/content",
  studentLesson: "/student/lessons/view",
} as const;

export const CONTENT_LIMITS = {
  lessonTitle: { min: 3, max: 120 },
  lessonDescription: { max: 3000 },
  attachmentTitle: { min: 1, max: 120 },
  pdfMaxBytes: 20 * 1024 * 1024,
  attachmentsPerLesson: 10,
  lessonsPerGroup: 300,
} as const;

export const CONTENT_PAGE_SIZE = 20;

const isId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);
export const isContentId = isId;

const q = (id: string) => encodeURIComponent(id);
export const teacherLessonsHref = (groupId: string) => `${CONTENT_ROUTES.teacherLessons}?id=${q(groupId)}`;
export const teacherLessonNewHref = (groupId: string) => `${CONTENT_ROUTES.teacherLessonNew}?groupId=${q(groupId)}`;
export const teacherLessonEditHref = (lessonId: string) => `${CONTENT_ROUTES.teacherLessonEdit}?id=${q(lessonId)}`;
export const studentGroupContentHref = (groupId: string) => `${CONTENT_ROUTES.studentGroupContent}?id=${q(groupId)}`;
export const studentLessonHref = (lessonId: string) => `${CONTENT_ROUTES.studentLesson}?id=${q(lessonId)}`;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
export const teacherLessonsApiPath = (groupId: string, p: number) => `/teacher/groups/${q(groupId)}/lessons?page=${page(p)}&pageSize=${CONTENT_PAGE_SIZE}`;
export const studentLessonsApiPath = (groupId: string, p: number) => `/student/groups/${q(groupId)}/lessons?page=${page(p)}&pageSize=${CONTENT_PAGE_SIZE}`;
export const uploadApiPath = (lessonId: string, title: string, fileName: string) =>
  `/content-uploads/lessons/${q(lessonId)}/pdf?title=${encodeURIComponent(title)}&filename=${encodeURIComponent(fileName)}`;
/** The authorised file endpoint (same-site cookie session); never a public or long-lived URL. */
export const fileApiPath = (side: "teacher" | "student", attachmentId: string, download: boolean) =>
  `/${side}/attachments/${q(attachmentId)}/file${download ? "?download=1" : ""}`;

// ----------------------------------------------------------------- form rules

export type ContentFieldCode = "required" | "too_short" | "too_long" | "invalid_format";

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI = /[‪-‮⁦-⁩]/u;

export const normalizeLine = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizeDescription = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const descriptionLength = (raw: string): number => chars(normalizeDescription(raw));

function checkLine(raw: string, min: number, max: number): ContentFieldCode | null {
  const value = normalizeLine(raw);
  if (value === "") return "required";
  if (chars(value) < min) return "too_short";
  if (chars(value) > max) return "too_long";
  if (CONTROL.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

export type LessonFormCheck =
  | { ok: true; body: { title: string; description: string | null } }
  | { ok: false; errors: Partial<Record<"title" | "description", ContentFieldCode>> };

export function checkLessonForm(rawTitle: string, rawDescription: string): LessonFormCheck {
  const errors: Partial<Record<"title" | "description", ContentFieldCode>> = {};
  const title = checkLine(rawTitle, CONTENT_LIMITS.lessonTitle.min, CONTENT_LIMITS.lessonTitle.max);
  if (title) errors.title = title;
  const description = normalizeDescription(rawDescription);
  if (chars(description) > CONTENT_LIMITS.lessonDescription.max) errors.description = "too_long";
  else if (CONTROL_EXCEPT_LF.test(description) || BIDI.test(description)) errors.description = "invalid_format";
  if (errors.title || errors.description) return { ok: false, errors };
  return { ok: true, body: { title: normalizeLine(rawTitle), description: description === "" ? null : description } };
}

export const checkAttachmentTitle = (raw: string): ContentFieldCode | null =>
  checkLine(raw, CONTENT_LIMITS.attachmentTitle.min, CONTENT_LIMITS.attachmentTitle.max);

// ----------------------------------------------------------------- video links (mirror of the server's allow-list)

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^[0-9]{6,12}$/;
const VIMEO_HASH = /^[0-9a-f]{6,20}$/;
const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);

/** The provider of a link the server will accept, or `null`. A preview only: the server parses again. */
export function videoProviderOf(raw: string): VideoProvider | null {
  const text = raw.trim();
  if (text === "" || text.length > 500 || /[\s<>"'`]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);
  if (host === "youtu.be") return parts.length === 1 && YT_ID.test(parts[0] ?? "") ? "youtube" : null;
  if (YT_HOSTS.has(host)) {
    const id = parts.length === 1 && parts[0] === "watch" ? url.searchParams.get("v") : parts.length === 2 && ["embed", "shorts", "live"].includes(parts[0] ?? "") ? parts[1] : null;
    return id && YT_ID.test(id) ? "youtube" : null;
  }
  if (VIMEO_HOSTS.has(host)) {
    const player = host === "player.vimeo.com";
    if (player ? parts.length !== 2 || parts[0] !== "video" : parts.length < 1 || parts.length > 2) return null;
    const id = player ? parts[1] : parts[0];
    const hash = player ? url.searchParams.get("h") : (parts[1] ?? null);
    if (!id || !VIMEO_ID.test(id) || (hash !== null && !VIMEO_HASH.test(hash))) return null;
    return "vimeo";
  }
  return null;
}

// ----------------------------------------------------------------- PDF files

export type PdfCheck = "ok" | "empty" | "too_large" | "not_pdf";

/** Name, declared type and size; the caller also checks the first bytes with {@link hasPdfSignature}. */
export function checkPdfFile(file: { name: string; size: number; type: string }): PdfCheck {
  if (file.size === 0) return "empty";
  if (file.size > CONTENT_LIMITS.pdfMaxBytes) return "too_large";
  const pdfType = file.type === "" || file.type === "application/pdf";
  if (!/\.pdf$/i.test(file.name) || !pdfType) return "not_pdf";
  return "ok";
}

/** `%PDF-` — the server checks it again, together with the end-of-file marker. */
export const hasPdfSignature = (bytes: ArrayLike<number>): boolean =>
  bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;

/** "12.4 ميغابايت" / "850 كيلوبايت" (Western digits). */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} ميغابايت`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} كيلوبايت`;
  return `${bytes} بايت`;
}

export const progressPercent = (loaded: number, total: number): number => (total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0);

// ----------------------------------------------------------------- errors

export type ContentFailureKind =
  | "not_found"
  | "validation"
  | "revision_conflict"
  | "status_conflict"
  | "order_conflict"
  | "lesson_limit"
  | "attachment_limit"
  | "video_invalid"
  | "too_large"
  | "invalid_type"
  | "invalid_file"
  | "duplicate"
  | "incomplete"
  | "session"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "network"
  | "generic";

export function classifyContentFailure(error: { code: ApiErrorCode }): ContentFailureKind {
  switch (error.code) {
    case "NOT_FOUND":
      return "not_found";
    case "VALIDATION_ERROR":
      return "validation";
    case "LESSON_REVISION_CONFLICT":
      return "revision_conflict";
    case "LESSON_STATUS_CONFLICT":
      return "status_conflict";
    case "LESSON_ORDER_CONFLICT":
      return "order_conflict";
    case "LESSON_LIMIT_REACHED":
      return "lesson_limit";
    case "ATTACHMENT_LIMIT_REACHED":
      return "attachment_limit";
    case "VIDEO_LINK_INVALID":
      return "video_invalid";
    case "ATTACHMENT_TOO_LARGE":
    case "PAYLOAD_TOO_LARGE":
      return "too_large";
    case "ATTACHMENT_INVALID_TYPE":
    case "UNSUPPORTED_MEDIA_TYPE":
      return "invalid_type";
    case "ATTACHMENT_INVALID_FILE":
      return "invalid_file";
    case "ATTACHMENT_DUPLICATE":
      return "duplicate";
    case "UPLOAD_INCOMPLETE":
      return "incomplete";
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
export const offersReadRetry = (kind: ContentFailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited";

/** The current revision a `LESSON_REVISION_CONFLICT` reports, when sane. */
export function conflictRevision(error: { details?: unknown }): number | null {
  const value = (error.details as { revision?: unknown } | undefined)?.revision;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

const DATE = new Intl.DateTimeFormat("ar", { dateStyle: "long", calendar: "gregory", numberingSystem: "latn" });
export const formatContentDate = (iso: string): string => DATE.format(new Date(iso));

/** A short, plain-text preview of a description (never HTML). */
export function previewText(text: string | null, max = 140): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  const list = Array.from(flat);
  return list.length > max ? `${list.slice(0, max).join("")}…` : flat;
}

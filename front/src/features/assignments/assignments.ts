import type { ApiErrorCode } from "../auth/types";
import type { AssignmentBody, GradeBody, StudentAssignmentSummary, SubmissionMode } from "./types";

/**
 * Assignments — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. The rules mirror the backend (`assignment.schemas.ts`, `assignment-rules.ts`, contract §6–§8); the server
 * decides again in every case and its answer always wins. The deadline shown is INFORMATIONAL: the server clock decides.
 */

export const ASSIGNMENT_ROUTES = {
  teacherAssignments: "/teacher/groups/assignments",
  teacherAssignmentNew: "/teacher/groups/assignments/new",
  teacherAssignmentEdit: "/teacher/groups/assignments/edit",
  teacherAssignmentResults: "/teacher/groups/assignments/results",
  studentGroupAssignments: "/student/groups/assignments",
  studentAssignment: "/student/assignments/view",
} as const;

export const ASSIGNMENT_LIMITS = {
  title: { min: 3, max: 120 },
  instructions: { max: 5000 },
  submissionText: { max: 10000 },
  feedback: { max: 2000 },
  maxScore: { min: 1, max: 100, default: 100 },
  pdfMaxBytes: 20 * 1024 * 1024,
} as const;

export const ASSIGNMENT_PAGE_SIZE = 20;

export const isAssignmentId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

const q = (id: string) => encodeURIComponent(id);
export const teacherAssignmentsHref = (groupId: string) => `${ASSIGNMENT_ROUTES.teacherAssignments}?id=${q(groupId)}`;
export const teacherAssignmentNewHref = (groupId: string) => `${ASSIGNMENT_ROUTES.teacherAssignmentNew}?groupId=${q(groupId)}`;
export const teacherAssignmentEditHref = (id: string) => `${ASSIGNMENT_ROUTES.teacherAssignmentEdit}?id=${q(id)}`;
export const teacherAssignmentResultsHref = (id: string) => `${ASSIGNMENT_ROUTES.teacherAssignmentResults}?id=${q(id)}`;
export const studentGroupAssignmentsHref = (groupId: string) => `${ASSIGNMENT_ROUTES.studentGroupAssignments}?id=${q(groupId)}`;
export const studentAssignmentHref = (id: string) => `${ASSIGNMENT_ROUTES.studentAssignment}?id=${q(id)}`;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
export const teacherAssignmentsApiPath = (groupId: string, p: number) => `/teacher/groups/${q(groupId)}/assignments?page=${page(p)}&pageSize=${ASSIGNMENT_PAGE_SIZE}`;
export const teacherSubmissionsApiPath = (assignmentId: string, p: number) => `/teacher/assignments/${q(assignmentId)}/submissions?page=${page(p)}&pageSize=${ASSIGNMENT_PAGE_SIZE}`;
export const studentAssignmentsApiPath = (groupId: string, p: number) => `/student/assignments?groupId=${q(groupId)}&page=${page(p)}&pageSize=${ASSIGNMENT_PAGE_SIZE}`;
/** The authorised file endpoints (cookie session, same-site); never a public or long-lived URL. */
export const teacherSubmissionFilePath = (assignmentId: string, submissionId: string, download: boolean) =>
  `/teacher/assignments/${q(assignmentId)}/submissions/${q(submissionId)}/file${download ? "?download=1" : ""}`;
export const studentSubmissionFilePath = (assignmentId: string, download: boolean) => `/student/assignments/${q(assignmentId)}/submission/file${download ? "?download=1" : ""}`;
export const submissionUploadPath = (assignmentId: string, revision: number, fileName: string) =>
  `/submission-uploads/assignments/${q(assignmentId)}/pdf?revision=${Number.isSafeInteger(revision) && revision >= 0 ? revision : 0}&filename=${encodeURIComponent(fileName)}`;

// ----------------------------------------------------------------- dates (UTC on the wire, local in the form)

const pad = (n: number) => String(n).padStart(2, "0");

/** An ISO instant → the `datetime-local` text of the browser's time zone. */
export function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` text → an ISO-8601 UTC instant ("Z"), or `null` when empty or not a real date. */
export function localInputToIso(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== mi) return null;
  return date.toISOString();
}

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatAssignmentDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

// ----------------------------------------------------------------- text rules

export type AssignmentFieldCode = "required" | "too_short" | "too_long" | "invalid_format" | "out_of_range" | "invalid_type";

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI = /[‪-‮⁦-⁩]/u;
export const normalizeLine = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizeText = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const textLength = (raw: string): number => chars(normalizeText(raw));

function lineCode(raw: string, min: number, max: number): AssignmentFieldCode | null {
  const value = normalizeLine(raw);
  if (value === "") return "required";
  if (chars(value) < min) return "too_short";
  if (chars(value) > max) return "too_long";
  if (CONTROL.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

function blockCode(raw: string, max: number): AssignmentFieldCode | null {
  const value = normalizeText(raw);
  if (value === "") return null;
  if (chars(value) > max) return "too_long";
  if (CONTROL_EXCEPT_LF.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

// ----------------------------------------------------------------- the teacher's assignment form

export interface AssignmentDraft {
  title: string;
  instructions: string;
  submissionMode: SubmissionMode;
  /** An integer 1–100 as typed. */
  maxScore: string;
  /** A `datetime-local` value or "". */
  dueAt: string;
}

export const emptyAssignmentDraft = (): AssignmentDraft => ({ title: "", instructions: "", submissionMode: "text", maxScore: String(ASSIGNMENT_LIMITS.maxScore.default), dueAt: "" });

export const draftFromAssignment = (a: { title: string; instructions: string | null; submissionMode: SubmissionMode; maxScore: number; dueAt: string | null }): AssignmentDraft => ({
  title: a.title,
  instructions: a.instructions ?? "",
  submissionMode: a.submissionMode,
  maxScore: String(a.maxScore),
  dueAt: isoToLocalInput(a.dueAt),
});

export type AssignmentDraftCheck = { ok: true; body: AssignmentBody } | { ok: false; errors: Record<string, AssignmentFieldCode> };

/** The same rules the server applies. Error keys: `title`, `instructions`, `maxScore`, `dueAt`. */
export function checkAssignmentDraft(draft: AssignmentDraft): AssignmentDraftCheck {
  const errors: Record<string, AssignmentFieldCode> = {};
  const title = lineCode(draft.title, ASSIGNMENT_LIMITS.title.min, ASSIGNMENT_LIMITS.title.max);
  if (title) errors.title = title;
  const instructions = blockCode(draft.instructions, ASSIGNMENT_LIMITS.instructions.max);
  if (instructions) errors.instructions = instructions;
  const raw = draft.maxScore.trim();
  const maxScore = Number(raw);
  if (raw === "") errors.maxScore = "required";
  else if (!/^\d{1,4}$/.test(raw) || !Number.isSafeInteger(maxScore)) errors.maxScore = "invalid_type";
  else if (maxScore < ASSIGNMENT_LIMITS.maxScore.min || maxScore > ASSIGNMENT_LIMITS.maxScore.max) errors.maxScore = "out_of_range";
  const dueAt = draft.dueAt.trim() === "" ? null : localInputToIso(draft.dueAt);
  if (draft.dueAt.trim() !== "" && dueAt === null) errors.dueAt = "invalid_format";
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, body: { title: normalizeLine(draft.title), instructions: normalizeText(draft.instructions) === "" ? null : normalizeText(draft.instructions), submissionMode: draft.submissionMode, maxScore, dueAt } };
}

const FIELD_CODES: readonly string[] = ["required", "too_short", "too_long", "invalid_format", "out_of_range", "invalid_type"];

/** A server `VALIDATION_ERROR` as the form's `{ key → code }` (unknown server codes read as an invalid format). */
export function errorsFromIssues(issues: ReadonlyArray<{ path: string; code: string }>): Record<string, AssignmentFieldCode> {
  const result: Record<string, AssignmentFieldCode> = {};
  for (const issue of issues) if (!(issue.path in result)) result[issue.path] = FIELD_CODES.includes(issue.code) ? (issue.code as AssignmentFieldCode) : "invalid_format";
  return result;
}

// ----------------------------------------------------------------- the student's submission

export const modeAllowsText = (mode: SubmissionMode): boolean => mode === "text" || mode === "text_or_pdf";
export const modeAllowsPdf = (mode: SubmissionMode): boolean => mode === "pdf" || mode === "text_or_pdf";

export type SubmissionTextCheck = { ok: true; text: string | null } | { ok: false; code: AssignmentFieldCode | "missing_component" };

/**
 * The text component before it is sent. A blank text is `null`: allowed only where a PDF will exist (the server decides
 * with the stored record; this only avoids an obviously empty request).
 */
export function checkSubmissionText(raw: string, mode: SubmissionMode, hasFile: boolean): SubmissionTextCheck {
  const bad = blockCode(raw, ASSIGNMENT_LIMITS.submissionText.max);
  if (bad) return { ok: false, code: bad };
  const text = normalizeText(raw) === "" ? null : normalizeText(raw);
  if (text === null && (mode === "text" || !hasFile)) return { ok: false, code: "missing_component" };
  return { ok: true, text };
}

export type PdfCheck = "ok" | "empty" | "too_large" | "not_pdf";

/** Name, declared type and size; the caller also checks the first bytes with {@link hasPdfSignature}. */
export function checkPdfFile(file: { name: string; size: number; type: string }): PdfCheck {
  if (file.size === 0) return "empty";
  if (file.size > ASSIGNMENT_LIMITS.pdfMaxBytes) return "too_large";
  const pdfType = file.type === "" || file.type === "application/pdf";
  if (!/\.pdf$/i.test(file.name) || !pdfType) return "not_pdf";
  return "ok";
}

/** `%PDF-` — the server checks it again, together with the end-of-file marker. */
export const hasPdfSignature = (bytes: ArrayLike<number>): boolean => bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d;

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} ميغابايت`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} كيلوبايت`;
  return `${bytes} بايت`;
}

export const progressPercent = (loaded: number, total: number): number => (total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0);

export type StudentAssignmentStatus = "open" | "closed" | "submitted" | "graded";

/** Where the student stands, by the server's own flags (`closed` is the server clock's verdict). */
export function studentAssignmentStatus(a: Pick<StudentAssignmentSummary, "closed" | "submission">): StudentAssignmentStatus {
  if (a.submission?.status === "graded") return "graded";
  if (a.submission) return "submitted";
  return a.closed ? "closed" : "open";
}

/** A replacement is offered only while the server would accept it: ungraded and not closed. */
export const canReplace = (a: { closed: boolean; submission: { status: string } | null }): boolean => a.submission !== null && a.submission.status === "submitted" && !a.closed;
export const canSubmit = (a: { closed: boolean; submission: unknown }): boolean => a.submission === null && !a.closed;

export const percentLabel = (percent: number): string => `${percent}%`;

// ----------------------------------------------------------------- the teacher's grade form

export type GradeFormCheck = { ok: true; body: GradeBody } | { ok: false; errors: Record<string, AssignmentFieldCode> };

/** `score` must be a whole number 0…maxScore; the feedback is optional ≤ 2000. */
export function checkGradeForm(input: { scoreText: string; feedback: string; maxScore: number; revision: number; gradeRevision: number }): GradeFormCheck {
  const errors: Record<string, AssignmentFieldCode> = {};
  const raw = input.scoreText.trim();
  const score = Number(raw);
  if (raw === "") errors.score = "required";
  else if (!/^\d{1,4}$/.test(raw) || !Number.isSafeInteger(score)) errors.score = "invalid_type";
  else if (score < 0 || score > input.maxScore) errors.score = "out_of_range";
  const feedback = blockCode(input.feedback, ASSIGNMENT_LIMITS.feedback.max);
  if (feedback) errors.feedback = feedback;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const text = normalizeText(input.feedback);
  return { ok: true, body: { revision: input.revision, gradeRevision: input.gradeRevision, score, feedback: text === "" ? null : text } };
}

// ----------------------------------------------------------------- errors

export type AssignmentFailureKind =
  | "not_found"
  | "validation"
  | "revision_conflict"
  | "status_conflict"
  | "locked"
  | "workspace"
  | "closed"
  | "submission_conflict"
  | "graded"
  | "invalid"
  | "grade_conflict"
  | "file_too_large"
  | "file_invalid_type"
  | "file_invalid"
  | "upload_incomplete"
  | "session"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "network"
  | "generic";

export function classifyAssignmentFailure(error: { code: ApiErrorCode }): AssignmentFailureKind {
  switch (error.code) {
    case "NOT_FOUND":
      return "not_found";
    case "VALIDATION_ERROR":
      return "validation";
    case "ASSIGNMENT_REVISION_CONFLICT":
      return "revision_conflict";
    case "ASSIGNMENT_STATUS_CONFLICT":
      return "status_conflict";
    case "ASSIGNMENT_LOCKED":
      return "locked";
    case "ASSIGNMENT_WORKSPACE_UNSUPPORTED":
      return "workspace";
    case "ASSIGNMENT_CLOSED":
      return "closed";
    case "SUBMISSION_REVISION_CONFLICT":
      return "submission_conflict";
    case "SUBMISSION_GRADED":
      return "graded";
    case "SUBMISSION_INVALID":
      return "invalid";
    case "GRADE_REVISION_CONFLICT":
      return "grade_conflict";
    case "SUBMISSION_FILE_TOO_LARGE":
    case "PAYLOAD_TOO_LARGE":
      return "file_too_large";
    case "SUBMISSION_FILE_INVALID_TYPE":
    case "UNSUPPORTED_MEDIA_TYPE":
      return "file_invalid_type";
    case "SUBMISSION_FILE_INVALID":
      return "file_invalid";
    case "SUBMISSION_UPLOAD_INCOMPLETE":
      return "upload_incomplete";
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

/** The revision a conflict reports, when sane (`revision` or `gradeRevision`). */
export function conflictRevision(error: { details?: unknown }, key: "revision" | "gradeRevision" = "revision"): number | null {
  const value = (error.details as Record<string, unknown> | undefined)?.[key];
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

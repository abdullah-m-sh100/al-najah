import type { ApiErrorCode } from "../auth/types";
import type { AttemptPayload, QuestionBody, QuestionType, QuizBody, ResultRelease, StudentQuizSummary, TeacherQuiz } from "./types";

/**
 * Online quizzes — pure decisions (no React, no network), loaded directly by the Node unit tests: keep the imports
 * type-only. The rules mirror the backend (`quiz.schemas.ts`, `quiz-rules.ts`, contract §5–§9); the server decides again
 * in every case and its answer always wins. The timer here is INFORMATIONAL: the server owns the deadline.
 */

export const QUIZ_ROUTES = {
  teacherQuizzes: "/teacher/groups/quizzes",
  teacherQuizNew: "/teacher/groups/quizzes/new",
  teacherQuizEdit: "/teacher/groups/quizzes/edit",
  teacherQuizResults: "/teacher/groups/quizzes/results",
  studentGroupQuizzes: "/student/groups/quizzes",
  studentQuiz: "/student/quizzes/view",
  studentQuizTake: "/student/quizzes/take",
  studentQuizResult: "/student/quizzes/result",
} as const;

export const QUIZ_LIMITS = {
  title: { min: 3, max: 120 },
  description: { max: 3000 },
  questionsPerQuiz: 50,
  questionText: { min: 1, max: 1000 },
  optionText: { min: 1, max: 300 },
  mcqOptions: { min: 2, max: 6 },
  points: { min: 1, max: 100, default: 1 },
  durationMinutes: { min: 1, max: 600 },
} as const;

export const QUIZ_PAGE_SIZE = 20;
/** Autosave waits this long after the last change before sending (one request at a time). */
export const AUTOSAVE_DELAY_MS = 800;

export const isQuizId = (id: string): boolean => /^[0-9a-fA-F]{24}$/.test(id);

const q = (id: string) => encodeURIComponent(id);
export const teacherQuizzesHref = (groupId: string) => `${QUIZ_ROUTES.teacherQuizzes}?id=${q(groupId)}`;
export const teacherQuizNewHref = (groupId: string) => `${QUIZ_ROUTES.teacherQuizNew}?groupId=${q(groupId)}`;
export const teacherQuizEditHref = (quizId: string) => `${QUIZ_ROUTES.teacherQuizEdit}?id=${q(quizId)}`;
export const teacherQuizResultsHref = (quizId: string) => `${QUIZ_ROUTES.teacherQuizResults}?id=${q(quizId)}`;
export const studentGroupQuizzesHref = (groupId: string) => `${QUIZ_ROUTES.studentGroupQuizzes}?id=${q(groupId)}`;
export const studentQuizHref = (quizId: string) => `${QUIZ_ROUTES.studentQuiz}?id=${q(quizId)}`;
export const studentQuizTakeHref = (quizId: string) => `${QUIZ_ROUTES.studentQuizTake}?id=${q(quizId)}`;
export const studentQuizResultHref = (quizId: string) => `${QUIZ_ROUTES.studentQuizResult}?id=${q(quizId)}`;

const page = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 1);
export const teacherQuizzesApiPath = (groupId: string, p: number) => `/teacher/groups/${q(groupId)}/quizzes?page=${page(p)}&pageSize=${QUIZ_PAGE_SIZE}`;
export const teacherAttemptsApiPath = (quizId: string, p: number) => `/teacher/quizzes/${q(quizId)}/attempts?page=${page(p)}&pageSize=${QUIZ_PAGE_SIZE}`;
export const studentQuizzesApiPath = (groupId: string, p: number) => `/student/quizzes?groupId=${q(groupId)}&page=${page(p)}&pageSize=${QUIZ_PAGE_SIZE}`;

// ----------------------------------------------------------------- the teacher's form

export type QuizFieldCode = "required" | "too_short" | "too_long" | "invalid_format" | "out_of_range" | "too_few_items" | "too_many_items" | "invalid_type";

export interface QuestionDraft {
  key: string;
  type: QuestionType;
  text: string;
  options: string[];
  correctIndex: number;
  correct: boolean;
  points: string;
}

export interface QuizDraft {
  title: string;
  description: string;
  /** `datetime-local` values (the browser's local time) or "". */
  opensAt: string;
  closesAt: string;
  durationMinutes: string;
  resultRelease: ResultRelease;
  questions: QuestionDraft[];
}

let keySeq = 0;
const nextKey = (): string => {
  keySeq += 1;
  return `q${keySeq}`;
};

export function newQuestionDraft(type: QuestionType): QuestionDraft {
  return { key: nextKey(), type, text: "", options: type === "mcq" ? ["", ""] : [], correctIndex: 0, correct: true, points: String(QUIZ_LIMITS.points.default) };
}

export const emptyDraft = (): QuizDraft => ({ title: "", description: "", opensAt: "", closesAt: "", durationMinutes: "", resultRelease: "immediate", questions: [] });

const pad = (n: number) => String(n).padStart(2, "0");

/** An ISO instant → the `datetime-local` text of the browser's time zone (no seconds). */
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
  // `new Date` rolls an impossible date (31 Feb) over: refuse it instead of silently moving it.
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d || date.getHours() !== h || date.getMinutes() !== mi) return null;
  return date.toISOString();
}

export function draftFromQuiz(quiz: TeacherQuiz): QuizDraft {
  return {
    title: quiz.title,
    description: quiz.description ?? "",
    opensAt: isoToLocalInput(quiz.opensAt),
    closesAt: isoToLocalInput(quiz.closesAt),
    durationMinutes: quiz.durationMinutes === null ? "" : String(quiz.durationMinutes),
    resultRelease: quiz.resultRelease,
    questions: quiz.questions.map((question) => {
      if (question.type === "true_false") {
        return { key: nextKey(), type: "true_false", text: question.text, options: [], correctIndex: 0, correct: question.correctOptionId === question.options[0]?.id, points: String(question.points) };
      }
      return {
        key: nextKey(),
        type: "mcq",
        text: question.text,
        options: question.options.map((o) => o.text),
        correctIndex: Math.max(0, question.options.findIndex((o) => o.id === question.correctOptionId)),
        correct: true,
        points: String(question.points),
      };
    }),
  };
}

const chars = (value: string): number => Array.from(value).length;
const CONTROL = /\p{Cc}/u;
const CONTROL_EXCEPT_LF = /(?!\n)\p{Cc}/u;
const BIDI = /[‪-‮⁦-⁩]/u;
export const normalizeLine = (raw: string): string => raw.trim().replace(/\s+/g, " ");
export const normalizeText = (raw: string): string => raw.replace(/\r\n?/g, "\n").trim();
export const textLength = (raw: string): number => chars(normalizeText(raw));

function lineCode(raw: string, min: number, max: number): QuizFieldCode | null {
  const value = normalizeLine(raw);
  if (value === "") return "required";
  if (chars(value) < min) return "too_short";
  if (chars(value) > max) return "too_long";
  if (CONTROL.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

function blockCode(raw: string, min: number, max: number): QuizFieldCode | null {
  const value = normalizeText(raw);
  if (value === "") return min > 0 ? "required" : null;
  if (chars(value) > max) return "too_long";
  if (CONTROL_EXCEPT_LF.test(value) || BIDI.test(value)) return "invalid_format";
  return null;
}

export type QuizDraftCheck = { ok: true; body: QuizBody } | { ok: false; errors: Record<string, QuizFieldCode> };

/**
 * The same rules the server applies. Error keys are paths: `title`, `description`, `opensAt`, `closesAt`,
 * `durationMinutes`, `resultRelease`, `questions`, `questions.N.text`, `questions.N.options`, `questions.N.options.M`,
 * `questions.N.points`.
 */
export function checkQuizDraft(draft: QuizDraft): QuizDraftCheck {
  const errors: Record<string, QuizFieldCode> = {};
  const title = lineCode(draft.title, QUIZ_LIMITS.title.min, QUIZ_LIMITS.title.max);
  if (title) errors.title = title;
  const description = blockCode(draft.description, 0, QUIZ_LIMITS.description.max);
  if (description) errors.description = description;

  const opensAt = draft.opensAt.trim() === "" ? null : localInputToIso(draft.opensAt);
  const closesAt = draft.closesAt.trim() === "" ? null : localInputToIso(draft.closesAt);
  if (draft.opensAt.trim() !== "" && opensAt === null) errors.opensAt = "invalid_format";
  if (draft.closesAt.trim() !== "" && closesAt === null) errors.closesAt = "invalid_format";
  if (opensAt && closesAt && new Date(opensAt).getTime() >= new Date(closesAt).getTime()) errors.closesAt = "out_of_range";
  if (draft.resultRelease === "after_close" && closesAt === null && !errors.closesAt) errors.resultRelease = "invalid_format";

  let durationMinutes: number | null = null;
  if (draft.durationMinutes.trim() !== "") {
    const raw = draft.durationMinutes.trim();
    const value = Number(raw);
    if (!/^\d{1,4}$/.test(raw) || !Number.isSafeInteger(value)) errors.durationMinutes = "invalid_type";
    else if (value < QUIZ_LIMITS.durationMinutes.min || value > QUIZ_LIMITS.durationMinutes.max) errors.durationMinutes = "out_of_range";
    else durationMinutes = value;
  }

  if (draft.questions.length > QUIZ_LIMITS.questionsPerQuiz) errors.questions = "too_many_items";
  const questions: QuestionBody[] = [];
  draft.questions.forEach((question, index) => {
    const base = `questions.${index}`;
    const text = blockCode(question.text, QUIZ_LIMITS.questionText.min, QUIZ_LIMITS.questionText.max);
    if (text) errors[`${base}.text`] = text;
    const pointsRaw = question.points.trim();
    const points = Number(pointsRaw);
    if (pointsRaw === "") errors[`${base}.points`] = "required";
    else if (!/^\d{1,4}$/.test(pointsRaw) || !Number.isSafeInteger(points)) errors[`${base}.points`] = "invalid_type";
    else if (points < QUIZ_LIMITS.points.min || points > QUIZ_LIMITS.points.max) errors[`${base}.points`] = "out_of_range";

    if (question.type === "true_false") {
      questions.push({ type: "true_false", text: normalizeText(question.text), correct: question.correct, points });
      return;
    }
    if (question.options.length < QUIZ_LIMITS.mcqOptions.min) errors[`${base}.options`] = "too_few_items";
    else if (question.options.length > QUIZ_LIMITS.mcqOptions.max) errors[`${base}.options`] = "too_many_items";
    question.options.forEach((option, optionIndex) => {
      const code = lineCode(option, QUIZ_LIMITS.optionText.min, QUIZ_LIMITS.optionText.max);
      if (code) errors[`${base}.options.${optionIndex}`] = code;
    });
    if (!Number.isInteger(question.correctIndex) || question.correctIndex < 0 || question.correctIndex >= question.options.length) errors[`${base}.correct`] = "out_of_range";
    questions.push({ type: "mcq", text: normalizeText(question.text), options: question.options.map((o) => ({ text: normalizeLine(o) })), correctIndex: question.correctIndex, points });
  });

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      title: normalizeLine(draft.title),
      description: normalizeText(draft.description) === "" ? null : normalizeText(draft.description),
      opensAt,
      closesAt,
      durationMinutes,
      resultRelease: draft.resultRelease,
      questions,
    },
  };
}

/** Maps a server field path (`questions.0.options.1.text`) onto the form's keys. */
export function formKeyOfServerPath(path: string): string {
  return path.replace(/^(questions\.\d+\.options\.\d+)\.text$/, "$1").replace(/^(questions\.\d+)\.correctIndex$/, "$1.correct").replace(/^(questions\.\d+)\.correct$/, "$1.correct");
}

const FIELD_CODES: readonly string[] = ["required", "too_short", "too_long", "invalid_format", "out_of_range", "too_few_items", "too_many_items", "invalid_type"];

/** A server `VALIDATION_ERROR` as the form's `{ key → code }` (the server's field codes are a superset; the rest read as an invalid format). */
export function errorsFromIssues(issues: ReadonlyArray<{ path: string; code: string }>): Record<string, QuizFieldCode> {
  const result: Record<string, QuizFieldCode> = {};
  for (const issue of issues) {
    const key = formKeyOfServerPath(issue.path);
    if (!(key in result)) result[key] = FIELD_CODES.includes(issue.code) ? (issue.code as QuizFieldCode) : "invalid_format";
  }
  return result;
}

export const totalPointsOfDraft = (draft: QuizDraft): number =>
  draft.questions.reduce((sum, question) => (/^\d{1,4}$/.test(question.points.trim()) ? sum + Number(question.points.trim()) : sum), 0);

// ----------------------------------------------------------------- errors

export type QuizFailureKind =
  | "not_found"
  | "validation"
  | "quiz_revision_conflict"
  | "quiz_locked"
  | "quiz_status_conflict"
  | "quiz_invalid"
  | "workspace"
  | "not_open"
  | "attempt_finalized"
  | "attempt_expired"
  | "attempt_revision_conflict"
  | "attempt_not_finalized"
  | "session"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "network"
  | "generic";

export function classifyQuizFailure(error: { code: ApiErrorCode }): QuizFailureKind {
  switch (error.code) {
    case "NOT_FOUND":
      return "not_found";
    case "VALIDATION_ERROR":
      return "validation";
    case "QUIZ_REVISION_CONFLICT":
      return "quiz_revision_conflict";
    case "QUIZ_LOCKED":
      return "quiz_locked";
    case "QUIZ_STATUS_CONFLICT":
      return "quiz_status_conflict";
    case "QUIZ_INVALID":
      return "quiz_invalid";
    case "QUIZ_WORKSPACE_UNSUPPORTED":
      return "workspace";
    case "QUIZ_NOT_OPEN":
      return "not_open";
    case "ATTEMPT_FINALIZED":
      return "attempt_finalized";
    case "ATTEMPT_EXPIRED":
      return "attempt_expired";
    case "ATTEMPT_REVISION_CONFLICT":
      return "attempt_revision_conflict";
    case "ATTEMPT_NOT_FINALIZED":
      return "attempt_not_finalized";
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
export const offersQuizReadRetry = (kind: QuizFailureKind): boolean => kind === "network" || kind === "generic" || kind === "rate_limited" || kind === "unavailable";

/** The `revision` a conflict reports, when sane. */
export function conflictRevision(error: { details?: unknown }): number | null {
  const value = (error.details as { revision?: unknown } | undefined)?.revision;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

// ----------------------------------------------------------------- the student's attempt

export type AnswerMap = Record<string, string>;

export const answersToMap = (answers: AttemptPayload["attempt"]["answers"]): AnswerMap => Object.fromEntries(answers.map((a) => [a.questionId, a.optionId]));

/** The whole answer set the server expects, in question order, only for answered questions. */
export function answersToPayload(questions: ReadonlyArray<{ id: string }>, map: AnswerMap): Array<{ questionId: string; optionId: string }> {
  return questions.flatMap((question) => {
    const optionId = map[question.id];
    return optionId ? [{ questionId: question.id, optionId }] : [];
  });
}

export const unansweredCount = (questions: ReadonlyArray<{ id: string }>, map: AnswerMap): number => questions.filter((question) => !map[question.id]).length;

export const sameAnswerMaps = (a: AnswerMap, b: AnswerMap): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/**
 * Seconds left according to the SERVER's clock: `serverNow` was read when the page loaded; the browser clock only measures
 * the time elapsed since then, so a wrong device clock cannot extend (or shorten) the attempt. Informational only.
 */
export function remainingSeconds(deadlineIso: string | null, serverNowIso: string, loadedAtMs: number, nowMs: number): number | null {
  if (deadlineIso === null) return null;
  const deadline = Date.parse(deadlineIso);
  const server = Date.parse(serverNowIso);
  if (Number.isNaN(deadline) || Number.isNaN(server)) return null;
  return Math.max(0, Math.ceil((deadline - (server + Math.max(0, nowMs - loadedAtMs))) / 1000));
}

/** `mm:ss` or `h:mm:ss` with Western digits. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export type StudentQuizStatus = "scheduled" | "closed" | "available" | "in_progress" | "submitted_waiting" | "submitted_released";

export function studentQuizStatus(quiz: Pick<StudentQuizSummary, "availability" | "attempt">): StudentQuizStatus {
  if (quiz.attempt.state === "in_progress") return "in_progress";
  if (quiz.attempt.state === "submitted") return quiz.attempt.resultReleased ? "submitted_released" : "submitted_waiting";
  if (quiz.availability === "scheduled") return "scheduled";
  if (quiz.availability === "closed") return "closed";
  return "available";
}

/** The text of an option: true/false options are stored as `true` / `false` and shown in Arabic. */
export const optionLabel = (type: QuestionType, text: string): string => (type === "true_false" ? (text === "true" ? "صحيح" : "خطأ") : text);

/** Whole percent text, Western digits (the server already rounded it). */
export const percentLabel = (percent: number): string => `${percent}%`;

const DATE_TIME = new Intl.DateTimeFormat("ar", { dateStyle: "medium", timeStyle: "short", calendar: "gregory", numberingSystem: "latn" });
export const formatQuizDateTime = (iso: string): string => DATE_TIME.format(new Date(iso));

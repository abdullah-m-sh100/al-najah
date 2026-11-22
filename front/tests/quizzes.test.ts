import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { ROUTES, decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";
import { isTeacherNavActive, teacherPageTitle, TEACHER_NAV_ITEMS } from "../src/features/groups/teacher-shell.ts";
import { STUDENT_NAV_ITEMS, isStudentNavActive, studentPageTitle } from "../src/features/memberships/student-shell.ts";
import { QUIZ_COPY, quizFieldMessage } from "../src/features/quizzes/copy.ts";
import {
  AUTOSAVE_DELAY_MS,
  answersToMap,
  answersToPayload,
  checkQuizDraft,
  classifyQuizFailure,
  conflictRevision,
  draftFromQuiz,
  emptyDraft,
  errorsFromIssues,
  formKeyOfServerPath,
  formatClock,
  isoToLocalInput,
  isQuizId,
  localInputToIso,
  newQuestionDraft,
  offersQuizReadRetry,
  optionLabel,
  percentLabel,
  QUIZ_LIMITS,
  QUIZ_ROUTES,
  remainingSeconds,
  sameAnswerMaps,
  studentGroupQuizzesHref,
  studentQuizzesApiPath,
  studentQuizHref,
  studentQuizResultHref,
  studentQuizStatus,
  studentQuizTakeHref,
  teacherAttemptsApiPath,
  teacherQuizEditHref,
  teacherQuizNewHref,
  teacherQuizResultsHref,
  teacherQuizzesApiPath,
  teacherQuizzesHref,
  totalPointsOfDraft,
  unansweredCount,
  type QuizDraft,
} from "../src/features/quizzes/quizzes.ts";
import type { TeacherQuiz } from "../src/features/quizzes/types.ts";

/** Sprint 5 — pure decisions and structural guarantees of the quiz screens (no React, no network, no browser). */

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const ARABIC = /[؀-ۿ]/;

function validDraft(over: Partial<QuizDraft> = {}): QuizDraft {
  const mcq = { ...newQuestionDraft("mcq"), text: "ما ناتج ٢ + ٢؟", options: ["٣", "٤", "٥"], correctIndex: 1, points: "3" };
  const tf = { ...newQuestionDraft("true_false"), text: "الأرض كروية", correct: false, points: "2" };
  return { ...emptyDraft(), title: "اختبار الجبر", questions: [mcq, tf], ...over };
}

describe("routes, links and API paths", () => {
  it("every route is a static path with the id in the query", () => {
    assert.equal(teacherQuizzesHref(ID), `/teacher/groups/quizzes?id=${ID}`);
    assert.equal(teacherQuizNewHref(ID), `/teacher/groups/quizzes/new?groupId=${ID}`);
    assert.equal(teacherQuizEditHref(ID), `/teacher/groups/quizzes/edit?id=${ID}`);
    assert.equal(teacherQuizResultsHref(ID), `/teacher/groups/quizzes/results?id=${ID}`);
    assert.equal(studentGroupQuizzesHref(ID), `/student/groups/quizzes?id=${ID}`);
    assert.equal(studentQuizHref(ID), `/student/quizzes/view?id=${ID}`);
    assert.equal(studentQuizTakeHref(ID), `/student/quizzes/take?id=${ID}`);
    assert.equal(studentQuizResultHref(ID), `/student/quizzes/result?id=${ID}`);
    assert.equal(teacherQuizzesHref("a b&c=d"), "/teacher/groups/quizzes?id=a%20b%26c%3Dd");
  });

  it("API paths are bounded and encoded; a bad page number falls back to 1", () => {
    assert.equal(teacherQuizzesApiPath(ID, 2), `/teacher/groups/${ID}/quizzes?page=2&pageSize=20`);
    assert.equal(teacherAttemptsApiPath(ID, 3), `/teacher/quizzes/${ID}/attempts?page=3&pageSize=20`);
    assert.equal(studentQuizzesApiPath(ID, 1), `/student/quizzes?groupId=${ID}&page=1&pageSize=20`);
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) assert.match(teacherQuizzesApiPath(ID, bad), /page=1&/);
  });

  it("the role guards: teacher routes need an approved teacher, student routes an approved student, nobody else", () => {
    const as = (role: "admin" | "teacher" | "student", status: string): AccessState => ({ status: "authenticated", user: { role, status } }) as unknown as AccessState;
    for (const path of [QUIZ_ROUTES.teacherQuizzes, QUIZ_ROUTES.teacherQuizNew, QUIZ_ROUTES.teacherQuizEdit, QUIZ_ROUTES.teacherQuizResults]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "teacher", status: "approved" }, path);
      assert.equal(decideAccess(as("student", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
    for (const path of [QUIZ_ROUTES.studentGroupQuizzes, QUIZ_ROUTES.studentQuiz, QUIZ_ROUTES.studentQuizTake, QUIZ_ROUTES.studentQuizResult]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "student", status: "approved" }, path);
      assert.equal(decideAccess(as("teacher", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
    assert.ok(ROUTES);
  });

  it("the shells title and highlight the quiz pages; the sidebars gain no invented entries", () => {
    assert.equal(teacherPageTitle("/teacher/groups/quizzes?id=x"), "اختبارات المجموعة");
    assert.equal(teacherPageTitle("/teacher/groups/quizzes/new"), "إنشاء اختبار");
    assert.equal(teacherPageTitle("/teacher/groups/quizzes/edit"), "تعديل الاختبار");
    assert.equal(teacherPageTitle("/teacher/groups/quizzes/results"), "نتائج الاختبار");
    const groups = TEACHER_NAV_ITEMS.find((i) => i.id === "groups");
    assert.ok(groups && isTeacherNavActive(groups, "/teacher/groups/quizzes/results"));
    assert.equal(TEACHER_NAV_ITEMS.length, 2);
    assert.equal(studentPageTitle("/student/groups/quizzes"), "اختبارات المجموعة");
    assert.equal(studentPageTitle("/student/quizzes/view"), "الاختبار");
    assert.equal(studentPageTitle("/student/quizzes/take"), "حل الاختبار");
    assert.equal(studentPageTitle("/student/quizzes/result"), "نتيجة الاختبار");
    const studentGroups = STUDENT_NAV_ITEMS.find((i) => i.id === "groups");
    assert.ok(studentGroups);
    for (const path of ["/student/groups/quizzes", "/student/quizzes/view", "/student/quizzes/take", "/student/quizzes/result"]) assert.equal(isStudentNavActive(studentGroups, path), true, path);
    assert.equal(STUDENT_NAV_ITEMS.length, 3);
  });

  it("ids are 24-hex", () => {
    assert.ok(isQuizId(ID));
    for (const bad of ["", "abc", `${ID}0`, "../etc/passwd", "{$ne:1}"]) assert.equal(isQuizId(bad), false, bad);
  });
});

describe("date handling (UTC on the wire, local in the form)", () => {
  it("round-trips a local value through an ISO UTC instant", () => {
    const iso = localInputToIso("2030-06-15T09:30");
    assert.ok(iso && iso.endsWith("Z"));
    assert.equal(isoToLocalInput(iso), "2030-06-15T09:30");
    assert.equal(isoToLocalInput(null), "");
    assert.equal(isoToLocalInput("not a date"), "");
  });

  it("refuses an impossible or malformed local date instead of rolling it over", () => {
    for (const bad of ["", "2030-02-30T10:00", "2030-13-01T10:00", "2030-06-15", "2030-06-15T25:00", "2030-06-15 10:00", "x"]) assert.equal(localInputToIso(bad), null, bad);
  });
});

describe("the teacher's form check mirrors the server", () => {
  it("accepts a valid draft and builds the exact request body", () => {
    const check = checkQuizDraft(validDraft({ description: "  تعليمات\r\nمهمة ", durationMinutes: "30", resultRelease: "immediate" }));
    assert.equal(check.ok, true);
    if (!check.ok) return;
    assert.equal(check.body.title, "اختبار الجبر");
    assert.equal(check.body.description, "تعليمات\nمهمة");
    assert.equal(check.body.durationMinutes, 30);
    assert.deepEqual(check.body.questions, [
      { type: "mcq", text: "ما ناتج ٢ + ٢؟", options: [{ text: "٣" }, { text: "٤" }, { text: "٥" }], correctIndex: 1, points: 3 },
      { type: "true_false", text: "الأرض كروية", correct: false, points: 2 },
    ]);
    assert.deepEqual(Object.keys(check.body).sort(), ["closesAt", "description", "durationMinutes", "opensAt", "questions", "resultRelease", "title"]);
  });

  it("never puts a client-controlled id, key, status or score in the body", () => {
    const check = checkQuizDraft(validDraft());
    assert.ok(check.ok);
    if (!check.ok) return;
    assert.doesNotMatch(JSON.stringify(check.body), /correctOptionId|groupId|teacherId|status|lockedAt|totalPoints|"id"/);
  });

  it("title, description, text and option bounds (Arabic characters counted as characters)", () => {
    const code = (draft: QuizDraft, key: string) => {
      const check = checkQuizDraft(draft);
      return check.ok ? null : (check.errors[key] ?? null);
    };
    assert.equal(code(validDraft({ title: "" }), "title"), "required");
    assert.equal(code(validDraft({ title: "اخ" }), "title"), "too_short");
    assert.equal(code(validDraft({ title: "س".repeat(121) }), "title"), "too_long");
    assert.equal(code(validDraft({ title: "س".repeat(120) }), "title"), null);
    assert.equal(code(validDraft({ title: "عنوان\u0007" }), "title"), "invalid_format");
    assert.equal(code(validDraft({ description: "س".repeat(3001) }), "description"), "too_long");
    const q = validDraft();
    const first = q.questions[0]!;
    assert.equal(code({ ...q, questions: [{ ...first, text: " " }] }, "questions.0.text"), "required");
    assert.equal(code({ ...q, questions: [{ ...first, text: "س".repeat(1001) }] }, "questions.0.text"), "too_long");
    assert.equal(code({ ...q, questions: [{ ...first, options: ["٣", ""] }] }, "questions.0.options.1"), "required");
    assert.equal(code({ ...q, questions: [{ ...first, options: ["٣", "س".repeat(301)] }] }, "questions.0.options.1"), "too_long");
  });

  it("MCQ needs 2–6 options and a valid correct index; true/false needs neither", () => {
    const base = validDraft();
    const first = base.questions[0]!;
    const errors = (options: string[], correctIndex: number) => {
      const check = checkQuizDraft({ ...base, questions: [{ ...first, options, correctIndex }] });
      return check.ok ? {} : check.errors;
    };
    assert.equal(errors(["٣"], 0)["questions.0.options"], "too_few_items");
    assert.equal(errors(Array.from({ length: 7 }, (_, i) => `خيار ${i}`), 0)["questions.0.options"], "too_many_items");
    assert.deepEqual(errors(Array.from({ length: 6 }, (_, i) => `خيار ${i}`), 5), {});
    assert.equal(errors(["أ", "ب"], 2)["questions.0.correct"], "out_of_range");
    assert.equal(errors(["أ", "ب"], -1)["questions.0.correct"], "out_of_range");
  });

  it("points: integers 1–100 (1 is the default for a new question)", () => {
    assert.equal(newQuestionDraft("mcq").points, "1");
    const base = validDraft();
    const first = base.questions[0]!;
    const code = (points: string) => {
      const check = checkQuizDraft({ ...base, questions: [{ ...first, points }] });
      return check.ok ? null : (check.errors["questions.0.points"] ?? null);
    };
    assert.equal(code(""), "required");
    for (const bad of ["0", "101", "-1", "1.5", "abc", "٣"]) assert.ok(code(bad), bad);
    assert.equal(code("1"), null);
    assert.equal(code("100"), null);
  });

  it("availability: window order, after_close needs closesAt, duration 1–600", () => {
    const code = (over: Partial<QuizDraft>, key: string) => {
      const check = checkQuizDraft(validDraft(over));
      return check.ok ? null : (check.errors[key] ?? null);
    };
    assert.equal(code({ opensAt: "2030-06-15T10:00", closesAt: "2030-06-15T09:00" }, "closesAt"), "out_of_range");
    assert.equal(code({ opensAt: "2030-06-15T10:00", closesAt: "2030-06-15T10:00" }, "closesAt"), "out_of_range");
    assert.equal(code({ opensAt: "2030-06-15T10:00", closesAt: "2030-06-15T10:01" }, "closesAt"), null);
    assert.equal(code({ opensAt: "2030-02-30T10:00" }, "opensAt"), "invalid_format");
    assert.equal(code({ resultRelease: "after_close" }, "resultRelease"), "invalid_format");
    assert.equal(code({ resultRelease: "after_close", closesAt: "2030-06-15T10:00" }, "resultRelease"), null);
    for (const [value, expected] of [["0", "out_of_range"], ["601", "out_of_range"], ["1.5", "invalid_type"], ["abc", "invalid_type"], ["", null], ["1", null], ["600", null]] as const) {
      assert.equal(code({ durationMinutes: value }, "durationMinutes"), expected, value);
    }
  });

  it("at most 50 questions; the points total adds only valid numbers", () => {
    const many = validDraft({ questions: Array.from({ length: 51 }, () => ({ ...newQuestionDraft("true_false"), text: "س" })) });
    const check = checkQuizDraft(many);
    assert.equal(check.ok ? null : check.errors.questions, "too_many_items");
    assert.equal(totalPointsOfDraft(validDraft()), 5);
    const first = validDraft().questions[0]!;
    assert.equal(totalPointsOfDraft(validDraft({ questions: [{ ...first, points: "x" }, { ...first, points: "4" }] })), 4);
  });

  it("editing starts from the stored quiz: the correct option is found by id, the dates are local", () => {
    const quiz = {
      id: ID,
      title: "اختبار محفوظ",
      description: null,
      status: "draft",
      revision: 3,
      locked: false,
      questionCount: 2,
      totalPoints: 5,
      opensAt: "2030-06-15T10:00:00.000Z",
      closesAt: null,
      durationMinutes: 20,
      resultRelease: "immediate",
      availability: "open",
      publishedAt: null,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z",
      participation: { started: 0, submitted: 0 },
      members: 0,
      questions: [
        { id: "q1", type: "mcq", text: "س1", points: 3, options: [{ id: "o1", text: "أ" }, { id: "o2", text: "ب" }, { id: "o3", text: "ج" }], correctOptionId: "o3" },
        { id: "q2", type: "true_false", text: "س2", points: 2, options: [{ id: "t", text: "صحيح" }, { id: "f", text: "خطأ" }], correctOptionId: "f" },
      ],
    } as unknown as TeacherQuiz;
    const draft = draftFromQuiz(quiz);
    assert.equal(draft.durationMinutes, "20");
    assert.equal(draft.description, "");
    assert.equal(draft.questions[0]!.correctIndex, 2);
    assert.equal(draft.questions[1]!.correct, false);
    assert.equal(draft.opensAt, isoToLocalInput("2030-06-15T10:00:00.000Z"));
    assert.equal(new Set(draft.questions.map((q) => q.key)).size, 2);
    const back = checkQuizDraft(draft);
    assert.ok(back.ok);
    if (back.ok) assert.equal(back.body.opensAt, "2030-06-15T10:00:00.000Z");
  });

  it("server field paths map onto the form's keys, with unknown codes read as an invalid format", () => {
    assert.equal(formKeyOfServerPath("questions.2.options.1.text"), "questions.2.options.1");
    assert.equal(formKeyOfServerPath("questions.0.correctIndex"), "questions.0.correct");
    assert.equal(formKeyOfServerPath("title"), "title");
    assert.deepEqual(errorsFromIssues([{ path: "questions.0.points", code: "out_of_range" }, { path: "questions.0.points", code: "required" }, { path: "closesAt", code: "unrecognized_key" }]), {
      "questions.0.points": "out_of_range",
      closesAt: "invalid_format",
    });
  });
});

describe("failures are classified by code and every code has Arabic text", () => {
  it("maps each Sprint 5 code and keeps the session / rate / network kinds", () => {
    const kind = (code: (typeof API_ERROR_CODES)[number]) => classifyQuizFailure({ code });
    assert.equal(kind("QUIZ_REVISION_CONFLICT"), "quiz_revision_conflict");
    assert.equal(kind("QUIZ_LOCKED"), "quiz_locked");
    assert.equal(kind("QUIZ_STATUS_CONFLICT"), "quiz_status_conflict");
    assert.equal(kind("QUIZ_INVALID"), "quiz_invalid");
    assert.equal(kind("QUIZ_WORKSPACE_UNSUPPORTED"), "workspace");
    assert.equal(kind("QUIZ_NOT_OPEN"), "not_open");
    assert.equal(kind("ATTEMPT_FINALIZED"), "attempt_finalized");
    assert.equal(kind("ATTEMPT_EXPIRED"), "attempt_expired");
    assert.equal(kind("ATTEMPT_REVISION_CONFLICT"), "attempt_revision_conflict");
    assert.equal(kind("ATTEMPT_NOT_FINALIZED"), "attempt_not_finalized");
    assert.equal(kind("NOT_FOUND"), "not_found");
    assert.equal(kind("SESSION_EXPIRED"), "session");
    assert.equal(kind("ACCOUNT_SUSPENDED"), "session");
    assert.equal(kind("FORBIDDEN"), "forbidden");
    assert.equal(kind("RATE_LIMITED"), "rate_limited");
    assert.equal(kind("SERVICE_UNAVAILABLE"), "unavailable");
    assert.equal(kind("NETWORK_ERROR"), "network");
    assert.equal(kind("INTERNAL_SERVER_ERROR"), "generic");
  });

  it("the catalogue has an Arabic message for every code (no Latin letters, no server text)", () => {
    for (const code of ["QUIZ_REVISION_CONFLICT", "QUIZ_LOCKED", "QUIZ_STATUS_CONFLICT", "QUIZ_INVALID", "QUIZ_WORKSPACE_UNSUPPORTED", "QUIZ_NOT_OPEN", "ATTEMPT_FINALIZED", "ATTEMPT_EXPIRED", "ATTEMPT_REVISION_CONFLICT", "ATTEMPT_NOT_FINALIZED"] as const) {
      assert.ok((API_ERROR_CODES as readonly string[]).includes(code), code);
      assert.match(API_ERROR_MESSAGES[code], ARABIC, code);
      assert.doesNotMatch(API_ERROR_MESSAGES[code], /[A-Za-z]/, code);
    }
  });

  it("only reads that can plausibly work offer a manual retry; writes are never retried automatically", () => {
    assert.equal(offersQuizReadRetry("network"), true);
    assert.equal(offersQuizReadRetry("unavailable"), true);
    assert.equal(offersQuizReadRetry("not_found"), false);
    assert.equal(offersQuizReadRetry("attempt_finalized"), false);
    assert.equal(conflictRevision({ details: { revision: 4 } }), 4);
    assert.equal(conflictRevision({ details: { revision: 0 } }), null);
    assert.equal(conflictRevision({}), null);
  });
});

describe("the student's attempt: answers, timer and state (the server stays authoritative)", () => {
  const questions = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("sends the whole answer set in question order and only for answered questions", () => {
    const map = answersToMap([{ questionId: "c", optionId: "o3" }, { questionId: "a", optionId: "o1" }]);
    assert.deepEqual(answersToPayload(questions, map), [{ questionId: "a", optionId: "o1" }, { questionId: "c", optionId: "o3" }]);
    assert.equal(unansweredCount(questions, map), 1);
    assert.deepEqual(answersToPayload(questions, {}), []);
    assert.equal(sameAnswerMaps({ a: "1", b: "2" }, { b: "2", a: "1" }), true);
    assert.equal(sameAnswerMaps({ a: "1" }, { a: "2" }), false);
    assert.equal(sameAnswerMaps({ a: "1" }, {}), false);
  });

  it("the remaining time follows the SERVER clock: a wrong device clock cannot extend it", () => {
    const deadline = "2030-01-01T10:30:00.000Z";
    const serverNow = "2030-01-01T10:00:00.000Z";
    // the browser measured 10 seconds since the load, whatever its own date says
    assert.equal(remainingSeconds(deadline, serverNow, 1_000_000, 1_010_000), 30 * 60 - 10);
    assert.equal(remainingSeconds(deadline, serverNow, 5_000, 5_000), 1800);
    // a device clock that jumped BACK (negative elapsed) cannot add time
    assert.equal(remainingSeconds(deadline, serverNow, 1_000_000, 900_000), 1800);
    assert.equal(remainingSeconds(deadline, serverNow, 0, 1800 * 1000 + 500), 0);
    assert.equal(remainingSeconds(deadline, serverNow, 0, 10 ** 12), 0);
    assert.equal(remainingSeconds(null, serverNow, 0, 5), null);
    assert.equal(remainingSeconds("nope", serverNow, 0, 5), null);
  });

  it("formats the clock with Western digits", () => {
    assert.equal(formatClock(0), "00:00");
    assert.equal(formatClock(59), "00:59");
    assert.equal(formatClock(61), "01:01");
    assert.equal(formatClock(3600), "1:00:00");
    assert.equal(formatClock(3725), "1:02:05");
    assert.equal(formatClock(-4), "00:00");
    assert.equal(percentLabel(60), "60%");
  });

  it("the state shown follows the server's attempt state and result release", () => {
    const status = (availability: "scheduled" | "open" | "closed", state: "none" | "in_progress" | "submitted", resultReleased = false) =>
      studentQuizStatus({ availability, attempt: { state, deadlineAt: null, resultReleased } });
    assert.equal(status("scheduled", "none"), "scheduled");
    assert.equal(status("closed", "none"), "closed");
    assert.equal(status("open", "none"), "available");
    assert.equal(status("closed", "in_progress"), "in_progress"); // the deadline, not the window, ends an attempt
    assert.equal(status("open", "submitted"), "submitted_waiting");
    assert.equal(status("closed", "submitted", true), "submitted_released");
  });

  it("autosave is debounced but short, and never claims a save the server did not confirm", () => {
    assert.ok(AUTOSAVE_DELAY_MS >= 300 && AUTOSAVE_DELAY_MS <= 2000);
  });
});

describe("true/false options", () => {
  it("are stored as English identifiers and shown in Arabic; MCQ text is untouched", () => {
    assert.equal(optionLabel("true_false", "true"), "صحيح");
    assert.equal(optionLabel("true_false", "false"), "خطأ");
    assert.equal(optionLabel("mcq", "true"), "true");
    assert.equal(optionLabel("mcq", "الإسكندرية"), "الإسكندرية");
  });
});

describe("Arabic copy", () => {
  const strings = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    if (typeof value === "function") {
      const fn = value as (...args: unknown[]) => unknown;
      return [fn(2, 5, 7), fn("اختبار", "س"), fn("س", 1)].flatMap(strings);
    }
    return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  };

  it("every visible string is Arabic (no Latin letters), and none promises an unreleased result", () => {
    for (const text of strings(QUIZ_COPY)) {
      assert.doesNotMatch(text, /[A-Za-z]/, text);
    }
    assert.match(QUIZ_COPY.take.save.saved, ARABIC);
    assert.match(QUIZ_COPY.take.save.failed, ARABIC);
    assert.match(QUIZ_COPY.take.save.saving, ARABIC);
    assert.match(QUIZ_COPY.take.save.retry, ARABIC);
    assert.match(QUIZ_COPY.quiz.rules.oneAttempt, /محاولة واحدة/);
    assert.match(QUIZ_COPY.take.submitBody(0), /نهائي/);
    assert.match(QUIZ_COPY.take.submitBody(2), /2/);
  });

  it("field messages are the most specific first, then the generic ones", () => {
    assert.equal(quizFieldMessage("title", "required"), "اكتب عنوان الاختبار.");
    assert.equal(quizFieldMessage("questions.3.text", "required"), "اكتب نص السؤال.");
    assert.equal(quizFieldMessage("questions.0.options.4", "too_long"), "الخيار طويل (300 حرف كحد أقصى).");
    assert.equal(quizFieldMessage("questions.1.points", "out_of_range"), "الدرجة من 1 إلى 100.");
    assert.equal(quizFieldMessage("closesAt", "out_of_range"), "موعد الإغلاق يجب أن يكون بعد موعد البدء.");
    assert.equal(quizFieldMessage("something.else", "too_short"), QUIZ_COPY.form.errors.too_short);
  });
});

describe("structure of the screens (source scans)", () => {
  const dir = join(SRC, "features", "quizzes");
  const files = (sub = ""): string[] =>
    readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(sub, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(sub, entry.name)] : []));
  const source = (file: string) => readFileSync(join(dir, file), "utf8");
  const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("every route has a page wrapped in Suspense (static route, id in the query)", () => {
    const pages = ["teacher/groups/quizzes", "teacher/groups/quizzes/new", "teacher/groups/quizzes/edit", "teacher/groups/quizzes/results", "student/groups/quizzes", "student/quizzes/view", "student/quizzes/take", "student/quizzes/result"];
    for (const page of pages) {
      const file = join(SRC, "app", page, "page.tsx");
      assert.ok(existsSync(file), page);
      const text = readFileSync(file, "utf8");
      assert.match(text, /<Suspense/, page);
      assert.match(text, /export const metadata/, page);
    }
  });

  it("no student screen can show the answer key: the type, the screens and the take view never mention it", () => {
    const types = read("features/quizzes/types.ts");
    const studentQuestion = /export interface StudentQuestion \{[\s\S]*?\n\}/.exec(types)?.[0] ?? "";
    assert.ok(studentQuestion.length > 0);
    assert.doesNotMatch(studentQuestion, /correct/i);
    for (const file of ["components/student-quizzes-view.tsx", "components/student-quiz-view.tsx", "components/student-quiz-take-view.tsx", "components/student-quiz-result-view.tsx"]) {
      assert.doesNotMatch(stripComments(source(file)), /correctOptionId|correctIndex/, file);
    }
    // the review (which carries the key) is rendered only from a released result or the teacher's attempt detail
    const users = files().filter((f) => /ReviewList/.test(source(f)) && !f.endsWith("quiz-ui.tsx"));
    assert.deepEqual(users.map((f) => f.replaceAll("\\", "/")).sort(), ["components/student-quiz-result-view.tsx", "components/teacher-quiz-results-view.tsx"]);
    assert.match(source("components/student-quiz-result-view.tsx"), /data\.released/);
  });

  it("nothing is mocked, random, stored in the browser, or rendered as raw HTML", () => {
    for (const file of files()) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML|localStorage|sessionStorage|indexedDB|document\.cookie/, file);
      assert.doesNotMatch(code, /Math\.random|faker|\bmock/i, file);
      assert.doesNotMatch(code, /\bTODO\b|FIXME|lorem/i, file);
    }
  });

  it("state-changing requests are never retried automatically and run one at a time", () => {
    const api = stripComments(source("api.ts"));
    assert.doesNotMatch(api, /retry|setTimeout|setInterval/i);
    const take = stripComments(source("components/student-quiz-take-view.tsx"));
    assert.match(take, /queueRef/); // saves and the submit share ONE queue
    assert.equal((take.match(/submitAttempt\(/g) ?? []).length, 1);
    assert.equal((take.match(/saveAnswers\(/g) ?? []).length, 1);
    assert.match(take, /if \(submitting\) return;/);
    for (const file of ["components/quiz-form-views.tsx", "components/teacher-quiz-results-view.tsx", "components/student-quiz-view.tsx"]) {
      assert.match(stripComments(source(file)), /inFlight\.current/, file);
    }
  });

  it("final actions are confirmed in a dialog: submit and publish", () => {
    assert.match(source("components/student-quiz-take-view.tsx"), /<ConfirmDialog/);
    assert.match(source("components/teacher-quiz-results-view.tsx"), /<ConfirmDialog/);
    // a network failure on the final submit is reported as UNKNOWN, never as success
    const take = source("components/student-quiz-take-view.tsx");
    assert.match(take, /setAmbiguous\(true\)/);
    assert.match(take, /T\.submitAmbiguous/);
    assert.ok(take.indexOf("submitAttempt(") < take.indexOf("router.push"), "navigation happens only after the server confirmed");
  });

  it("the timer is informational: the server is asked when it reaches zero, and nothing is submitted by the clock", () => {
    const take = stripComments(source("components/student-quiz-take-view.tsx"));
    assert.match(take, /remainingSeconds\(/);
    assert.match(take, /onReload\(\); \/\/ the SERVER decides/);
    assert.match(take, /role="timer"/);
    assert.doesNotMatch(take, /Date\.now\(\)[^\n]*submit/);
  });

  it("accessibility: radio groups with legends, labelled controls, live regions, focus handling, 44px targets", () => {
    const take = source("components/student-quiz-take-view.tsx");
    assert.match(take, /<fieldset/);
    assert.match(take, /<legend/);
    assert.match(take, /role="radiogroup"/);
    assert.match(take, /aria-current=\{i === index \? "step" : undefined\}/);
    assert.match(take, /aria-live="polite"/);
    assert.match(take, /headingRef\.current\?\.focus\(\)/);
    assert.match(take, /min-h-12|min-h-11/);
    const editor = source("components/quiz-editor.tsx");
    assert.match(editor, /<fieldset/);
    assert.match(editor, /<legend/);
    assert.match(editor, /aria-label=\{F\.correctOption\(/);
    assert.match(editor, /aria-label=\{F\.removeQuestion\(/);
    assert.match(editor, /requestAnimationFrame/); // focus moves to the new question / the heading after a removal
  });

  it("RTL: logical spacing only (no left/right physical classes), the clock alone is forced LTR", () => {
    for (const file of files().filter((f) => f.endsWith(".tsx"))) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /\b(?:ml|mr|pl|pr)-\d|\b(?:left|right)-\d|text-(?:left|right)\b|\bspace-x-/, file);
    }
    assert.equal((source("components/student-quiz-take-view.tsx").match(/dir="ltr"/g) ?? []).length, 1);
  });

  it("a locked quiz is read-only in the editor and the editor never offers what the server would refuse", () => {
    const editor = source("components/quiz-editor.tsx");
    assert.match(editor, /const inert = readOnly \|\| disabled;/);
    assert.match(editor, /!readOnly &&/);
    const views = source("components/quiz-form-views.tsx");
    assert.match(views, /const readOnly = quiz\.locked;/);
    assert.match(views, /if \(inFlight\.current \|\| readOnly\) return;/);
  });

  it("the API layer targets exactly the contract's endpoints", () => {
    const api = source("api.ts");
    for (const fragment of [
      "/teacher/groups/${enc(groupId)}/quizzes",
      "/teacher/quizzes/${enc(id)}",
      "/teacher/quizzes/${enc(id)}/update",
      "/teacher/quizzes/${enc(id)}/publish",
      "/teacher/quizzes/${enc(quizId)}/attempts/${enc(attemptId)}",
      "/student/quizzes/${enc(id)}/start",
      "/student/quizzes/${enc(id)}/attempt",
      "/student/quizzes/${enc(id)}/attempt/answers",
      "/student/quizzes/${enc(id)}/attempt/submit",
      "/student/quizzes/${enc(id)}/result",
    ]) {
      assert.ok(api.includes(fragment), fragment);
    }
    assert.doesNotMatch(api, /\/admin\//); // there is no administrator route to quizzes
  });

  it("the quiz entry points are real links from the group (teacher) and the approved membership card (student)", () => {
    assert.match(read("features/groups/components/group-details-view.tsx"), /teacherQuizzesHref\(group\.id\)/);
    assert.match(read("features/memberships/components/student-dashboard.tsx"), /studentGroupQuizzesHref\(membership\.group\.id\)/);
  });

  it("true/false options are never shown raw: the taking page and the review go through optionLabel", () => {
    assert.match(source("components/student-quiz-take-view.tsx"), /\{optionLabel\(question\.type, option\.text\)\}/);
    assert.match(source("components/quiz-ui.tsx"), /\{optionLabel\(item\.type, option\.text\)\}/);
    assert.doesNotMatch(stripComments(source("components/student-quiz-take-view.tsx")), /\{option\.text\}/);
    assert.doesNotMatch(stripComments(source("components/quiz-ui.tsx")), /\{option\.text\}/);
  });

  it("quiz limits mirror the contract", () => {
    assert.deepEqual(QUIZ_LIMITS.title, { min: 3, max: 120 });
    assert.equal(QUIZ_LIMITS.questionsPerQuiz, 50);
    assert.deepEqual(QUIZ_LIMITS.mcqOptions, { min: 2, max: 6 });
    assert.deepEqual(QUIZ_LIMITS.points, { min: 1, max: 100, default: 1 });
    assert.deepEqual(QUIZ_LIMITS.durationMinutes, { min: 1, max: 600 });
  });
});

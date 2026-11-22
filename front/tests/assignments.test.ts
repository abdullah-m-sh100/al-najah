import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  ASSIGNMENT_LIMITS,
  ASSIGNMENT_ROUTES,
  canReplace,
  canSubmit,
  checkAssignmentDraft,
  checkGradeForm,
  checkPdfFile,
  checkSubmissionText,
  classifyAssignmentFailure,
  conflictRevision,
  draftFromAssignment,
  emptyAssignmentDraft,
  errorsFromIssues,
  formatBytes,
  hasPdfSignature,
  isAssignmentId,
  isoToLocalInput,
  localInputToIso,
  modeAllowsPdf,
  modeAllowsText,
  progressPercent,
  studentAssignmentHref,
  studentAssignmentsApiPath,
  studentAssignmentStatus,
  studentGroupAssignmentsHref,
  studentSubmissionFilePath,
  submissionUploadPath,
  teacherAssignmentEditHref,
  teacherAssignmentNewHref,
  teacherAssignmentResultsHref,
  teacherAssignmentsApiPath,
  teacherAssignmentsHref,
  teacherSubmissionFilePath,
  teacherSubmissionsApiPath,
  type AssignmentDraft,
} from "../src/features/assignments/assignments.ts";
import { ASSIGNMENT_COPY, assignmentFieldMessage, gradeFieldMessage } from "../src/features/assignments/copy.ts";
import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";
import { isTeacherNavActive, teacherPageTitle, TEACHER_NAV_ITEMS } from "../src/features/groups/teacher-shell.ts";
import { STUDENT_NAV_ITEMS, isStudentNavActive, studentPageTitle } from "../src/features/memberships/student-shell.ts";

/** Sprint 6 — pure decisions and structural guarantees of the assignment screens (no React, no network, no browser). */

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const ARABIC = /[؀-ۿ]/;

const draft = (over: Partial<AssignmentDraft> = {}): AssignmentDraft => ({ ...emptyAssignmentDraft(), title: "واجب الوحدة الأولى", ...over });

describe("routes, links and API paths", () => {
  it("every route is a static path with the id in the query", () => {
    assert.equal(teacherAssignmentsHref(ID), `/teacher/groups/assignments?id=${ID}`);
    assert.equal(teacherAssignmentNewHref(ID), `/teacher/groups/assignments/new?groupId=${ID}`);
    assert.equal(teacherAssignmentEditHref(ID), `/teacher/groups/assignments/edit?id=${ID}`);
    assert.equal(teacherAssignmentResultsHref(ID), `/teacher/groups/assignments/results?id=${ID}`);
    assert.equal(studentGroupAssignmentsHref(ID), `/student/groups/assignments?id=${ID}`);
    assert.equal(studentAssignmentHref(ID), `/student/assignments/view?id=${ID}`);
    assert.equal(teacherAssignmentsHref("a b&c=d"), "/teacher/groups/assignments?id=a%20b%26c%3Dd");
  });

  it("API paths are bounded and encoded; a bad page number falls back to 1", () => {
    assert.equal(teacherAssignmentsApiPath(ID, 2), `/teacher/groups/${ID}/assignments?page=2&pageSize=20`);
    assert.equal(teacherSubmissionsApiPath(ID, 3), `/teacher/assignments/${ID}/submissions?page=3&pageSize=20`);
    assert.equal(studentAssignmentsApiPath(ID, 1), `/student/assignments?groupId=${ID}&page=1&pageSize=20`);
    for (const bad of [0, -1, 1.5, 1001, Number.NaN]) assert.match(teacherAssignmentsApiPath(ID, bad), /page=1&/);
  });

  it("file endpoints are authorised same-site paths: nothing public, no storage key", () => {
    assert.equal(teacherSubmissionFilePath(ID, "s1", false), `/teacher/assignments/${ID}/submissions/s1/file`);
    assert.equal(teacherSubmissionFilePath(ID, "s1", true), `/teacher/assignments/${ID}/submissions/s1/file?download=1`);
    assert.equal(studentSubmissionFilePath(ID, false), `/student/assignments/${ID}/submission/file`);
    assert.equal(studentSubmissionFilePath(ID, true), `/student/assignments/${ID}/submission/file?download=1`);
    assert.equal(submissionUploadPath(ID, 2, "حل الواجب.pdf"), `/submission-uploads/assignments/${ID}/pdf?revision=2&filename=${encodeURIComponent("حل الواجب.pdf")}`);
    assert.match(submissionUploadPath(ID, -3, "a.pdf"), /revision=0&/);
    assert.match(submissionUploadPath(ID, 1.5, "a.pdf"), /revision=0&/);
  });

  it("the role guards: teacher routes need an approved teacher, student routes an approved student, nobody else", () => {
    const as = (role: "admin" | "teacher" | "student", status: string): AccessState => ({ status: "authenticated", user: { role, status } }) as unknown as AccessState;
    for (const path of [ASSIGNMENT_ROUTES.teacherAssignments, ASSIGNMENT_ROUTES.teacherAssignmentNew, ASSIGNMENT_ROUTES.teacherAssignmentEdit, ASSIGNMENT_ROUTES.teacherAssignmentResults]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "teacher", status: "approved" }, path);
      assert.equal(decideAccess(as("student", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
    for (const path of [ASSIGNMENT_ROUTES.studentGroupAssignments, ASSIGNMENT_ROUTES.studentAssignment]) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "student", status: "approved" }, path);
      assert.equal(decideAccess(as("teacher", "approved"), path).action, "redirect", path);
      assert.equal(decideAccess(as("admin", "approved"), path).action, "redirect", path);
    }
  });

  it("the shells title and highlight the assignment pages; the sidebars gain no invented entries", () => {
    assert.equal(teacherPageTitle("/teacher/groups/assignments?id=x"), "واجبات المجموعة");
    assert.equal(teacherPageTitle("/teacher/groups/assignments/new"), "إنشاء واجب");
    assert.equal(teacherPageTitle("/teacher/groups/assignments/edit"), "تعديل الواجب");
    assert.equal(teacherPageTitle("/teacher/groups/assignments/results"), "تسليمات الواجب");
    const groups = TEACHER_NAV_ITEMS.find((i) => i.id === "groups");
    assert.ok(groups && isTeacherNavActive(groups, "/teacher/groups/assignments/results"));
    assert.equal(TEACHER_NAV_ITEMS.length, 2);
    assert.equal(studentPageTitle("/student/groups/assignments"), "واجبات المجموعة");
    assert.equal(studentPageTitle("/student/assignments/view"), "الواجب");
    const studentGroups = STUDENT_NAV_ITEMS.find((i) => i.id === "groups");
    assert.ok(studentGroups);
    for (const path of ["/student/groups/assignments", "/student/assignments/view"]) assert.equal(isStudentNavActive(studentGroups, path), true, path);
    assert.equal(STUDENT_NAV_ITEMS.length, 3);
  });

  it("ids are 24-hex", () => {
    assert.ok(isAssignmentId(ID));
    for (const bad of ["", "abc", `${ID}0`, "../etc/passwd", "{$ne:1}"]) assert.equal(isAssignmentId(bad), false, bad);
  });
});

describe("date handling (UTC on the wire, local in the form)", () => {
  it("round-trips a local value through an ISO UTC instant", () => {
    const iso = localInputToIso("2030-03-15T14:30");
    assert.ok(iso && iso.endsWith("Z"));
    assert.equal(isoToLocalInput(iso), "2030-03-15T14:30");
    assert.equal(isoToLocalInput(null), "");
    assert.equal(isoToLocalInput("not a date"), "");
  });

  it("refuses an impossible or malformed local date instead of rolling it over", () => {
    for (const bad of ["2030-02-31T10:00", "2030-13-01T10:00", "2030-01-01T25:00", "2030-01-01", "", "yesterday"]) assert.equal(localInputToIso(bad), null, bad);
  });
});

describe("the teacher's assignment form mirrors the server", () => {
  it("accepts a valid draft and builds the exact request body", () => {
    const check = checkAssignmentDraft(draft({ title: "  واجب   الوحدة  ", instructions: "حل التمارين\r\nمن ١ إلى ٥", maxScore: "50", submissionMode: "text_or_pdf", dueAt: "2030-03-15T14:30" }));
    assert.ok(check.ok);
    assert.equal(check.body.title, "واجب الوحدة");
    assert.equal(check.body.instructions, "حل التمارين\nمن ١ إلى ٥");
    assert.equal(check.body.maxScore, 50);
    assert.equal(check.body.submissionMode, "text_or_pdf");
    assert.ok(check.body.dueAt?.endsWith("Z"));
    assert.deepEqual(Object.keys(check.body).sort(), ["dueAt", "instructions", "maxScore", "submissionMode", "title"]);
  });

  it("instructions and the deadline are optional; the score defaults to 100", () => {
    const check = checkAssignmentDraft(draft());
    assert.ok(check.ok);
    assert.equal(check.body.instructions, null);
    assert.equal(check.body.dueAt, null);
    assert.equal(check.body.maxScore, ASSIGNMENT_LIMITS.maxScore.default);
  });

  it("never puts a client-controlled id, status, teacher or score in the body", () => {
    const check = checkAssignmentDraft(draft());
    assert.ok(check.ok);
    for (const key of ["id", "_id", "status", "teacherId", "groupId", "locked", "revision", "score"]) assert.equal(key in check.body, false, key);
  });

  it("title, instructions and score bounds (Arabic characters counted as characters)", () => {
    const code = (over: Partial<AssignmentDraft>) => {
      const check = checkAssignmentDraft(draft(over));
      return check.ok ? null : check.errors;
    };
    assert.deepEqual(code({ title: "" }), { title: "required" });
    assert.deepEqual(code({ title: "اب" }), { title: "too_short" });
    assert.equal(code({ title: "ا".repeat(120) }), null);
    assert.deepEqual(code({ title: "ا".repeat(121) }), { title: "too_long" });
    assert.deepEqual(code({ title: "عنوان\u0007خاطئ" }), { title: "invalid_format" });
    assert.deepEqual(code({ title: "عنوان‮معكوس" }), { title: "invalid_format" });
    assert.equal(code({ instructions: "ب".repeat(5000) }), null);
    assert.deepEqual(code({ instructions: "ب".repeat(5001) }), { instructions: "too_long" });
    assert.deepEqual(code({ maxScore: "" }), { maxScore: "required" });
    assert.deepEqual(code({ maxScore: "0" }), { maxScore: "out_of_range" });
    assert.deepEqual(code({ maxScore: "101" }), { maxScore: "out_of_range" });
    assert.deepEqual(code({ maxScore: "7.5" }), { maxScore: "invalid_type" });
    assert.deepEqual(code({ maxScore: "-3" }), { maxScore: "invalid_type" });
    assert.deepEqual(code({ maxScore: "1e2" }), { maxScore: "invalid_type" });
    assert.equal(code({ maxScore: "1" }), null);
    assert.equal(code({ maxScore: "100" }), null);
    assert.deepEqual(code({ dueAt: "2030-02-31T10:00" }), { dueAt: "invalid_format" });
  });

  it("editing starts from the stored assignment: dates are local, a missing text is an empty field", () => {
    const iso = "2030-03-15T11:30:00.000Z";
    const back = draftFromAssignment({ title: "عنوان", instructions: null, submissionMode: "pdf", maxScore: 20, dueAt: iso });
    assert.equal(back.instructions, "");
    assert.equal(back.maxScore, "20");
    assert.equal(back.submissionMode, "pdf");
    assert.equal(localInputToIso(back.dueAt), iso);
  });

  it("server field paths map onto the form's keys, with unknown codes read as an invalid format", () => {
    assert.deepEqual(errorsFromIssues([{ path: "title", code: "too_short" }, { path: "title", code: "required" }, { path: "dueAt", code: "weird" }]), { title: "too_short", dueAt: "invalid_format" });
  });
});

describe("the student's submission", () => {
  it("submission modes decide which components exist", () => {
    assert.equal(modeAllowsText("text"), true);
    assert.equal(modeAllowsPdf("text"), false);
    assert.equal(modeAllowsText("pdf"), false);
    assert.equal(modeAllowsPdf("pdf"), true);
    assert.equal(modeAllowsText("text_or_pdf"), true);
    assert.equal(modeAllowsPdf("text_or_pdf"), true);
  });

  it("text: normalised, bounded, and never empty where nothing else can satisfy the assignment", () => {
    assert.deepEqual(checkSubmissionText("  إجابتي\r\nالكاملة ", "text", false), { ok: true, text: "إجابتي\nالكاملة" });
    assert.deepEqual(checkSubmissionText("   ", "text", false), { ok: false, code: "missing_component" });
    assert.deepEqual(checkSubmissionText("", "text", true), { ok: false, code: "missing_component" });
    assert.deepEqual(checkSubmissionText("", "text_or_pdf", false), { ok: false, code: "missing_component" });
    assert.deepEqual(checkSubmissionText("", "text_or_pdf", true), { ok: true, text: null });
    assert.equal(checkSubmissionText("ج".repeat(10000), "text", false).ok, true);
    assert.deepEqual(checkSubmissionText("ج".repeat(10001), "text", false), { ok: false, code: "too_long" });
    assert.deepEqual(checkSubmissionText("نص\u0000خفي", "text", false), { ok: false, code: "invalid_format" });
  });

  it("PDF: type, extension, size and emptiness are checked before any byte is sent; the signature is read from the bytes", () => {
    const pdf = { name: "الحل.PDF", size: 1000, type: "application/pdf" };
    assert.equal(checkPdfFile(pdf), "ok");
    assert.equal(checkPdfFile({ ...pdf, type: "" }), "ok");
    assert.equal(checkPdfFile({ ...pdf, size: 0 }), "empty");
    assert.equal(checkPdfFile({ ...pdf, size: ASSIGNMENT_LIMITS.pdfMaxBytes }), "ok");
    assert.equal(checkPdfFile({ ...pdf, size: ASSIGNMENT_LIMITS.pdfMaxBytes + 1 }), "too_large");
    assert.equal(checkPdfFile({ ...pdf, name: "الحل.docx" }), "not_pdf");
    assert.equal(checkPdfFile({ ...pdf, type: "image/png" }), "not_pdf");
    assert.equal(hasPdfSignature(new TextEncoder().encode("%PDF-1.7\n")), true);
    assert.equal(hasPdfSignature(new TextEncoder().encode("GIF89a....")), false);
    assert.equal(hasPdfSignature(new Uint8Array([0x25, 0x50])), false);
    assert.equal(ASSIGNMENT_LIMITS.pdfMaxBytes, 20 * 1024 * 1024);
  });

  it("sizes and progress are formatted safely", () => {
    assert.equal(formatBytes(512), "512 بايت");
    assert.equal(formatBytes(2048), "2 كيلوبايت");
    assert.equal(formatBytes(5 * 1024 * 1024), "5 ميغابايت");
    assert.equal(progressPercent(50, 200), 25);
    assert.equal(progressPercent(300, 200), 100);
    assert.equal(progressPercent(5, 0), 0);
  });

  it("the state shown follows the server's flags: closed is the server clock's verdict", () => {
    const submitted = { status: "submitted" };
    const graded = { status: "graded" };
    assert.equal(studentAssignmentStatus({ closed: false, submission: null }), "open");
    assert.equal(studentAssignmentStatus({ closed: true, submission: null }), "closed");
    assert.equal(studentAssignmentStatus({ closed: true, submission: submitted } as never), "submitted");
    assert.equal(studentAssignmentStatus({ closed: true, submission: graded } as never), "graded");
  });

  it("submit and replace are offered only where the server would accept them", () => {
    assert.equal(canSubmit({ closed: false, submission: null }), true);
    assert.equal(canSubmit({ closed: true, submission: null }), false);
    assert.equal(canSubmit({ closed: false, submission: { status: "submitted" } }), false);
    assert.equal(canReplace({ closed: false, submission: { status: "submitted" } }), true);
    assert.equal(canReplace({ closed: true, submission: { status: "submitted" } }), false);
    assert.equal(canReplace({ closed: false, submission: { status: "graded" } }), false);
    assert.equal(canReplace({ closed: false, submission: null }), false);
  });
});

describe("the teacher's grade form mirrors the server", () => {
  const form = (over: Partial<Parameters<typeof checkGradeForm>[0]> = {}) => checkGradeForm({ scoreText: "8", feedback: "", maxScore: 10, revision: 3, gradeRevision: 0, ...over });

  it("builds the exact body with both revisions and a null feedback when empty", () => {
    assert.deepEqual(form({ feedback: "  أحسنت\r\nاستمر  " }), { ok: true, body: { revision: 3, gradeRevision: 0, score: 8, feedback: "أحسنت\nاستمر" } });
    assert.deepEqual(form(), { ok: true, body: { revision: 3, gradeRevision: 0, score: 8, feedback: null } });
  });

  it("the score is a whole number from 0 to the maximum, and mandatory", () => {
    const errors = (scoreText: string) => {
      const check = form({ scoreText });
      return check.ok ? null : check.errors;
    };
    assert.equal(errors("0"), null);
    assert.equal(errors("10"), null);
    assert.deepEqual(errors(""), { score: "required" });
    assert.deepEqual(errors("11"), { score: "out_of_range" });
    assert.deepEqual(errors("-1"), { score: "invalid_type" });
    assert.deepEqual(errors("7.5"), { score: "invalid_type" });
    assert.deepEqual(errors("abc"), { score: "invalid_type" });
  });

  it("the feedback is optional and bounded", () => {
    assert.equal(form({ feedback: "م".repeat(2000) }).ok, true);
    const check = form({ feedback: "م".repeat(2001) });
    assert.ok(!check.ok);
    assert.deepEqual(check.errors, { feedback: "too_long" });
  });
});

describe("failures are classified by code and every code has Arabic text", () => {
  it("maps each Sprint 6 assignment code and keeps the session / rate / network kinds", () => {
    const kind = (code: (typeof API_ERROR_CODES)[number]) => classifyAssignmentFailure({ code });
    assert.equal(kind("ASSIGNMENT_REVISION_CONFLICT"), "revision_conflict");
    assert.equal(kind("ASSIGNMENT_STATUS_CONFLICT"), "status_conflict");
    assert.equal(kind("ASSIGNMENT_LOCKED"), "locked");
    assert.equal(kind("ASSIGNMENT_WORKSPACE_UNSUPPORTED"), "workspace");
    assert.equal(kind("ASSIGNMENT_CLOSED"), "closed");
    assert.equal(kind("SUBMISSION_REVISION_CONFLICT"), "submission_conflict");
    assert.equal(kind("SUBMISSION_GRADED"), "graded");
    assert.equal(kind("SUBMISSION_INVALID"), "invalid");
    assert.equal(kind("GRADE_REVISION_CONFLICT"), "grade_conflict");
    assert.equal(kind("SUBMISSION_FILE_TOO_LARGE"), "file_too_large");
    assert.equal(kind("PAYLOAD_TOO_LARGE"), "file_too_large");
    assert.equal(kind("SUBMISSION_FILE_INVALID_TYPE"), "file_invalid_type");
    assert.equal(kind("SUBMISSION_FILE_INVALID"), "file_invalid");
    assert.equal(kind("SUBMISSION_UPLOAD_INCOMPLETE"), "upload_incomplete");
    assert.equal(kind("NOT_FOUND"), "not_found");
    assert.equal(kind("VALIDATION_ERROR"), "validation");
    assert.equal(kind("SESSION_EXPIRED"), "session");
    assert.equal(kind("ACCOUNT_SUSPENDED"), "session");
    assert.equal(kind("FORBIDDEN"), "forbidden");
    assert.equal(kind("RATE_LIMITED"), "rate_limited");
    assert.equal(kind("SERVICE_UNAVAILABLE"), "unavailable");
    assert.equal(kind("NETWORK_ERROR"), "network");
    assert.equal(kind("INTERNAL_SERVER_ERROR"), "generic");
  });

  it("the catalogue has an Arabic message for every code (no Latin letters, no server text)", () => {
    const codes = [
      "ASSIGNMENT_REVISION_CONFLICT",
      "ASSIGNMENT_STATUS_CONFLICT",
      "ASSIGNMENT_LOCKED",
      "ASSIGNMENT_WORKSPACE_UNSUPPORTED",
      "ASSIGNMENT_CLOSED",
      "SUBMISSION_REVISION_CONFLICT",
      "SUBMISSION_GRADED",
      "SUBMISSION_INVALID",
      "GRADE_REVISION_CONFLICT",
      "SUBMISSION_FILE_TOO_LARGE",
      "SUBMISSION_FILE_INVALID_TYPE",
      "SUBMISSION_FILE_INVALID",
      "SUBMISSION_UPLOAD_INCOMPLETE",
    ] as const;
    for (const code of codes) {
      assert.ok((API_ERROR_CODES as readonly string[]).includes(code), code);
      assert.match(API_ERROR_MESSAGES[code], ARABIC, code);
      assert.doesNotMatch(API_ERROR_MESSAGES[code], /[A-Za-z]/, code);
    }
  });

  it("a conflict reports the revision it carries, only when sane", () => {
    assert.equal(conflictRevision({ details: { revision: 4 } }), 4);
    assert.equal(conflictRevision({ details: { revision: 0 } }), 0);
    assert.equal(conflictRevision({ details: { revision: -1 } }), null);
    assert.equal(conflictRevision({ details: { revision: "4" } }), null);
    assert.equal(conflictRevision({}), null);
    assert.equal(conflictRevision({ details: { gradeRevision: 2 } }, "gradeRevision"), 2);
    assert.equal(conflictRevision({ details: { revision: 2 } }, "gradeRevision"), null);
  });
});

describe("Arabic copy", () => {
  const strings = (value: unknown): string[] => {
    if (typeof value === "string") return [value];
    if (typeof value === "function") {
      const fn = value as (...args: unknown[]) => unknown;
      const out: unknown[] = [];
      for (const args of [[2, 5, 7], ["واجب", "س"], ["س", 1], [3]]) {
        try {
          out.push(fn(...args));
        } catch {
          // a helper that needs other arguments is covered by the other call shapes
        }
      }
      return out.flatMap(strings);
    }
    return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  };

  it("every visible string is Arabic (no Latin letters)", () => {
    // "PDF" is the one Latin word the Arabic UI keeps (the file type's name); helper calls made with a mismatched argument shape are skipped.
    const all = strings(ASSIGNMENT_COPY).filter((text) => !/undefined|NaN/.test(text));
    assert.ok(all.length > 100);
    for (const text of all) assert.doesNotMatch(text.replaceAll("PDF", ""), /[A-Za-z]/, text);
  });

  it("the copy states what the platform really does", () => {
    const text = JSON.stringify(ASSIGNMENT_COPY);
    assert.match(text, /الخادم/); // the server's clock decides the deadline
    assert.doesNotMatch(text, /إشعار|بريد إلكتروني|سيصلك/); // no notifications exist in this sprint
    assert.doesNotMatch(text, /تلقائي/); // grading is manual
  });

  it("field messages are the most specific first, then the generic ones", () => {
    assert.equal(assignmentFieldMessage("something.else", "too_short"), ASSIGNMENT_COPY.form.errors.too_short);
    assert.equal(gradeFieldMessage("something.else", "required"), ASSIGNMENT_COPY.form.errors.required);
    for (const path of ["title", "instructions", "maxScore", "dueAt"]) assert.match(assignmentFieldMessage(path, "required"), ARABIC);
    for (const path of ["score", "feedback"]) assert.match(gradeFieldMessage(path, "out_of_range"), ARABIC);
  });
});

describe("structure of the screens (source scans)", () => {
  const dir = join(SRC, "features", "assignments");
  const files = (sub = ""): string[] =>
    readdirSync(join(dir, sub), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(sub, entry.name)) : /\.(ts|tsx)$/.test(entry.name) ? [join(sub, entry.name)] : []));
  const source = (file: string) => readFileSync(join(dir, file), "utf8");
  const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("every route has a page wrapped in Suspense (static route, id in the query)", () => {
    const pages = ["teacher/groups/assignments", "teacher/groups/assignments/new", "teacher/groups/assignments/edit", "teacher/groups/assignments/results", "student/groups/assignments", "student/assignments/view"];
    for (const page of pages) {
      const file = join(SRC, "app", page, "page.tsx");
      assert.ok(existsSync(file), page);
      const text = readFileSync(file, "utf8");
      assert.match(text, /<Suspense/, page);
      assert.match(text, /export const metadata/, page);
    }
  });

  it("nothing is mocked, random, stored in the browser, or rendered as raw HTML", () => {
    for (const file of files()) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /dangerouslySetInnerHTML|innerHTML|localStorage|sessionStorage|indexedDB|document\.cookie/, file);
      assert.doesNotMatch(code, /Math\.random|faker|\bmock/i, file);
      assert.doesNotMatch(code, /\bTODO\b|FIXME|lorem/i, file);
    }
  });

  it("no screen reads or builds a storage key, a file path or a public file URL", () => {
    for (const file of files()) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /storageKey|\.local-storage|file:\/\/|blob:/i, file);
    }
    const types = stripComments(source("types.ts"));
    assert.doesNotMatch(types, /storageKey|checksum|userId|studentId/i);
  });

  it("state-changing requests are never retried automatically and run one at a time", () => {
    const api = stripComments(source("api.ts"));
    assert.doesNotMatch(api, /retry|setTimeout|setInterval/i);
    assert.equal((api.match(/new XMLHttpRequest\(/g) ?? []).length, 1);
    for (const file of ["components/assignment-form-views.tsx", "components/student-assignment-view.tsx", "components/teacher-assignment-results-view.tsx"]) {
      assert.match(stripComments(source(file)), /inFlight\.current/, file);
    }
  });

  it("publishing is confirmed in a dialog (it is one-way)", () => {
    const code = source("components/teacher-assignment-results-view.tsx");
    assert.match(code, /<ConfirmDialog/);
    assert.match(code, /publishAssignment\(/);
  });

  it("the upload reports real progress, supports cancelling, and a broken connection is never reported as success", () => {
    const api = stripComments(source("api.ts"));
    assert.match(api, /xhr\.upload\.onprogress/);
    assert.match(api, /abort: \(\) => xhr\.abort\(\)/);
    assert.match(api, /xhr\.withCredentials = true/);
    assert.match(api, /"application\/pdf"/);
    const student = stripComments(source("components/student-assignment-view.tsx"));
    assert.match(student, /uploadSubmissionPdf\(/);
    assert.match(student, /hasPdfSignature\(/);
    assert.match(student, /checkPdfFile\(/);
  });

  it("accessibility: labelled controls, live regions, focus handling, 44px targets", () => {
    const student = source("components/student-assignment-view.tsx");
    assert.match(student, /aria-live="polite"|role="status"/);
    assert.match(student, /role="progressbar"|<progress/);
    assert.match(student, /min-h-11/);
    const results = source("components/teacher-assignment-results-view.tsx");
    assert.match(results, /aria-live="polite"|role="status"/);
    assert.match(results, /min-h-11/);
    for (const file of files().filter((f) => f.endsWith(".tsx") && f.includes("view"))) assert.match(source(file), /tabIndex=\{-1\}|aria-label|<h1/, file);
  });

  it("RTL: logical spacing only (no left/right physical classes)", () => {
    for (const file of files().filter((f) => f.endsWith(".tsx"))) {
      const code = stripComments(source(file));
      assert.doesNotMatch(code, /\b(?:ml|mr|pl|pr)-\d|\b(?:left|right)-\d|text-(?:left|right)\b|\bspace-x-/, file);
    }
  });

  it("the API layer targets exactly the contract's endpoints", () => {
    const api = source("api.ts");
    for (const fragment of [
      "/teacher/groups/${enc(groupId)}/assignments",
      "/teacher/assignments/${enc(id)}`",
      "/teacher/assignments/${enc(id)}/update",
      "/teacher/assignments/${enc(id)}/publish",
      "/teacher/assignments/${enc(assignmentId)}/submissions/${enc(submissionId)}`",
      "/teacher/assignments/${enc(assignmentId)}/submissions/${enc(submissionId)}/grade",
      "/student/assignments/${enc(id)}`",
      "/student/assignments/${enc(id)}/submission`",
    ]) {
      assert.ok(api.includes(fragment), fragment);
    }
    assert.doesNotMatch(api, /\/admin\//); // there is no administrator route to assignments
  });

  it("the entry points are real links from the group (teacher) and the approved membership card (student); the landing page is untouched", () => {
    assert.match(read("features/groups/components/group-details-view.tsx"), /teacherAssignmentsHref\(group\.id\)/);
    assert.match(read("features/memberships/components/student-dashboard.tsx"), /studentGroupAssignmentsHref\(membership\.group\.id\)/);
    const landing = existsSync(join(SRC, "features", "landing")) ? readdirSync(join(SRC, "features", "landing"), { recursive: true }).map(String) : [];
    for (const file of landing.filter((f) => /\.(ts|tsx)$/.test(f))) assert.doesNotMatch(readFileSync(join(SRC, "features", "landing", file), "utf8"), /assignments|\/qa\b/i, file);
  });

  it("limits mirror the contract", () => {
    assert.deepEqual(ASSIGNMENT_LIMITS.title, { min: 3, max: 120 });
    assert.equal(ASSIGNMENT_LIMITS.instructions.max, 5000);
    assert.equal(ASSIGNMENT_LIMITS.submissionText.max, 10000);
    assert.equal(ASSIGNMENT_LIMITS.feedback.max, 2000);
    assert.deepEqual(ASSIGNMENT_LIMITS.maxScore, { min: 1, max: 100, default: 100 });
  });
});

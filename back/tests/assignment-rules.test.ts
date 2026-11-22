import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ASSIGNMENT_LIMITS } from "../src/modules/assignments/assignment.constants.js";
import { createAssignmentSchema, gradeSchema, submitTextSchema, updateAssignmentSchema, uploadQuerySchema } from "../src/modules/assignments/assignment.schemas.js";
import { isClosed, isValidScore, missingComponent, modeAllowsPdf, modeAllowsText, percentOfScore } from "../src/modules/assignments/assignment-rules.js";
import { ASSIGNMENT_INDEXES, ASSIGNMENT_INDEX_DEFINITIONS, REQUIRED_ASSIGNMENT_INDEXES, SUBMISSION_INDEXES } from "../src/modules/assignments/assignment-indexes.js";
import { assertIsolatedStorageRoots, createSubmissionStorage } from "../src/modules/assignments/submission-storage.js";
import { QA_LIMITS } from "../src/modules/qa/qa.constants.js";
import { editPostSchema, postBodySchema, studentCreateThreadSchema, teacherCreateThreadSchema } from "../src/modules/qa/qa.schemas.js";
import { QA_INDEX_DEFINITIONS, QA_POST_INDEXES, QA_THREAD_INDEXES, REQUIRED_QA_INDEXES } from "../src/modules/qa/qa-indexes.js";
import { mapZodIssues } from "../src/utils/validation.js";

/** Sprint 6 — the pure rules, the request schemas, the index definitions and the storage isolation (no database). */

const at = (iso: string) => new Date(iso);
const codes = (result: { success: boolean; error?: { issues: Parameters<typeof mapZodIssues>[0] } }) => (result.success || !result.error ? [] : mapZodIssues(result.error.issues).map((i) => `${i.path}:${i.code}`));

describe("deadline (S6-09): strict, server-authoritative", () => {
  const due = at("2030-01-01T12:00:00.000Z");
  it("dueAt itself is closed; one millisecond before is open; no deadline never closes", () => {
    expect(isClosed(due, at("2030-01-01T11:59:59.999Z"))).toBe(false);
    expect(isClosed(due, due)).toBe(true);
    expect(isClosed(due, at("2030-01-01T12:00:00.001Z"))).toBe(true);
    expect(isClosed(null, at("2099-01-01T00:00:00.000Z"))).toBe(false);
  });
});

describe("submission type (S6-07)", () => {
  it("which components each mode can carry", () => {
    expect([modeAllowsText("text"), modeAllowsPdf("text")]).toEqual([true, false]);
    expect([modeAllowsText("pdf"), modeAllowsPdf("pdf")]).toEqual([false, true]);
    expect([modeAllowsText("text_or_pdf"), modeAllowsPdf("text_or_pdf")]).toEqual([true, true]);
  });

  it("after a change the submission must still hold what the mode asks for", () => {
    expect(missingComponent("text", true, false)).toBeNull();
    expect(missingComponent("text", false, false)).toBe("missing_component");
    expect(missingComponent("pdf", false, true)).toBeNull();
    expect(missingComponent("pdf", true, false)).toBe("missing_component");
    expect(missingComponent("text_or_pdf", true, false)).toBeNull();
    expect(missingComponent("text_or_pdf", false, true)).toBeNull();
    expect(missingComponent("text_or_pdf", true, true)).toBeNull();
    expect(missingComponent("text_or_pdf", false, false)).toBe("missing_component");
  });
});

describe("grading (S6-12): integer score, half-up percent", () => {
  it("score range is 0..maxScore, whole numbers only", () => {
    expect(isValidScore(0, 100)).toBe(true);
    expect(isValidScore(100, 100)).toBe(true);
    expect(isValidScore(101, 100)).toBe(false);
    expect(isValidScore(-1, 100)).toBe(false);
    expect(isValidScore(7.5, 10)).toBe(false);
    expect(isValidScore(Number.NaN, 10)).toBe(false);
    expect(isValidScore(10, 10)).toBe(true);
    expect(isValidScore(11, 10)).toBe(false);
  });

  it("percentage follows the Sprint 5 half-up integer rule", () => {
    expect(percentOfScore(0, 10)).toBe(0);
    expect(percentOfScore(10, 10)).toBe(100);
    expect(percentOfScore(1, 8)).toBe(13); // 12.5 → 13
    expect(percentOfScore(3, 8)).toBe(38); // 37.5 → 38
    expect(percentOfScore(1, 3)).toBe(33);
    expect(percentOfScore(2, 3)).toBe(67);
    expect(percentOfScore(1, 200)).toBe(1); // 0.5 → 1
    expect(percentOfScore(50, 100)).toBe(50);
  });
});

describe("assignment request schemas (S6-06..S6-12)", () => {
  const base = { title: "  واجب   الجبر ", submissionMode: "text" };
  const parse = (body: unknown) => createAssignmentSchema.safeParse(body);

  it("accepts a minimal draft and applies the defaults (maxScore 100, no deadline, no instructions)", () => {
    const r = parse(base);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toMatchObject({ title: "واجب الجبر", instructions: null, submissionMode: "text", maxScore: 100, dueAt: null });
  });

  it("modes: exactly text, pdf, text_or_pdf", () => {
    for (const submissionMode of ["text", "pdf", "text_or_pdf"]) expect(parse({ ...base, submissionMode }).success, submissionMode).toBe(true);
    for (const submissionMode of ["file", "image", "", "TEXT", 1, null]) expect(parse({ ...base, submissionMode }).success, String(submissionMode)).toBe(false);
    expect(parse({ title: "واجب", maxScore: 10 }).success).toBe(false); // the submission type must be chosen
  });

  it("title 3–120 plain text; instructions ≤ 5000", () => {
    for (const title of ["", "ab", "س".repeat(121), "عنوان\u0007", "عنوان‮"]) expect(parse({ ...base, title }).success, title).toBe(false);
    expect(parse({ ...base, title: "س".repeat(120) }).success).toBe(true);
    expect(parse({ ...base, instructions: "س".repeat(ASSIGNMENT_LIMITS.instructions.max + 1) }).success).toBe(false);
    expect(parse({ ...base, instructions: "س".repeat(ASSIGNMENT_LIMITS.instructions.max) }).success).toBe(true);
    expect(parse({ ...base, instructions: "  " })).toMatchObject({ success: true, data: { instructions: null } });
    expect(parse({ ...base, instructions: "سطر\r\nثان" })).toMatchObject({ success: true, data: { instructions: "سطر\nثان" } });
  });

  it("maxScore is an integer 1–100", () => {
    for (const maxScore of [1, 50, 100]) expect(parse({ ...base, maxScore }).success, String(maxScore)).toBe(true);
    for (const maxScore of [0, 101, -5, 2.5, "10", null]) expect(parse({ ...base, maxScore }).success, String(maxScore)).toBe(false);
  });

  it("dueAt is a real ISO-8601 UTC instant or null", () => {
    expect(parse({ ...base, dueAt: "2030-01-01T10:00:00Z" }).success).toBe(true);
    expect(parse({ ...base, dueAt: "2030-01-01T10:00:00.250Z" }).success).toBe(true);
    expect(parse({ ...base, dueAt: null }).success).toBe(true);
    for (const dueAt of ["2030-01-01", "2030-01-01T10:00:00", "2030-01-01T10:00:00+02:00", "2030-02-30T10:00:00Z", "tomorrow", 5]) {
      expect(parse({ ...base, dueAt }).success, String(dueAt)).toBe(false);
    }
  });

  it("refuses every field the client must never decide", () => {
    for (const key of ["groupId", "teacherId", "status", "revision", "lockedAt", "publishedAt", "studentId", "workspaceId", "attachments"]) {
      expect(codes(parse({ ...base, [key]: "x" })), key).toContain(`${key}:unrecognized_key`);
    }
  });

  it("update needs a positive integer revision", () => {
    expect(updateAssignmentSchema.safeParse(base).success).toBe(false);
    expect(updateAssignmentSchema.safeParse({ ...base, revision: 0 }).success).toBe(false);
    expect(updateAssignmentSchema.safeParse({ ...base, revision: 1 }).success).toBe(true);
  });
});

describe("submission and grading schemas (S6-08, S6-11, S6-12)", () => {
  it("text submission: revision 0 = create; blank text is null; ≤ 10000; strict", () => {
    expect(submitTextSchema.safeParse({ revision: 0, text: "إجابتي" })).toMatchObject({ success: true, data: { revision: 0, text: "إجابتي" } });
    expect(submitTextSchema.safeParse({ revision: 3, text: "  " })).toMatchObject({ success: true, data: { text: null } });
    expect(submitTextSchema.safeParse({ revision: 0, text: "س".repeat(ASSIGNMENT_LIMITS.submissionText.max) }).success).toBe(true);
    expect(submitTextSchema.safeParse({ revision: 0, text: "س".repeat(ASSIGNMENT_LIMITS.submissionText.max + 1) }).success).toBe(false);
    expect(submitTextSchema.safeParse({ revision: -1, text: "x" }).success).toBe(false);
    expect(submitTextSchema.safeParse({ revision: 1.5, text: "x" }).success).toBe(false);
    expect(submitTextSchema.safeParse({ text: "x" }).success).toBe(false);
    expect(submitTextSchema.safeParse({ revision: 0, text: "x\u0007" }).success).toBe(false);
    for (const key of ["status", "score", "feedback", "studentId", "submittedAt", "storageKey", "file", "gradeRevision"]) {
      expect(submitTextSchema.safeParse({ revision: 0, text: "x", [key]: 1 }).success, key).toBe(false);
    }
  });

  it("grade: both revisions, an integer score, optional feedback ≤ 2000", () => {
    const ok = { revision: 1, gradeRevision: 0, score: 80 };
    expect(gradeSchema.safeParse(ok)).toMatchObject({ success: true, data: { score: 80, feedback: null } });
    expect(gradeSchema.safeParse({ ...ok, feedback: "أحسنت" })).toMatchObject({ success: true, data: { feedback: "أحسنت" } });
    expect(gradeSchema.safeParse({ ...ok, feedback: "س".repeat(ASSIGNMENT_LIMITS.feedback.max + 1) }).success).toBe(false);
    for (const score of [-1, 101, 7.5, "80", null]) expect(gradeSchema.safeParse({ ...ok, score }).success, String(score)).toBe(false);
    expect(gradeSchema.safeParse({ revision: 1, gradeRevision: 0 }).success).toBe(false); // the score is mandatory
    expect(gradeSchema.safeParse({ gradeRevision: 0, score: 5 }).success).toBe(false);
    expect(gradeSchema.safeParse({ ...ok, gradeRevision: -1 }).success).toBe(false);
    for (const key of ["status", "percent", "gradedAt", "maxScore", "studentId"]) expect(gradeSchema.safeParse({ ...ok, [key]: 1 }).success, key).toBe(false);
  });

  it("upload query: a numeric revision, a bounded file name, nothing else", () => {
    expect(uploadQuerySchema.safeParse({ revision: "0" })).toMatchObject({ success: true, data: { revision: 0 } });
    expect(uploadQuerySchema.safeParse({ revision: "12", filename: "حل.pdf" }).success).toBe(true);
    for (const revision of ["", "-1", "01", "1.5", "abc", "1e3", "99999999999"]) expect(uploadQuerySchema.safeParse({ revision }).success, revision).toBe(false);
    expect(uploadQuerySchema.safeParse({ revision: "1", filename: "x".repeat(401) }).success).toBe(false);
    expect(uploadQuerySchema.safeParse({ revision: "1", storageKey: "a" }).success).toBe(false);
  });
});

describe("private Q&A schemas (S6-10, S6-22b)", () => {
  const ID = "a".repeat(24);
  it("a student's question: group, title 3–120, body 1–3000 plain text, strict", () => {
    expect(studentCreateThreadSchema.safeParse({ groupId: ID, title: "  سؤال   عن الدرس ", body: "ما المقصود بالمعادلة؟" })).toMatchObject({ success: true, data: { title: "سؤال عن الدرس" } });
    for (const title of ["", "ab", "س".repeat(121), "عنوان\u0007"]) expect(studentCreateThreadSchema.safeParse({ groupId: ID, title, body: "x" }).success, title).toBe(false);
    for (const body of ["", "   ", "س".repeat(QA_LIMITS.body.max + 1), "نص\u0007", "نص‮"]) expect(studentCreateThreadSchema.safeParse({ groupId: ID, title: "عنوان", body }).success, body.slice(0, 8)).toBe(false);
    expect(studentCreateThreadSchema.safeParse({ groupId: ID, title: "عنوان", body: "س".repeat(QA_LIMITS.body.max) }).success).toBe(true);
    expect(studentCreateThreadSchema.safeParse({ groupId: "x", title: "عنوان", body: "نص" }).success).toBe(false);
    for (const key of ["studentId", "teacherId", "authorId", "authorRole", "createdBy", "deletedBy", "attachments", "lessonId", "workspaceId", "public"]) {
      expect(studentCreateThreadSchema.safeParse({ groupId: ID, title: "عنوان", body: "نص", [key]: "x" }).success, key).toBe(false);
    }
  });

  it("a teacher's thread names a MEMBERSHIP, never a user id", () => {
    expect(teacherCreateThreadSchema.safeParse({ membershipId: ID, title: "متابعة", body: "نص" }).success).toBe(true);
    expect(teacherCreateThreadSchema.safeParse({ membershipId: ID, studentId: ID, title: "متابعة", body: "نص" }).success).toBe(false);
    expect(teacherCreateThreadSchema.safeParse({ title: "متابعة", body: "نص" }).success).toBe(false);
  });

  it("replies and edits", () => {
    expect(postBodySchema.safeParse({ body: "رد" }).success).toBe(true);
    expect(postBodySchema.safeParse({ body: "رد", title: "x" }).success).toBe(false);
    expect(editPostSchema.safeParse({ revision: 1, body: "معدّل" }).success).toBe(true);
    expect(editPostSchema.safeParse({ revision: 0, body: "معدّل" }).success).toBe(false);
    expect(editPostSchema.safeParse({ body: "معدّل" }).success).toBe(false);
    expect(editPostSchema.safeParse({ revision: 1, body: "x", title: "تغيير العنوان" }).success).toBe(false); // the title is immutable
  });

  it("the rate limit is the approved 20 new posts per hour", () => {
    expect(QA_LIMITS.studentPostsPerHour).toBe(20);
  });
});

describe("index definitions (S6-04)", () => {
  it("assignments: one list index; submissions: the unique pair + the teacher's list", () => {
    expect(ASSIGNMENT_INDEXES.map((i) => i.name)).toEqual(["groupId_1_status_1__id_-1"]);
    expect(SUBMISSION_INDEXES.map((i) => i.name)).toEqual(["assignmentId_1_studentId_1", "assignmentId_1__id_1"]);
    expect([...ASSIGNMENT_INDEXES, ...SUBMISSION_INDEXES].filter((i) => i.unique).map((i) => i.name)).toEqual(["assignmentId_1_studentId_1"]);
    expect(ASSIGNMENT_INDEX_DEFINITIONS.map((d) => d.collection)).toEqual(["assignments", "assignmentSubmissions"]);
    expect(REQUIRED_ASSIGNMENT_INDEXES.map((r) => `${r.collection}.${r.name}`)).toEqual(["assignments.groupId_1_status_1__id_-1", "assignmentSubmissions.assignmentId_1_studentId_1"]);
  });

  it("Q&A: two thread indexes and the post order index; none unique, none TTL, none partial", () => {
    expect(QA_THREAD_INDEXES.map((i) => i.name)).toEqual(["groupId_1_lastPostAt_-1__id_-1", "groupId_1_studentId_1_lastPostAt_-1__id_-1"]);
    expect(QA_POST_INDEXES.map((i) => i.name)).toEqual(["threadId_1__id_1"]);
    expect(QA_INDEX_DEFINITIONS.map((d) => d.collection)).toEqual(["qaThreads", "qaPosts"]);
    expect(REQUIRED_QA_INDEXES).toHaveLength(3);
    for (const spec of [...ASSIGNMENT_INDEXES, ...SUBMISSION_INDEXES, ...QA_THREAD_INDEXES, ...QA_POST_INDEXES]) {
      expect(spec).not.toHaveProperty("expireAfterSeconds"); // nothing is auto-deleted
      expect(spec).not.toHaveProperty("partialFilterExpression");
    }
  });
});

describe("submission storage isolation (S6-20)", () => {
  it("refuses roots that are equal or inside each other's tmp / pdf", () => {
    const content = join(tmpdir(), "alnajah-iso", "content");
    expect(() => assertIsolatedStorageRoots(content, content)).toThrow(/separate/);
    expect(() => assertIsolatedStorageRoots(content, join(content, "pdf"))).toThrow(/separate/);
    expect(() => assertIsolatedStorageRoots(content, join(content, "pdf", "submissions"))).toThrow(/separate/);
    expect(() => assertIsolatedStorageRoots(content, join(content, "tmp", "x"))).toThrow(/separate/);
    // the lesson root inside the submission root's own pdf / tmp
    const submissions = join(tmpdir(), "alnajah-iso", "subs");
    expect(() => assertIsolatedStorageRoots(join(submissions, "pdf", "lessons"), submissions)).toThrow(/separate/);
    expect(() => assertIsolatedStorageRoots(join(submissions, "tmp"), submissions)).toThrow(/separate/);
  });

  it("accepts the default layout (a sibling `submissions` folder inside the lesson root) and unrelated folders", () => {
    const content = join(tmpdir(), "alnajah-iso", "local-storage");
    expect(() => assertIsolatedStorageRoots(content, join(content, "submissions"))).not.toThrow();
    expect(() => assertIsolatedStorageRoots(content, join(tmpdir(), "alnajah-iso", "elsewhere"))).not.toThrow();
    expect(() => assertIsolatedStorageRoots(content, join(tmpdir(), "alnajah-iso", "local-storage-2"))).not.toThrow(); // a name prefix is not containment
  });

  it("createSubmissionStorage enforces it and otherwise builds a normal storage", () => {
    const content = mkdtempSync(join(tmpdir(), "alnajah-iso-"));
    expect(() => createSubmissionStorage(content, content)).toThrow(/separate/);
    expect(() => createSubmissionStorage(join(content, "pdf"), content)).toThrow(/separate/);
    const ok = createSubmissionStorage(join(content, "submissions"), content);
    expect(ok.root.endsWith("submissions")).toBe(true);
    expect(ok.newKey()).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("the API error codes and the frontend catalogue stay in step (Sprint 6 contract section 10)", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

  it("every code the assignments and Q&A APIs can answer exists in the frontend's code list and has an Arabic message there", () => {
    const codes = [
      ...read("src/modules/assignments/assignment.errors.ts").matchAll(/new AppError\(\d{3}, "([A-Z_]+)"/g),
      ...read("src/modules/qa/qa.errors.ts").matchAll(/new AppError\(\d{3}, "([A-Z_]+)"/g),
    ].map((m) => m[1] as string);
    expect(codes.length).toBeGreaterThanOrEqual(15);
    const frontTypes = read("../front/src/features/auth/types.ts");
    const frontMessages = read("../front/src/features/auth/messages.ts");
    for (const code of new Set(codes)) {
      expect(frontTypes, code).toContain(`"${code}"`);
      expect(frontMessages, code).toContain(`  ${code}: "`);
    }
  });
});

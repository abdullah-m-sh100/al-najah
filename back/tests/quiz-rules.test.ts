import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Types } from "mongoose";
import { describe, expect, it } from "vitest";

import { QUIZ_LIMITS } from "../src/modules/quizzes/quiz.constants.js";
import { attemptDeadline, availabilityOf, buildQuestions, gradeAnswers, isPastDeadline, percentOf, resultReleased, sameAnswers, totalPointsOf } from "../src/modules/quizzes/quiz-rules.js";
import { mapZodIssues } from "../src/utils/validation.js";
import { createQuizSchema, saveAnswersSchema, updateQuizSchema } from "../src/modules/quizzes/quiz.schemas.js";

/** Sprint 5 — the pure rules and the request schemas (contract §5–§9, §15). No database. */

const at = (iso: string) => new Date(iso);
const oid = () => new Types.ObjectId();

describe("percentOf: whole percent, half up, integers only (Q-8)", () => {
  it("covers the zero and the maximum score", () => {
    expect(percentOf(0, 10)).toBe(0);
    expect(percentOf(10, 10)).toBe(100);
    expect(percentOf(7, 7)).toBe(100);
  });

  it("rounds exact halves UP", () => {
    expect(percentOf(1, 8)).toBe(13); // 12.5
    expect(percentOf(3, 8)).toBe(38); // 37.5
    expect(percentOf(5, 8)).toBe(63); // 62.5
    expect(percentOf(7, 8)).toBe(88); // 87.5
    expect(percentOf(1, 200)).toBe(1); // 0.5
    expect(percentOf(1, 400)).toBe(0); // 0.25
  });

  it("rounds non-halves to the nearest", () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(2, 3)).toBe(67);
    expect(percentOf(199, 200)).toBe(100); // 99.5
    expect(percentOf(198, 200)).toBe(99);
    expect(percentOf(1, 7)).toBe(14); // 14.28
  });

  it("is safe for degenerate input and never exceeds 100", () => {
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(5, 0)).toBe(0);
    expect(percentOf(-1, 10)).toBe(0);
    expect(percentOf(1.5, 10)).toBe(0);
    expect(percentOf(11, 10)).toBe(100);
  });
});

describe("gradeAnswers: deterministic, server-side, no negative marking", () => {
  const questions = buildQuestions([
    { type: "mcq", text: "س1", options: [{ text: "أ" }, { text: "ب" }, { text: "ج" }], correctIndex: 1, points: 3 },
    { type: "true_false", text: "س2", correct: true, points: 2 },
    { type: "true_false", text: "س3", correct: false, points: 5 },
  ]);
  const [q1, q2, q3] = questions;
  if (!q1 || !q2 || !q3) throw new Error("fixture");
  const pick = (q: typeof q1, index: number) => ({ questionId: q.id, optionId: (q.options[index] as { id: Types.ObjectId }).id });

  it("sums the points of the correct answers only", () => {
    expect(gradeAnswers(questions, [pick(q1, 1), pick(q2, 0), pick(q3, 1)])).toEqual({ earnedPoints: 10, maxPoints: 10, percent: 100 });
    expect(gradeAnswers(questions, [pick(q1, 1), pick(q2, 1), pick(q3, 0)])).toEqual({ earnedPoints: 3, maxPoints: 10, percent: 30 });
  });

  it("gives 0 for wrong and unanswered questions (no negative marking)", () => {
    expect(gradeAnswers(questions, [])).toEqual({ earnedPoints: 0, maxPoints: 10, percent: 0 });
    expect(gradeAnswers(questions, [pick(q1, 0), pick(q2, 1), pick(q3, 0)])).toEqual({ earnedPoints: 0, maxPoints: 10, percent: 0 });
  });

  it("ignores answers to unknown questions and options", () => {
    expect(gradeAnswers(questions, [{ questionId: oid(), optionId: oid() }, { questionId: q1.id, optionId: oid() }])).toEqual({ earnedPoints: 0, maxPoints: 10, percent: 0 });
  });

  it("uses the stored key: true/false store fixed Arabic options and the right correct id", () => {
    expect(q2.options.map((o) => o.text)).toEqual(["true", "false"]);
    expect(q2.correctOptionId.toString()).toBe((q2.options[0] as { id: Types.ObjectId }).id.toString());
    expect(q3.correctOptionId.toString()).toBe((q3.options[1] as { id: Types.ObjectId }).id.toString());
    expect(totalPointsOf(questions)).toBe(10);
  });

  it("counts a maximum-size quiz exactly (50 × 100 points)", () => {
    const big = buildQuestions(Array.from({ length: 50 }, () => ({ type: "true_false" as const, text: "س", correct: true, points: 100 })));
    const all = big.map((q) => ({ questionId: q.id, optionId: q.correctOptionId }));
    expect(gradeAnswers(big, all)).toEqual({ earnedPoints: 5000, maxPoints: 5000, percent: 100 });
    expect(gradeAnswers(big, all.slice(0, 25))).toEqual({ earnedPoints: 2500, maxPoints: 5000, percent: 50 });
  });
});

describe("availability, deadline and result release (Q-5, Q-6, Q-7)", () => {
  const opens = at("2030-01-01T10:00:00.000Z");
  const closes = at("2030-01-01T12:00:00.000Z");

  it("availability: closesAt itself is closed, opensAt itself is open, no window = open", () => {
    expect(availabilityOf({ opensAt: opens, closesAt: closes }, at("2030-01-01T09:59:59.999Z"))).toBe("scheduled");
    expect(availabilityOf({ opensAt: opens, closesAt: closes }, opens)).toBe("open");
    expect(availabilityOf({ opensAt: opens, closesAt: closes }, at("2030-01-01T11:59:59.999Z"))).toBe("open");
    expect(availabilityOf({ opensAt: opens, closesAt: closes }, closes)).toBe("closed");
    expect(availabilityOf({ opensAt: null, closesAt: null }, at("1999-01-01T00:00:00.000Z"))).toBe("open");
    expect(availabilityOf({ opensAt: opens, closesAt: null }, at("2099-01-01T00:00:00.000Z"))).toBe("open");
  });

  it("deadline is the EARLIER of duration and closesAt, and none when neither applies", () => {
    const started = at("2030-01-01T11:30:00.000Z");
    expect(attemptDeadline(started, 20, closes)?.toISOString()).toBe("2030-01-01T11:50:00.000Z"); // duration earlier
    expect(attemptDeadline(started, 60, closes)?.toISOString()).toBe("2030-01-01T12:00:00.000Z"); // close earlier
    expect(attemptDeadline(started, 30, closes)?.toISOString()).toBe("2030-01-01T12:00:00.000Z"); // equal
    expect(attemptDeadline(started, 15, null)?.toISOString()).toBe("2030-01-01T11:45:00.000Z");
    expect(attemptDeadline(started, null, closes)?.toISOString()).toBe("2030-01-01T12:00:00.000Z");
    expect(attemptDeadline(started, null, null)).toBeNull();
  });

  it("the cutoff is exclusive on the saving side", () => {
    const deadline = at("2030-01-01T11:50:00.000Z");
    expect(isPastDeadline(deadline, at("2030-01-01T11:49:59.999Z"))).toBe(false);
    expect(isPastDeadline(deadline, deadline)).toBe(true);
    expect(isPastDeadline(null, at("2099-01-01T00:00:00.000Z"))).toBe(false);
  });

  it("result release: never before finalisation, immediate vs after_close", () => {
    expect(resultReleased("immediate", false, null, closes)).toBe(false);
    expect(resultReleased("immediate", true, null, at("2030-01-01T09:00:00.000Z"))).toBe(true);
    expect(resultReleased("after_close", true, closes, at("2030-01-01T11:59:59.999Z"))).toBe(false);
    expect(resultReleased("after_close", true, closes, closes)).toBe(true);
    expect(resultReleased("after_close", true, null, at("2099-01-01T00:00:00.000Z"))).toBe(false); // undefined release time: never
  });
});

describe("sameAnswers (idempotent retry detection)", () => {
  it("is order-insensitive and exact", () => {
    const a = { questionId: oid(), optionId: oid() };
    const b = { questionId: oid(), optionId: oid() };
    expect(sameAnswers([a, b], [b, a])).toBe(true);
    expect(sameAnswers([a], [a, b])).toBe(false);
    expect(sameAnswers([a], [{ ...a, optionId: oid() }])).toBe(false);
    expect(sameAnswers([], [])).toBe(true);
  });
});

describe("quiz request schemas (contract §6, §15)", () => {
  const mcq = { type: "mcq", text: "ما عاصمة مصر؟", options: [{ text: "القاهرة" }, { text: "الإسكندرية" }], correctIndex: 0 };
  const parse = (body: unknown) => createQuizSchema.safeParse(body);
  const codes = (body: unknown) => {
    const result = parse(body);
    return result.success ? [] : mapZodIssues(result.error.issues).map((i) => `${i.path}:${i.code}`);
  };

  it("accepts a minimal draft and applies the defaults", () => {
    const result = parse({ title: "  اختبار   الجبر " });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject({ title: "اختبار الجبر", description: null, opensAt: null, closesAt: null, durationMinutes: null, resultRelease: "immediate", questions: [] });
  });

  it("accepts mcq and true/false questions with default points 1", () => {
    const result = parse({ title: "اختبار", questions: [mcq, { type: "true_false", text: "الأرض كروية", correct: true, points: 5 }] });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.questions.map((q) => q.points)).toEqual([1, 5]);
  });

  it("refuses unknown types and every field that would let the client decide the key, ids or status", () => {
    expect(parse({ title: "اختبار", questions: [{ type: "essay", text: "س" }] }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: [{ type: "multi", text: "س", options: [{ text: "أ" }, { text: "ب" }], correctIndexes: [0, 1] }] }).success).toBe(false);
    for (const key of ["groupId", "teacherId", "status", "revision", "totalPoints", "lockedAt", "id"]) {
      expect(codes({ title: "اختبار", [key]: "x" }), key).toContain(`${key}:unrecognized_key`);
    }
    for (const key of ["id", "correctOptionId", "score"]) {
      expect(codes({ title: "اختبار", questions: [{ ...mcq, [key]: "x" }] }), key).toContain(`questions.0.${key}:unrecognized_key`);
    }
  });

  it("validates question and option bounds, points and the correct index", () => {
    expect(parse({ title: "اختبار", questions: [{ ...mcq, options: [{ text: "فقط واحد" }], correctIndex: 0 }] }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: [{ ...mcq, options: Array.from({ length: 7 }, (_, i) => ({ text: `خيار ${i}` })) }] }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: [{ ...mcq, options: Array.from({ length: 6 }, (_, i) => ({ text: `خيار ${i}` })), correctIndex: 5 }] }).success).toBe(true);
    expect(codes({ title: "اختبار", questions: [{ ...mcq, correctIndex: 2 }] })).toContain("questions.0.correctIndex:out_of_range");
    expect(codes({ title: "اختبار", questions: [{ ...mcq, correctIndex: -1 }] })).toContain("questions.0.correctIndex:out_of_range");
    expect(codes({ title: "اختبار", questions: [{ ...mcq, correctIndex: 0.5 }] })).toContain("questions.0.correctIndex:invalid_type");
    for (const points of [0, 101, 1.5, -2]) expect(parse({ title: "اختبار", questions: [{ ...mcq, points }] }).success, String(points)).toBe(false);
    for (const points of [1, 100]) expect(parse({ title: "اختبار", questions: [{ ...mcq, points }] }).success, String(points)).toBe(true);
    expect(parse({ title: "اختبار", questions: [{ ...mcq, text: "" }] }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: [{ ...mcq, text: "س".repeat(QUIZ_LIMITS.questionText.max + 1) }] }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: [{ ...mcq, options: [{ text: "أ\nب" }, { text: "ج" }] }] }).success).toBe(true); // collapsed to one line
    expect(parse({ title: "اختبار", questions: Array.from({ length: 51 }, () => mcq) }).success).toBe(false);
    expect(parse({ title: "اختبار", questions: Array.from({ length: 50 }, () => mcq) }).success).toBe(true);
  });

  it("validates title and description like lessons", () => {
    for (const title of ["", "ab", "س".repeat(121), "عنوان\u0007", "عنوان‮"]) expect(parse({ title }).success, title).toBe(false);
    expect(parse({ title: "اختبار", description: "س".repeat(3001) }).success).toBe(false);
    expect(parse({ title: "اختبار", description: "  " })).toMatchObject({ success: true, data: { description: null } });
  });

  it("validates dates as real UTC instants and their order (Q-6)", () => {
    expect(parse({ title: "اختبار", opensAt: "2030-01-01T10:00:00Z", closesAt: "2030-01-01T11:00:00.500Z" }).success).toBe(true);
    for (const bad of ["2030-01-01", "2030-01-01T10:00:00", "2030-01-01T10:00:00+02:00", "2030-02-30T10:00:00Z", "not a date", "2030-01-01 10:00:00Z"]) {
      expect(codes({ title: "اختبار", opensAt: bad }), bad).toContain("opensAt:invalid_format");
    }
    expect(codes({ title: "اختبار", opensAt: "2030-01-01T11:00:00Z", closesAt: "2030-01-01T10:00:00Z" })).toContain("closesAt:out_of_range");
    expect(codes({ title: "اختبار", opensAt: "2030-01-01T10:00:00Z", closesAt: "2030-01-01T10:00:00Z" })).toContain("closesAt:out_of_range");
    expect(parse({ title: "اختبار", opensAt: "2030-01-01T10:00:00Z" }).success).toBe(true);
  });

  it("after_close needs closesAt: an undefined release time is refused (Q-7)", () => {
    expect(codes({ title: "اختبار", resultRelease: "after_close" })).toContain("resultRelease:invalid_format");
    expect(parse({ title: "اختبار", resultRelease: "after_close", closesAt: "2030-01-01T10:00:00Z" }).success).toBe(true);
    expect(parse({ title: "اختبار", resultRelease: "manual" }).success).toBe(false);
  });

  it("validates the optional duration (1–600 whole minutes)", () => {
    expect(parse({ title: "اختبار", durationMinutes: 1 }).success).toBe(true);
    expect(parse({ title: "اختبار", durationMinutes: 600 }).success).toBe(true);
    expect(parse({ title: "اختبار", durationMinutes: null }).success).toBe(true);
    for (const durationMinutes of [0, 601, -5, 1.5, "30"]) expect(parse({ title: "اختبار", durationMinutes }).success, String(durationMinutes)).toBe(false);
  });

  it("update needs a positive integer revision", () => {
    expect(updateQuizSchema.safeParse({ title: "اختبار" }).success).toBe(false);
    expect(updateQuizSchema.safeParse({ revision: 0, title: "اختبار" }).success).toBe(false);
    expect(updateQuizSchema.safeParse({ revision: 1, title: "اختبار" }).success).toBe(true);
  });

  it("answers: strict, 24-hex ids, no duplicate question, bounded", () => {
    const q = "a".repeat(24);
    const o = "b".repeat(24);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [{ questionId: q, optionId: o }] }).success).toBe(true);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [] }).success).toBe(true);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [{ questionId: q, optionId: o }, { questionId: q, optionId: o }] }).success).toBe(false);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [{ questionId: "x", optionId: o }] }).success).toBe(false);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [{ questionId: q, optionId: { $ne: null } }] }).success).toBe(false);
    for (const forbidden of ["score", "earnedPoints", "percent", "status", "submittedAt", "studentId", "deadlineAt"]) {
      expect(saveAnswersSchema.safeParse({ revision: 1, answers: [], [forbidden]: 1 }).success, forbidden).toBe(false);
    }
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: [{ questionId: q, optionId: o, correct: true }] }).success).toBe(false);
    expect(saveAnswersSchema.safeParse({ revision: 1, answers: Array.from({ length: 51 }, (_, i) => ({ questionId: i.toString(16).padStart(24, "0"), optionId: o })) }).success).toBe(false);
  });
});

describe("the API error codes and the frontend catalogue stay in step (contract §10)", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

  it("every code the quiz API can answer exists in the frontend's code list and has an Arabic message there", () => {
    const codes = [...read("src/modules/quizzes/quiz.errors.ts").matchAll(/new AppError\(\d{3}, "([A-Z_]+)"/g)].map((m) => m[1] as string);
    expect(codes.length).toBeGreaterThanOrEqual(10);
    const frontTypes = read("../front/src/features/auth/types.ts");
    const frontMessages = read("../front/src/features/auth/messages.ts");
    for (const code of new Set(codes)) {
      expect(frontTypes, code).toContain(`"${code}"`);
      expect(frontMessages, code).toContain(`  ${code}: "`);
    }
  });
});

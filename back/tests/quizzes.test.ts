import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { QuizAttempt } from "../src/modules/quizzes/models/quiz-attempt.model.js";
import { Quiz } from "../src/modules/quizzes/models/quiz.model.js";
import { createQuizIndexGuard } from "../src/modules/quizzes/quiz-access.js";
import { createSessionFor, createUser, DAY, HOUR } from "./helpers/auth-fixtures.js";
import { adultStudent, groupOf, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 5 — quizzes, attempts, autosave, timer, grading and result release (contract §4–§12). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const MINUTE = 60_000;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

describe.skipIf(!reachable)("quizzes API on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let B: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init(), Quiz.init(), QuizAttempt.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes(), Quiz.createIndexes(), QuizAttempt.createIndexes()]);
    h = studentHarness();
    A = await teacherWithGroup("الرياضيات للصف العاشر");
    B = await teacherWithGroup("الفيزياء للصف الحادي عشر");
    tokenA = (await createSessionFor(h.sessions, A.teacher._id)).token;
    tokenB = (await createSessionFor(h.sessions, B.teacher._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  // ------------------------------------------------------------------ fixtures
  const mcq = (over: Record<string, unknown> = {}) => ({ type: "mcq", text: "ما ناتج ٢ + ٢؟", options: [{ text: "٣" }, { text: "٤" }, { text: "٥" }], correctIndex: 1, points: 3, ...over });
  const tf = (over: Record<string, unknown> = {}) => ({ type: "true_false", text: "الأرض كروية الشكل", correct: true, points: 2, ...over });
  const quizBody = (over: Record<string, unknown> = {}) => ({ title: "اختبار الجبر الأول", description: "اقرأ الأسئلة بتمعّن", questions: [mcq(), tf()], ...over });
  const iso = (ms: number) => new Date(h.clock.now().getTime() + ms).toISOString();

  const T = (path: string) => `/api/v1/teacher${path}`;
  const S = (path: string) => `/api/v1/student/quizzes${path}`;

  async function createQuiz(over: Record<string, unknown> = {}, token = tokenA, groupId = A.group._id.toString()) {
    return h.post(T(`/groups/${groupId}/quizzes`), quizBody(over), token);
  }
  /** A published quiz (the teacher DTO WITH the key). */
  async function published(over: Record<string, unknown> = {}, token = tokenA, groupId = A.group._id.toString()): Promise<Json> {
    const created = await createQuiz(over, token, groupId);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const pub = await h.post(T(`/quizzes/${created.body.data.quiz.id}/publish`), { revision: 1 }, token);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    return (await h.get(T(`/quizzes/${created.body.data.quiz.id}`), token)).body.data.quiz;
  }

  async function approvedStudent(groupId = A.group._id, teacherId = A.teacher._id, name = "سارة أحمد علي") {
    const s = await adultStudent(name);
    const m = await Membership.create({ groupId, studentId: s._id, teacherId, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });
    await Group.updateOne({ _id: groupId }, { $push: { seats: { membershipId: m._id, reservedAt: new Date() } } });
    return { student: s, membership: m, token: (await createSessionFor(h.sessions, s._id)).token };
  }

  /** The answers for a teacher quiz DTO: `pick(i)` returns the option index chosen for question i (null = unanswered). */
  const answersOf = (quiz: Json, pick: (i: number, q: Json) => number | "correct" | null) =>
    quiz.questions.flatMap((q: Json, i: number) => {
      const choice = pick(i, q);
      if (choice === null) return [];
      return [{ questionId: q.id, optionId: choice === "correct" ? q.correctOptionId : q.options[choice].id }];
    });
  const allCorrect = (quiz: Json) => answersOf(quiz, () => "correct");

  const start = (quizId: string, token: string) => h.post(S(`/${quizId}/start`), {}, token);
  const save = (quizId: string, token: string, revision: number, answers: unknown[]) => h.post(S(`/${quizId}/attempt/answers`), { revision, answers }, token);
  const submit = (quizId: string, token: string, revision: number, answers: unknown[]) => h.post(S(`/${quizId}/attempt/submit`, ), { revision, answers }, token);
  const result = (quizId: string, token: string) => h.get(S(`/${quizId}/result`), token);

  // ================================================================== teacher: create, edit, publish
  describe("teacher management", () => {
    it("creates a draft: 201, ids assigned by the server, the key visible to its owner only, no workspaceId, immutable owner fields", async () => {
      const res = await createQuiz();
      expect(res.status).toBe(201);
      const quiz = res.body.data.quiz;
      expect(quiz).toMatchObject({ title: "اختبار الجبر الأول", status: "draft", revision: 1, locked: false, questionCount: 2, totalPoints: 5, availability: "open", resultRelease: "immediate", participation: { started: 0, submitted: 0 } });
      expect(quiz.questions).toHaveLength(2);
      expect(quiz.questions[0].options.map((o: Json) => o.text)).toEqual(["٣", "٤", "٥"]);
      expect(quiz.questions[0].correctOptionId).toBe(quiz.questions[0].options[1].id);
      expect(quiz.questions[1].options.map((o: Json) => o.text)).toEqual(["true", "false"]);
      const stored = await Quiz.collection.findOne({ _id: new Types.ObjectId(quiz.id) });
      expect(String(stored?.teacherId)).toBe(A.teacher._id.toString());
      expect(String(stored?.groupId)).toBe(A.group._id.toString());
      expect(stored).not.toHaveProperty("workspaceId");
      expect(stored?.lockedAt).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(/teacherId|groupId|schemaVersion|"__v"|lockedAt/);
    });

    it("refuses invalid input and injected fields; nothing is stored", async () => {
      const group = A.group._id.toString();
      for (const body of [{ title: "" }, { title: "ab" }, quizBody({ questions: [mcq({ correctIndex: 9 })] }), quizBody({ resultRelease: "after_close" }), quizBody({ opensAt: "2030-01-01T10:00:00Z", closesAt: "2030-01-01T09:00:00Z" })]) {
        expect((await h.post(T(`/groups/${group}/quizzes`), body, tokenA)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
      }
      for (const key of ["groupId", "teacherId", "status", "lockedAt", "totalPoints", "workspaceId"]) {
        const res = await createQuiz({ [key]: "x" });
        expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
      }
      expect(await Quiz.countDocuments()).toBe(0);
    });

    it("isolates teachers: another teacher gets 404 on every route of someone else's quiz or group", async () => {
      const quiz = await published();
      const id = quiz.id;
      const { token } = await approvedStudent();
      await start(id, token);
      const attempt = await QuizAttempt.findOne({ quizId: id }).lean();
      const attemptId = String(attempt?._id);
      expect((await createQuiz({}, tokenB, A.group._id.toString())).status).toBe(404);
      expect((await h.get(T(`/groups/${A.group._id}/quizzes`), tokenB)).status).toBe(404);
      for (const path of [`/quizzes/${id}`, `/quizzes/${id}/attempts`, `/quizzes/${id}/attempts/${attemptId}`]) expect((await h.get(T(path), tokenB)).status, path).toBe(404);
      expect((await h.post(T(`/quizzes/${id}/update`), { revision: 1, ...quizBody() }, tokenB)).status).toBe(404);
      expect((await h.post(T(`/quizzes/${id}/publish`), { revision: 1 }, tokenB)).status).toBe(404);
      // and A's own list never contains B's quizzes
      const mine = await published({}, tokenB, B.group._id.toString());
      const listA = await h.get(T(`/groups/${A.group._id}/quizzes`), tokenA);
      expect(listA.body.data.quizzes.map((q: Json) => q.id)).toEqual([id]);
      expect(listA.body.data.quizzes.map((q: Json) => q.id)).not.toContain(mine.id);
    });

    it("answers 401 / 403 on the teacher routes for anonymous, students and administrators", async () => {
      const quiz = await published();
      const student = await approvedStudent();
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      for (const [method, path] of [["get", `/quizzes/${quiz.id}`], ["get", `/quizzes/${quiz.id}/attempts`], ["get", `/groups/${A.group._id}/quizzes`]] as const) {
        expect((await h[method](T(path))).status, path).toBe(401);
        expect((await h[method](T(path), student.token)).status, path).toBe(403);
        expect((await h[method](T(path), adminToken)).status, path).toBe(403);
      }
      expect((await h.post(T(`/groups/${A.group._id}/quizzes`), quizBody(), adminToken)).status).toBe(403);
      expect((await h.get("/api/v1/admin/quizzes", adminToken)).status).toBe(404); // no administrator route to quizzes exists
      expect((await h.get(`/api/v1/admin/quizzes/${quiz.id}/attempts`, adminToken)).status).toBe(404);
    });

    it("refuses a suspended or pending teacher (403) and never serves them", async () => {
      const quiz = await published();
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
      expect((await h.get(T(`/quizzes/${quiz.id}`), tokenA)).status).toBe(403);
    });

    it("publishes once: needs a question, a current revision, and a draft", async () => {
      const empty = (await createQuiz({ questions: [] })).body.data.quiz;
      const noQuestions = await h.post(T(`/quizzes/${empty.id}/publish`), { revision: 1 }, tokenA);
      expect(noQuestions.status).toBe(422);
      expect(noQuestions.body.error).toMatchObject({ code: "QUIZ_INVALID", details: { reason: "no_questions" } });
      const q = (await createQuiz()).body.data.quiz;
      expect((await h.post(T(`/quizzes/${q.id}/publish`), { revision: 7 }, tokenA)).body.error).toMatchObject({ code: "QUIZ_REVISION_CONFLICT", details: { revision: 1 } });
      const ok = await h.post(T(`/quizzes/${q.id}/publish`), { revision: 1 }, tokenA);
      expect(ok.status).toBe(200);
      expect(ok.body.data.quiz).toMatchObject({ status: "published", revision: 2 });
      expect((await h.post(T(`/quizzes/${q.id}/publish`), { revision: 2 }, tokenA)).body.error).toMatchObject({ code: "QUIZ_STATUS_CONFLICT", details: { status: "published" } });
      expect((await h.post(T(`/quizzes/${q.id}/publish`), { revision: 2, status: "published" }, tokenA)).status).toBe(400);
    });

    it("parallel publishes: exactly one wins", async () => {
      const q = (await createQuiz()).body.data.quiz;
      const results = await Promise.all(Array.from({ length: 5 }, () => h.post(T(`/quizzes/${q.id}/publish`), { revision: 1 }, tokenA)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      expect((await Quiz.findById(q.id).lean())?.revision).toBe(2);
    });

    it("edits the whole content while unlocked, with the revision; a stale revision is 409", async () => {
      const q = (await createQuiz()).body.data.quiz;
      const edit = await h.post(T(`/quizzes/${q.id}/update`), { revision: 1, ...quizBody({ title: "عنوان معدّل", questions: [tf({ correct: false, points: 7 })], durationMinutes: 15 }) }, tokenA);
      expect(edit.status).toBe(200);
      expect(edit.body.data.quiz).toMatchObject({ title: "عنوان معدّل", revision: 2, questionCount: 1, totalPoints: 7, durationMinutes: 15 });
      expect(edit.body.data.quiz.questions[0].id).not.toBe(q.questions[0].id);
      const stale = await h.post(T(`/quizzes/${q.id}/update`), { revision: 1, ...quizBody() }, tokenA);
      expect(stale.body.error).toMatchObject({ code: "QUIZ_REVISION_CONFLICT", details: { revision: 2 } });
      expect((await h.post(T(`/quizzes/${q.id}/update`), { ...quizBody() }, tokenA)).status).toBe(400); // revision is required
      // a published quiz nobody has started can still be corrected
      await h.post(T(`/quizzes/${q.id}/publish`), { revision: 2 }, tokenA);
      expect((await h.post(T(`/quizzes/${q.id}/update`), { revision: 3, ...quizBody({ title: "تصحيح بعد النشر" }) }, tokenA)).status).toBe(200);
    });

    it("freezes everything once the first attempt exists (Q-9) and keeps the content byte-identical", async () => {
      const quiz = await published();
      const { token } = await approvedStudent();
      expect((await start(quiz.id, token)).status).toBe(201);
      const before = await Quiz.collection.findOne({ _id: new Types.ObjectId(quiz.id) });
      expect(before?.lockedAt).not.toBeNull();
      const edit = await h.post(T(`/quizzes/${quiz.id}/update`), { revision: quiz.revision, ...quizBody({ title: "محاولة تعديل", questions: [tf({ points: 100 })] }) }, tokenA);
      expect(edit.status).toBe(409);
      expect(edit.body.error.code).toBe("QUIZ_LOCKED");
      const after = await Quiz.collection.findOne({ _id: new Types.ObjectId(quiz.id) });
      expect(JSON.stringify(after?.questions)).toBe(JSON.stringify(before?.questions));
      expect(after?.revision).toBe(before?.revision);
      expect((await h.get(T(`/quizzes/${quiz.id}`), tokenA)).body.data.quiz.locked).toBe(true);
    });

    it("lock race: an edit and the first start never leave an attempt on content the student was not shown", async () => {
      for (let round = 0; round < 6; round += 1) {
        const quiz = await published({ title: `سباق القفل ${round}` });
        const { token } = await approvedStudent(A.group._id, A.teacher._id, `طالب ${round}`);
        const [edit, started] = await Promise.all([
          h.post(T(`/quizzes/${quiz.id}/update`), { revision: quiz.revision, ...quizBody({ title: `سباق القفل ${round}`, questions: [tf({ text: "سؤال بعد التعديل", points: 4 })] }) }, tokenA),
          start(quiz.id, token),
        ]);
        expect(started.status).toBe(201);
        const stored = await Quiz.findById(quiz.id).lean();
        const shown = started.body.data.questions.map((q: Json) => ({ id: q.id, text: q.text }));
        // whatever won, the questions the student was given ARE the stored (now frozen) ones
        expect(shown).toEqual((stored?.questions ?? []).map((q) => ({ id: q.id.toString(), text: q.text })));
        if (edit.status === 200) expect(shown).toHaveLength(1);
        else expect(edit.body.error.code).toBe("QUIZ_LOCKED");
      }
    });

    it("Q-12: a group that already has a workspace association fails closed; ordinary groups never get a workspaceId", async () => {
      await Group.collection.updateOne({ _id: B.group._id }, { $set: { workspaceId: new Types.ObjectId() } });
      const blocked = await createQuiz({}, tokenB, B.group._id.toString());
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe("QUIZ_WORKSPACE_UNSUPPORTED");
      expect(await Quiz.countDocuments({ groupId: B.group._id })).toBe(0);
      const ok = await createQuiz();
      expect(ok.status).toBe(201);
      expect(await Quiz.collection.countDocuments({ workspaceId: { $exists: true } })).toBe(0);
      expect(await QuizAttempt.collection.countDocuments({ workspaceId: { $exists: true } })).toBe(0);
    });

    it("lists a group's quizzes newest first with participation and pagination", async () => {
      const first = await published({ title: "الاختبار الأول" });
      const second = await published({ title: "الاختبار الثاني" });
      const s = await approvedStudent();
      await start(first.id, s.token);
      const list = await h.get(T(`/groups/${A.group._id}/quizzes?pageSize=1`), tokenA);
      expect(list.body.data.quizzes.map((q: Json) => q.id)).toEqual([second.id]);
      expect(list.body.data.pagination).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
      const page2 = await h.get(T(`/groups/${A.group._id}/quizzes?pageSize=1&page=2`), tokenA);
      expect(page2.body.data.quizzes[0]).toMatchObject({ id: first.id, locked: true, participation: { started: 1, submitted: 0 } });
      expect((await h.get(T(`/groups/${A.group._id}/quizzes?pageSize=500`), tokenA)).status).toBe(400);
    });
  });

  // ================================================================== student: access
  describe("student access and eligibility", () => {
    it("shows only published quizzes of groups where the membership is approved", async () => {
      const draft = (await createQuiz({ title: "مسودة مخفية" })).body.data.quiz;
      const live = await published({ title: "منشور ظاهر" });
      const s = await approvedStudent();
      const list = await h.get(S(`?groupId=${A.group._id}`), s.token);
      expect(list.status).toBe(200);
      expect(list.body.data.quizzes.map((q: Json) => q.id)).toEqual([live.id]);
      expect((await h.get(S(`/${draft.id}`), s.token)).status).toBe(404);
      expect((await start(draft.id, s.token)).status).toBe(404);
      const detail = await h.get(S(`/${live.id}`), s.token);
      expect(detail.body.data.quiz).toMatchObject({ title: "منشور ظاهر", questionCount: 2, totalPoints: 5, availability: "open", attempt: { state: "none", resultReleased: false }, result: null, group: { name: "الرياضيات للصف العاشر" } });
    });

    it("answers 404 for a student without an approved membership, in another group, or of an unapproved teacher", async () => {
      const live = await published();
      const stranger = await adultStudent("طالب غريب");
      const strangerToken = (await createSessionFor(h.sessions, stranger._id)).token;
      expect((await h.get(S(`?groupId=${A.group._id}`), strangerToken)).status).toBe(404);
      expect((await h.get(S(`/${live.id}`), strangerToken)).status).toBe(404);
      expect((await start(live.id, strangerToken)).status).toBe(404);
      for (const status of ["pending", "rejected", "removed"] as const) {
        const s = await adultStudent(`طالب ${status}`);
        await Membership.create({ groupId: A.group._id, studentId: s._id, teacherId: A.teacher._id, status, removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
        const token = (await createSessionFor(h.sessions, s._id)).token;
        expect((await h.get(S(`/${live.id}`), token)).status, status).toBe(404);
        expect((await start(live.id, token)).status, status).toBe(404);
      }
      const inB = await approvedStudent(B.group._id, B.teacher._id, "طالب المجموعة الأخرى");
      expect((await h.get(S(`/${live.id}`), inB.token)).status).toBe(404);
      expect((await h.get(S(`?groupId=${A.group._id}`), inB.token)).status).toBe(404);
      const ok = await approvedStudent();
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
      expect((await h.get(S(`/${live.id}`), ok.token)).status).toBe(404);
    });

    it("denies suspended students and administrators; anonymous is 401", async () => {
      const live = await published();
      const s = await approvedStudent();
      expect((await h.get(S(`/${live.id}`))).status).toBe(401);
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      expect((await h.get(S(`/${live.id}`), adminToken)).status).toBe(403);
      expect((await start(live.id, adminToken)).status).toBe(403);
      const teacherOnStudentRoute = await h.get(S(`/${live.id}`), tokenA);
      expect(teacherOnStudentRoute.status).toBe(403);
      await User.updateOne({ _id: s.student._id }, { $set: { status: "suspended" } });
      const denied = await h.get(S(`/${live.id}`), s.token);
      expect(denied.status).toBe(403);
      // the first denial revoked that session (Sprint 4.5 P2); a fresh session of the suspended account is denied as well
      const fresh = (await createSessionFor(h.sessions, s.student._id)).token;
      expect((await start(live.id, fresh)).status).toBe(403);
      expect(await QuizAttempt.countDocuments()).toBe(0);
    });

    it("never carries the answer key in any student response before release", async () => {
      const quiz = await published({ resultRelease: "after_close", closesAt: iso(HOUR) });
      const s = await approvedStudent();
      const bodies = [
        (await h.get(S(`?groupId=${A.group._id}`), s.token)).text,
        (await h.get(S(`/${quiz.id}`), s.token)).text,
        (await start(quiz.id, s.token)).text,
        (await h.get(S(`/${quiz.id}/attempt`), s.token)).text,
      ];
      const q0 = quiz.questions[0];
      const save0 = await save(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? "correct" : null)));
      bodies.push(save0.text);
      const done = await submit(quiz.id, s.token, save0.body.data.revision, allCorrect(quiz));
      bodies.push(done.text, (await result(quiz.id, s.token)).text, (await h.get(S(`?groupId=${A.group._id}`), s.token)).text, (await h.get(S(`/${quiz.id}`), s.token)).text);
      for (const body of bodies) {
        expect(body).not.toMatch(/correct|percent|earnedPoints|maxPoints|review|teacherId/i);
      }
      expect(q0.correctOptionId).toBeTruthy();
    });
  });

  // ================================================================== availability
  describe("availability window (Q-6)", () => {
    it("refuses a start before opensAt and from closesAt on, without locking the quiz", async () => {
      const quiz = await published({ opensAt: iso(10 * MINUTE), closesAt: iso(HOUR) });
      const s = await approvedStudent();
      const early = await start(quiz.id, s.token);
      expect(early.status).toBe(409);
      expect(early.body.error).toMatchObject({ code: "QUIZ_NOT_OPEN", details: { reason: "scheduled" } });
      expect((await h.get(S(`/${quiz.id}`), s.token)).body.data.quiz.availability).toBe("scheduled");
      expect((await Quiz.findById(quiz.id).lean())?.lockedAt).toBeNull();
      h.clock.advance(10 * MINUTE - 1);
      expect((await start(quiz.id, s.token)).status).toBe(409);
      h.clock.advance(1); // exactly opensAt
      expect((await start(quiz.id, s.token)).status).toBe(201);
      const other = await approvedStudent(A.group._id, A.teacher._id, "طالب متأخر");
      h.clock.advance(50 * MINUTE); // exactly closesAt
      const late = await start(quiz.id, other.token);
      expect(late.status).toBe(409);
      expect(late.body.error).toMatchObject({ code: "QUIZ_NOT_OPEN", details: { reason: "closed" } });
      expect(await QuizAttempt.countDocuments({ quizId: quiz.id })).toBe(1);
    });
  });

  // ================================================================== attempt: start, uniqueness, resume
  describe("attempt lifecycle", () => {
    it("starts (201) and resumes (200, same attempt, same revision) — a refresh never creates a second attempt", async () => {
      const quiz = await published({ durationMinutes: 30 });
      const s = await approvedStudent();
      const first = await start(quiz.id, s.token);
      expect(first.status).toBe(201);
      expect(first.body.data).toMatchObject({ outcome: "created", attempt: { status: "in_progress", revision: 1, answers: [] }, quiz: { title: quiz.title, durationMinutes: 30 } });
      expect(first.body.data.attempt.deadlineAt).toBe(new Date(h.clock.now().getTime() + 30 * MINUTE).toISOString());
      expect(first.body.data.serverNow).toBe(h.clock.now().toISOString());
      expect(first.body.data.questions.map((q: Json) => q.text)).toEqual(quiz.questions.map((q: Json) => q.text));
      expect(Object.keys(first.body.data.questions[0]).sort()).toEqual(["id", "options", "points", "text", "type"]);
      h.clock.advance(5 * MINUTE);
      const again = await start(quiz.id, s.token);
      expect(again.status).toBe(200);
      expect(again.body.data.outcome).toBe("resumed");
      expect(again.body.data.attempt.startedAt).toBe(first.body.data.attempt.startedAt);
      expect(again.body.data.attempt.deadlineAt).toBe(first.body.data.attempt.deadlineAt);
      expect((await h.get(S(`/${quiz.id}/attempt`), s.token)).body.data.attempt.revision).toBe(1);
      expect(await QuizAttempt.countDocuments()).toBe(1);
    });

    it("parallel starts create exactly ONE attempt (the unique index is the authority)", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      const results = await Promise.all(Array.from({ length: 8 }, () => start(quiz.id, s.token)));
      expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await QuizAttempt.countDocuments({ quizId: quiz.id })).toBe(1);
      expect(new Set(results.map((r) => r.body.data.attempt.startedAt)).size).toBe(1);
    });

    it("the unique index rejects a second attempt document directly", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const indexes = await QuizAttempt.collection.indexes();
      expect(indexes.find((i) => i.name === "quizId_1_studentId_1")).toMatchObject({ unique: true, key: { quizId: 1, studentId: 1 } });
      await expect(QuizAttempt.collection.insertOne({ quizId: new Types.ObjectId(quiz.id), studentId: s.student._id, status: "in_progress" })).rejects.toMatchObject({ code: 11000 });
    });

    it("different students have independent attempts", async () => {
      const quiz = await published();
      const s1 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الأول");
      const s2 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الثاني");
      await start(quiz.id, s1.token);
      await start(quiz.id, s2.token);
      await save(quiz.id, s1.token, 1, answersOf(quiz, () => 0));
      const second = await h.get(S(`/${quiz.id}/attempt`), s2.token);
      expect(second.body.data.attempt).toMatchObject({ revision: 1, answers: [] });
      expect(await QuizAttempt.countDocuments({ quizId: quiz.id })).toBe(2);
    });

    it("refuses a second attempt after submission (no retakes) and keeps one attempt", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      expect((await submit(quiz.id, s.token, 1, allCorrect(quiz))).status).toBe(200);
      const again = await start(quiz.id, s.token);
      expect(again.status).toBe(409);
      expect(again.body.error.code).toBe("ATTEMPT_FINALIZED");
      expect((await h.get(S(`/${quiz.id}/attempt`), s.token)).body.error.code).toBe("ATTEMPT_FINALIZED");
      expect(await QuizAttempt.countDocuments()).toBe(1);
    });
  });

  // ================================================================== autosave
  describe("autosave (Q-11)", () => {
    it("saves the whole answer set, bumps the revision, and resume returns it", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const saved = await save(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? 2 : null)));
      expect(saved.status).toBe(200);
      expect(saved.body.data.revision).toBe(2);
      const resumed = await h.get(S(`/${quiz.id}/attempt`), s.token);
      expect(resumed.body.data.attempt).toMatchObject({ revision: 2, answers: [{ questionId: quiz.questions[0].id, optionId: quiz.questions[0].options[2].id }] });
      const changed = await save(quiz.id, s.token, 2, answersOf(quiz, () => 0));
      expect(changed.body.data.revision).toBe(3);
      const cleared = await save(quiz.id, s.token, 3, []);
      expect(cleared.body.data.revision).toBe(4);
      expect((await h.get(S(`/${quiz.id}/attempt`), s.token)).body.data.attempt.answers).toEqual([]);
    });

    it("never overwrites a newer save: a stale revision with other answers is 409 and changes nothing", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      await save(quiz.id, s.token, 1, answersOf(quiz, () => 0));
      const stale = await save(quiz.id, s.token, 1, answersOf(quiz, () => 1));
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "ATTEMPT_REVISION_CONFLICT", details: { revision: 2 } });
      const stored = await QuizAttempt.findOne().lean();
      expect(stored?.revision).toBe(2);
      expect(stored?.answers.map((a) => a.optionId.toString())).toEqual(quiz.questions.map((q: Json) => q.options[0].id));
    });

    it("an identical retry of an already saved write is a success (idempotent) and does not bump the revision", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const answers = answersOf(quiz, () => 1);
      const first = await save(quiz.id, s.token, 1, answers);
      expect(first.body.data.revision).toBe(2);
      const retry = await save(quiz.id, s.token, 1, answers); // the response was lost; the client retries
      expect(retry.status).toBe(200);
      expect(retry.body.data.revision).toBe(2);
      expect((await QuizAttempt.findOne().lean())?.revision).toBe(2);
    });

    it("parallel saves with the same revision: one wins, the others conflict, the stored set is the winner's", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const sets = [0, 1, 2].map((choice) => answersOf(quiz, (_i, q) => choice % q.options.length));
      const results = await Promise.all(sets.map((set) => save(quiz.id, s.token, 1, set)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === "ATTEMPT_REVISION_CONFLICT")).toBe(true);
      const winner = results.findIndex((r) => r.status === 200);
      const stored = await QuizAttempt.findOne().lean();
      expect(stored?.revision).toBe(2);
      expect(stored?.answers.map((a) => a.optionId.toString()).sort()).toEqual(quiz.questions.map((q: Json) => q.options[winner % q.options.length].id).sort());
    });

    it("validates answers against THIS quiz: unknown question, an option of another question, duplicates", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const other = quiz.questions[1].options[0].id;
      const bad = [
        [{ questionId: new Types.ObjectId().toString(), optionId: other }],
        [{ questionId: quiz.questions[0].id, optionId: other }],
        [{ questionId: quiz.questions[0].id, optionId: quiz.questions[0].options[0].id }, { questionId: quiz.questions[0].id, optionId: quiz.questions[0].options[1].id }],
        [{ questionId: quiz.questions[0].id, optionId: { $ne: null } }],
      ];
      for (const answers of bad) expect((await save(quiz.id, s.token, 1, answers as unknown[])).status).toBe(400);
      expect((await QuizAttempt.findOne().lean())?.revision).toBe(1);
    });

    it("rejects every client-controlled score or time field", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      for (const field of ["score", "earnedPoints", "maxPoints", "percent", "status", "submittedAt", "startedAt", "deadlineAt", "studentId", "finalizedBy"]) {
        const res = await h.post(S(`/${quiz.id}/attempt/answers`), { revision: 1, answers: [], [field]: 100 }, s.token);
        expect(res.status, field).toBe(400);
        const sub = await h.post(S(`/${quiz.id}/attempt/submit`), { revision: 1, answers: [], [field]: 100 }, s.token);
        expect(sub.status, field).toBe(400);
      }
      expect((await QuizAttempt.findOne().lean())?.status).toBe("in_progress");
    });

    it("is not throttled by the 30-per-hour join/leave budget of the Sprint 3 student router", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      let revision = 1;
      for (let i = 0; i < 40; i += 1) {
        const res = await save(quiz.id, s.token, revision, answersOf(quiz, () => i % 2));
        expect(res.status, `save ${i}`).toBe(200);
        revision = res.body.data.revision;
      }
      expect((await h.get("/api/v1/student/memberships", s.token)).status).toBe(200); // the older routes still work
    });
  });

  // ================================================================== submit and grading
  describe("submission and grading (Q-2, Q-8)", () => {
    it("grades on the server from the stored key, once, and returns the released result", async () => {
      const quiz = await published(); // 3 + 2 points
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const done = await submit(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? "correct" : 1))); // q1 right (3), q2 wrong
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ resultReleased: true, result: { earnedPoints: 3, maxPoints: 5, percent: 60 } });
      const stored = await QuizAttempt.findOne().lean();
      expect(stored).toMatchObject({ status: "submitted", finalizedBy: "student", earnedPoints: 3, maxPoints: 5, percent: 60, revision: 2 });
      expect(stored?.submittedAt?.toISOString()).toBe(h.clock.now().toISOString());
    });

    it("scores zero for unanswered and the maximum for all correct; rounds half up", async () => {
      const quiz = await published({ questions: Array.from({ length: 8 }, (_, i) => tf({ text: `سؤال ${i + 1}`, points: 1 })) });
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const answers = answersOf(quiz, (i) => (i === 0 ? "correct" : null)); // 1 of 8 = 12.5% → 13
      const done = await submit(quiz.id, s.token, 1, answers);
      expect(done.body.data.result).toEqual({ earnedPoints: 1, maxPoints: 8, percent: 13 });
      const blank = await published({ title: "اختبار فارغ الإجابات" });
      const t = await approvedStudent(A.group._id, A.teacher._id, "طالب بلا إجابات");
      await start(blank.id, t.token);
      expect((await submit(blank.id, t.token, 1, [])).body.data.result).toEqual({ earnedPoints: 0, maxPoints: 5, percent: 0 });
      const perfect = await approvedStudent(A.group._id, A.teacher._id, "طالب متفوق");
      await start(blank.id, perfect.token);
      expect((await submit(blank.id, perfect.token, 1, allCorrect(blank))).body.data.result).toEqual({ earnedPoints: 5, maxPoints: 5, percent: 100 });
    });

    it("submit is final: the second submit and any later save are 409, and the attempt is immutable", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      await submit(quiz.id, s.token, 1, allCorrect(quiz));
      const frozen = JSON.stringify(await QuizAttempt.findOne().lean());
      expect((await submit(quiz.id, s.token, 2, answersOf(quiz, () => 0))).body.error.code).toBe("ATTEMPT_FINALIZED");
      expect((await save(quiz.id, s.token, 2, answersOf(quiz, () => 0))).body.error.code).toBe("ATTEMPT_FINALIZED");
      expect(JSON.stringify(await QuizAttempt.findOne().lean())).toBe(frozen);
    });

    it("duplicate parallel submits finalize exactly once (one 200, the rest 409) and grade once", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const results = await Promise.all(Array.from({ length: 6 }, () => submit(quiz.id, s.token, 1, allCorrect(quiz))));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === "ATTEMPT_FINALIZED")).toBe(true);
      const stored = await QuizAttempt.find().lean();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ status: "submitted", revision: 2, percent: 100 });
    });

    it("a submit with a stale revision but the SAME answers goes through; with different answers it is a conflict", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      await save(quiz.id, s.token, 1, answersOf(quiz, () => 0)); // another tab saved: revision 2
      const conflict = await submit(quiz.id, s.token, 1, answersOf(quiz, () => 1));
      expect(conflict.status).toBe(409);
      expect(conflict.body.error).toMatchObject({ code: "ATTEMPT_REVISION_CONFLICT", details: { revision: 2 } });
      expect((await QuizAttempt.findOne().lean())?.status).toBe("in_progress");
      const same = await submit(quiz.id, s.token, 1, answersOf(quiz, () => 0));
      expect(same.status).toBe(200);
      expect((await QuizAttempt.findOne().lean())?.status).toBe("submitted");
    });

    it("rejects a submit for another student's attempt: the student of the attempt is always the session user", async () => {
      const quiz = await published();
      const s1 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الأول");
      const s2 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الثاني");
      await start(quiz.id, s1.token);
      const intruder = await submit(quiz.id, s2.token, 1, allCorrect(quiz)); // s2 has no attempt
      expect(intruder.status).toBe(404);
      expect((await QuizAttempt.findOne({ studentId: s1.student._id }).lean())?.status).toBe("in_progress");
    });
  });

  // ================================================================== timer
  describe("timer and lazy finalisation (Q-5)", () => {
    async function timed(durationMinutes: number, extra: Record<string, unknown> = {}) {
      const quiz = await published({ durationMinutes, ...extra });
      const s = await approvedStudent();
      const begun = await start(quiz.id, s.token);
      return { quiz, s, begun, deadline: new Date(begun.body.data.attempt.deadlineAt) };
    }

    it("accepts saves up to the deadline; from the deadline on a save is 409 EXPIRED and the saved answers are graded", async () => {
      const { quiz, s, deadline } = await timed(10);
      h.clock.advance(10 * MINUTE - 1);
      const last = await save(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? "correct" : null)));
      expect(last.status).toBe(200);
      h.clock.advance(1); // exactly the deadline
      const late = await save(quiz.id, s.token, 2, allCorrect(quiz));
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe("ATTEMPT_EXPIRED");
      const stored = await QuizAttempt.findOne().lean();
      expect(stored).toMatchObject({ status: "submitted", finalizedBy: "deadline", earnedPoints: 3, maxPoints: 5, percent: 60 });
      expect(stored?.submittedAt?.toISOString()).toBe(deadline.toISOString()); // the cutoff, not the (later) moment of finalisation
      expect(stored?.answers).toHaveLength(1); // the late full answer set did NOT count
    });

    it("a submit after the deadline is 409 EXPIRED and cannot change the graded answers", async () => {
      const { quiz, s } = await timed(5);
      await save(quiz.id, s.token, 1, answersOf(quiz, () => 0));
      h.clock.advance(5 * MINUTE + 30_000);
      const late = await submit(quiz.id, s.token, 2, allCorrect(quiz));
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe("ATTEMPT_EXPIRED");
      const stored = await QuizAttempt.findOne().lean();
      expect(stored?.answers.map((a) => a.optionId.toString())).toEqual(quiz.questions.map((q: Json) => q.options[0].id));
      expect(stored?.finalizedBy).toBe("deadline");
    });

    it("finalisation is idempotent: many readers at once finalize exactly once", async () => {
      const { quiz, s } = await timed(5);
      await save(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 1 ? "correct" : null)));
      h.clock.advance(6 * MINUTE);
      const reads = await Promise.all([
        ...Array.from({ length: 4 }, () => result(quiz.id, s.token)),
        ...Array.from({ length: 3 }, () => h.get(S(`/${quiz.id}`), s.token)),
        h.get(T(`/quizzes/${quiz.id}/attempts`), tokenA),
      ]);
      expect(reads.every((r) => r.status === 200)).toBe(true);
      const stored = await QuizAttempt.find().lean();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ status: "submitted", finalizedBy: "deadline", earnedPoints: 2, revision: 3 }); // 1 start + 1 save + 1 finalisation
      const frozen = JSON.stringify(stored[0]);
      h.clock.advance(HOUR);
      await result(quiz.id, s.token);
      expect(JSON.stringify(await QuizAttempt.findOne().lean())).toBe(frozen);
    });

    it("the teacher's reads finalize overdue attempts (list, detail, quiz page) so nothing stale is shown", async () => {
      const { quiz, s } = await timed(5);
      await save(quiz.id, s.token, 1, allCorrect(quiz));
      h.clock.advance(5 * MINUTE);
      const page = await h.get(T(`/quizzes/${quiz.id}`), tokenA);
      expect(page.body.data.quiz.participation).toEqual({ started: 1, submitted: 1 });
      const list = await h.get(T(`/quizzes/${quiz.id}/attempts`), tokenA);
      expect(list.body.data.attempts[0]).toMatchObject({ status: "submitted", finalizedBy: "deadline", result: { earnedPoints: 5, maxPoints: 5, percent: 100 } });
    });

    it("closesAt earlier than the duration wins; without any limit nothing expires", async () => {
      const closing = await published({ durationMinutes: 60, closesAt: iso(20 * MINUTE) });
      const s = await approvedStudent();
      const begun = await start(closing.id, s.token);
      expect(begun.body.data.attempt.deadlineAt).toBe(iso(20 * MINUTE));
      h.clock.advance(20 * MINUTE);
      expect((await save(closing.id, s.token, 1, answersOf(closing, () => 0))).body.error.code).toBe("ATTEMPT_EXPIRED");

      const open = await published({ title: "اختبار بلا حد زمني" });
      const t = await approvedStudent(A.group._id, A.teacher._id, "طالب بلا مؤقت");
      const started = await start(open.id, t.token);
      expect(started.body.data.attempt.deadlineAt).toBeNull();
      h.clock.advance(60 * DAY - 1);
      await createSessionFor(h.sessions, t.student._id).then(() => undefined);
      const stillOpen = await QuizAttempt.findOne({ quizId: open.id }).lean();
      expect(stillOpen?.status).toBe("in_progress");
    });

    it("an expired attempt cannot be restarted or resumed", async () => {
      const { quiz, s } = await timed(5);
      h.clock.advance(5 * MINUTE);
      const restart = await start(quiz.id, s.token);
      expect(restart.status).toBe(409);
      expect(restart.body.error.code).toBe("ATTEMPT_EXPIRED");
      expect((await h.get(S(`/${quiz.id}/attempt`), s.token)).body.error.code).toBe("ATTEMPT_EXPIRED");
      expect(await QuizAttempt.countDocuments()).toBe(1);
    });
  });

  // ================================================================== result release
  describe("result release (Q-7) and privacy (Q-13)", () => {
    it("immediate: the result with the key and the review is available right after submission", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      await submit(quiz.id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? 0 : "correct")));
      const res = await result(quiz.id, s.token);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ released: true, resultRelease: "immediate", availableAt: null, finalizedBy: "student", result: { earnedPoints: 2, maxPoints: 5, percent: 40 } });
      const review = res.body.data.result.review;
      expect(review).toHaveLength(2);
      expect(review[0]).toMatchObject({ correct: false, earnedPoints: 0, selectedOptionId: quiz.questions[0].options[0].id, correctOptionId: quiz.questions[0].correctOptionId });
      expect(review[1]).toMatchObject({ correct: true, earnedPoints: 2 });
      const list = await h.get(S(`?groupId=${A.group._id}`), s.token);
      expect(list.body.data.quizzes[0]).toMatchObject({ attempt: { state: "submitted", resultReleased: true }, result: { percent: 40 } });
    });

    it("after_close: the score and the key are hidden until closesAt, then released; the teacher sees them at once", async () => {
      const quiz = await published({ resultRelease: "after_close", closesAt: iso(30 * MINUTE) });
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      const done = await submit(quiz.id, s.token, 1, allCorrect(quiz));
      expect(done.body.data).toMatchObject({ resultReleased: false, result: null });
      const hidden = await result(quiz.id, s.token);
      expect(hidden.status).toBe(200);
      expect(hidden.body.data).toMatchObject({ released: false, resultRelease: "after_close", availableAt: iso(30 * MINUTE), result: null });
      expect(hidden.text).not.toMatch(/correct|percent|earned|review/i);
      const listed = await h.get(S(`?groupId=${A.group._id}`), s.token);
      expect(listed.body.data.quizzes[0]).toMatchObject({ attempt: { state: "submitted", resultReleased: false }, result: null });
      // the owning teacher is not subject to the student's release time
      const attempts = await h.get(T(`/quizzes/${quiz.id}/attempts`), tokenA);
      expect(attempts.body.data.attempts[0].result).toMatchObject({ percent: 100 });
      h.clock.advance(30 * MINUTE - 1);
      expect((await result(quiz.id, s.token)).body.data.released).toBe(false);
      h.clock.advance(1);
      const released = await result(quiz.id, s.token);
      expect(released.body.data).toMatchObject({ released: true, result: { earnedPoints: 5, maxPoints: 5, percent: 100 } });
      expect(released.body.data.result.review[0].correctOptionId).toBe(quiz.questions[0].correctOptionId);
    });

    it("result of an in-progress or missing attempt: 409 / 404", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      expect((await result(quiz.id, s.token)).status).toBe(404);
      await start(quiz.id, s.token);
      const early = await result(quiz.id, s.token);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe("ATTEMPT_NOT_FINALIZED");
    });

    it("a student can only ever read their own attempt and result (no id, no override)", async () => {
      const quiz = await published();
      const s1 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الأول");
      const s2 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الثاني");
      await start(quiz.id, s1.token);
      await submit(quiz.id, s1.token, 1, allCorrect(quiz));
      expect((await result(quiz.id, s2.token)).status).toBe(404); // s2 never started
      const sneaky = await h.get(S(`/${quiz.id}/result?studentId=${s1.student._id}`), s2.token);
      expect(sneaky.status).toBe(404);
      await start(quiz.id, s2.token);
      await submit(quiz.id, s2.token, 1, []);
      expect((await result(quiz.id, s2.token)).body.data.result).toMatchObject({ percent: 0 });
      expect((await result(quiz.id, s1.token)).body.data.result).toMatchObject({ percent: 100 });
      const asTeacherRoute = await h.get(T(`/quizzes/${quiz.id}/attempts`), s1.token);
      expect(asTeacherRoute.status).toBe(403);
    });

    it("closes student access when the membership is removed or the owner stops being approved (S5-04)", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      await submit(quiz.id, s.token, 1, allCorrect(quiz));
      await Membership.updateOne({ _id: s.membership._id }, { $set: { status: "removed" } });
      expect((await result(quiz.id, s.token)).status).toBe(404);
      expect((await h.get(S(`?groupId=${A.group._id}`), s.token)).status).toBe(404);
      expect(await QuizAttempt.countDocuments()).toBe(1); // the data is kept
    });
  });

  // ================================================================== teacher results
  describe("teacher participation and results", () => {
    it("lists attempts with names only (no email/phone/ids of users), counts and pagination; detail needs a finalised attempt", async () => {
      const quiz = await published();
      const s1 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الأول");
      const s2 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الثاني");
      await approvedStudent(A.group._id, A.teacher._id, "الطالب الثالث بلا محاولة");
      await start(quiz.id, s1.token);
      await submit(quiz.id, s1.token, 1, allCorrect(quiz));
      await start(quiz.id, s2.token);
      const list = await h.get(T(`/quizzes/${quiz.id}/attempts`), tokenA);
      expect(list.status).toBe(200);
      expect(list.body.data.participation).toEqual({ started: 2, submitted: 1, members: 3 });
      expect(list.body.data.attempts.map((a: Json) => [a.student.fullName, a.status])).toEqual([["الطالب الأول", "submitted"], ["الطالب الثاني", "in_progress"]]);
      expect(Object.keys(list.body.data.attempts[0].student)).toEqual(["fullName"]);
      expect(JSON.stringify(list.body)).not.toMatch(/email|phone|studentId|teacherId|passwordHash|@/i);
      const page = await h.get(T(`/quizzes/${quiz.id}/attempts?pageSize=1&page=2`), tokenA);
      expect(page.body.data.attempts).toHaveLength(1);
      expect(page.body.data.pagination).toMatchObject({ total: 2, totalPages: 2 });

      const done = list.body.data.attempts[0];
      const detail = await h.get(T(`/quizzes/${quiz.id}/attempts/${done.id}`), tokenA);
      expect(detail.status).toBe(200);
      expect(detail.body.data).toMatchObject({ result: { percent: 100 }, attempt: { student: { fullName: "الطالب الأول" } } });
      expect(detail.body.data.review).toHaveLength(2);
      expect(detail.body.data.review.every((r: Json) => r.correct)).toBe(true);
      const running = await h.get(T(`/quizzes/${quiz.id}/attempts/${list.body.data.attempts[1].id}`), tokenA);
      expect(running.status).toBe(409);
      expect(running.body.error.code).toBe("ATTEMPT_NOT_FINALIZED");
      expect(JSON.stringify(running.body)).not.toMatch(/answers|selectedOptionId/);
    });

    it("an attempt id of another quiz is 404 even for the owner; malformed ids are 400", async () => {
      const q1 = await published({ title: "الاختبار الأول" });
      const q2 = await published({ title: "الاختبار الثاني" });
      const s = await approvedStudent();
      await start(q1.id, s.token);
      await submit(q1.id, s.token, 1, []);
      const attempt = await QuizAttempt.findOne({ quizId: q1.id }).lean();
      expect((await h.get(T(`/quizzes/${q2.id}/attempts/${attempt?._id}`), tokenA)).status).toBe(404);
      expect((await h.get(T(`/quizzes/${q1.id}/attempts/not-an-id`), tokenA)).status).toBe(400);
      expect((await h.get(T(`/quizzes/${q1.id}/attempts/${attempt?._id}`), tokenA)).status).toBe(200);
    });

    it("rejects selector injection in ids and queries", async () => {
      const quiz = await published();
      expect((await h.get(T(`/quizzes/%7B%22$ne%22:null%7D`), tokenA)).status).toBe(400);
      expect((await h.get(T(`/quizzes/${quiz.id}/attempts?page[$gt]=0`), tokenA)).status).toBe(400);
      const s = await approvedStudent();
      expect((await h.get(S(`?groupId[$ne]=x`), s.token)).status).toBe(400);
      expect((await h.get(S(`/{"$gt":""}`), s.token)).status).toBe(400);
    });
  });

  // ================================================================== end to end and failure modes
  describe("end-to-end flow and failure handling", () => {
    it("teacher creates → publishes → student starts → saves → submits → graded → released by mode → teacher sees it", async () => {
      const created = await createQuiz({ title: "اختبار شامل", durationMinutes: 20, resultRelease: "after_close", closesAt: iso(2 * HOUR), opensAt: iso(-MINUTE) });
      expect(created.status).toBe(201);
      const id = created.body.data.quiz.id;
      const s = await approvedStudent();
      expect((await start(id, s.token)).status).toBe(404); // a draft is invisible
      expect((await h.post(T(`/quizzes/${id}/publish`), { revision: 1 }, tokenA)).status).toBe(200);
      const quiz = (await h.get(T(`/quizzes/${id}`), tokenA)).body.data.quiz;
      const begun = await start(id, s.token);
      expect(begun.status).toBe(201);
      const first = await save(id, s.token, 1, answersOf(quiz, (i) => (i === 0 ? 0 : null)));
      const second = await save(id, s.token, first.body.data.revision, answersOf(quiz, (i) => (i === 0 ? "correct" : 1)));
      expect(second.body.data.revision).toBe(3);
      const final = await submit(id, s.token, second.body.data.revision, answersOf(quiz, (i) => (i === 0 ? "correct" : 1)));
      expect(final.status).toBe(200);
      expect(final.body.data).toMatchObject({ resultReleased: false, result: null });
      expect((await result(id, s.token)).body.data.released).toBe(false);
      const teacherView = await h.get(T(`/quizzes/${id}/attempts`), tokenA);
      expect(teacherView.body.data.attempts[0].result).toEqual({ earnedPoints: 3, maxPoints: 5, percent: 60 });
      h.clock.advance(2 * HOUR);
      const released = await result(id, s.token);
      expect(released.body.data).toMatchObject({ released: true, result: { earnedPoints: 3, maxPoints: 5, percent: 60 } });
      expect(released.body.data.result.review.map((r: Json) => r.correct)).toEqual([true, false]);
    });

    it("quiz writes answer 503 until the indexes exist; reads keep working", async () => {
      const closed = studentHarness({ quizzes: { ensureIndexes: createQuizIndexGuard(async () => false) } });
      const token = (await createSessionFor(closed.sessions, A.teacher._id)).token;
      const create = await closed.post(T(`/groups/${A.group._id}/quizzes`), quizBody(), token);
      expect(create.status).toBe(503);
      expect(create.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(await Quiz.countDocuments()).toBe(0);
      expect((await closed.get(T(`/groups/${A.group._id}/quizzes`), token)).status).toBe(200);
      const live = await published();
      const s = await approvedStudent();
      const sToken = (await createSessionFor(closed.sessions, s.student._id)).token;
      expect((await closed.post(S(`/${live.id}/start`), {}, sToken)).status).toBe(503);
      expect(await QuizAttempt.countDocuments()).toBe(0);
    });

    it("an unexpected database error is a generic 500 that leaks nothing and changes nothing", async () => {
      const quiz = await published();
      const s = await approvedStudent();
      await start(quiz.id, s.token);
      vi.spyOn(QuizAttempt, "findOneAndUpdate").mockRejectedValueOnce(new Error("boom: mongodb://secret-host/internal"));
      const res = await save(quiz.id, s.token, 1, answersOf(quiz, () => 0));
      expect(res.status).toBe(500);
      expect(res.text).not.toMatch(/boom|mongodb|secret-host/);
      expect((await QuizAttempt.findOne().lean())?.revision).toBe(1);
      expect((await save(quiz.id, s.token, 1, answersOf(quiz, () => 0))).status).toBe(200); // and the client may simply retry
    });

    it("keeps the Sprint 3/4 behaviour intact on the shared routers", async () => {
      const s = await approvedStudent();
      expect((await h.get("/api/v1/student/memberships", s.token)).status).toBe(200);
      expect((await h.get(`/api/v1/teacher/groups/${A.group._id}/lessons`, tokenA)).status).toBe(200);
      expect((await h.get("/api/v1/student/quizzes/not-a-route/extra/more", s.token)).status).toBe(404);
      const other = await groupOf(A.teacher._id, "مجموعة ثانية");
      expect((await h.get(T(`/groups/${other._id}/quizzes`), tokenA)).body.data.quizzes).toEqual([]);
    });
  });
});

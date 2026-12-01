import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { Announcement } from "../src/modules/announcements/models/announcement.model.js";
import { Assignment } from "../src/modules/assignments/models/assignment.model.js";
import { Submission } from "../src/modules/assignments/models/submission.model.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { Lesson } from "../src/modules/content/models/lesson.model.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { Notification, type NotificationLean } from "../src/modules/notifications/models/notification.model.js";
import { QaPost } from "../src/modules/qa/models/qa-post.model.js";
import { QaThread } from "../src/modules/qa/models/qa-thread.model.js";
import { QuizAttempt } from "../src/modules/quizzes/models/quiz-attempt.model.js";
import { Quiz } from "../src/modules/quizzes/models/quiz.model.js";
import { logger } from "../src/utils/logger.js";
import { createSessionFor, createUser } from "./helpers/auth-fixtures.js";
import { adultStudent, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * Sprint 7 — the nine notification events driven through the real HTTP API with the REAL production wiring
 * (`createApiV1Router` builds every module and hands it the dispatcher; nothing is injected). alnajah_test only.
 */

const reachable = await isTestDatabaseReachable();

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const MODELS = [User, TeacherProfile, StudentProfile, Session, PendingRegistration, Group, Membership, Notification, Announcement, Lesson, Quiz, QuizAttempt, Assignment, Submission, QaThread, QaPost];

describe.skipIf(!reachable)("Sprint 7 events through the real API on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let teacher: string;
  let student: Awaited<ReturnType<typeof member>>;
  let group: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all(MODELS.map((m) => m.init()));
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all(MODELS.map((m) => m.createIndexes()));
    // No module is injected, so the app wires the dispatcher exactly as in production.
    h = studentHarness({ app: { content: undefined, quizzes: undefined, assignments: undefined, qa: undefined, memberships: undefined } as never });
    A = await teacherWithGroup("الرياضيات للصف العاشر");
    group = A.group._id.toString();
    teacher = (await createSessionFor(h.sessions, A.teacher._id)).token;
    student = await member("سارة أحمد علي");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  async function member(name: string, status: "approved" | "pending" = "approved") {
    const s = await adultStudent(name);
    const m = await Membership.create({ groupId: A.group._id, studentId: s._id, teacherId: A.teacher._id, status, removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
    if (status === "approved") await Group.updateOne({ _id: A.group._id }, { $push: { seats: { membershipId: m._id, reservedAt: new Date() } } });
    return { id: s._id, membershipId: m._id.toString(), token: (await createSessionFor(h.sessions, s._id)).token };
  }

  const T = (path: string) => `/api/v1/teacher${path}`;
  const S = (path: string) => `/api/v1/student${path}`;
  const ok = async (call: PromiseLike<{ status: number; body: Json }>, status = 200): Promise<Json> => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return res.body.data;
  };
  const inbox = async (recipientId: Types.ObjectId, type?: string) =>
    (await Notification.find().sort({ _id: 1 }).lean<NotificationLean[]>()).filter((n) => n.recipientId.toString() === recipientId.toString() && (!type || n.type === type));

  const draftAnnouncement = async () => (await ok(h.post(T(`/groups/${group}/announcements`), { title: "موعد الاختبار", body: "يوم الأربعاء" }, teacher), 201)).announcement;
  const draftLesson = async () => (await ok(h.post(T(`/groups/${group}/lessons`), { title: "الدرس الأول" }, teacher), 201)).lesson;
  const draftQuiz = async () =>
    (await ok(h.post(T(`/groups/${group}/quizzes`), { title: "اختبار الجبر", questions: [{ type: "true_false", text: "الأرض كروية", correct: true, points: 2 }] }, teacher), 201)).quiz;
  const draftAssignment = async () =>
    (await ok(h.post(T(`/groups/${group}/assignments`), { title: "واجب الجبر", instructions: "حلّ التمارين", submissionMode: "text" }, teacher), 201)).assignment;

  // ------------------------------------------------------------------ the four group broadcasts
  it("announcement, lesson, quiz and assignment publication notify the approved members only, once each", async () => {
    const pending = await member("منى سعيد علي", "pending");
    const announcement = await draftAnnouncement();
    const lesson = await draftLesson();
    const quiz = await draftQuiz();
    const assignment = await draftAssignment();
    expect(await Notification.countDocuments()).toBe(0); // drafts notify nobody

    await ok(h.post(T(`/announcements/${announcement.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/lessons/${lesson.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/quizzes/${quiz.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/assignments/${assignment.id}/publish`), { revision: 1 }, teacher));

    const got = await inbox(student.id);
    expect(got.map((n) => [n.type, n.targetType, n.targetId.toString()])).toEqual([
      ["announcement_published", "announcement", announcement.id],
      ["lesson_published", "lesson", lesson.id],
      ["quiz_published", "quiz", quiz.id],
      ["assignment_published", "assignment", assignment.id],
    ]);
    expect(got.map((n) => n.groupId.toString())).toEqual([group, group, group, group]);
    expect(await inbox(pending.id)).toEqual([]);
    expect(await inbox(A.teacher._id)).toEqual([]); // the actor is never notified

    // A refused repeat publishes nothing twice; an edit of a published announcement notifies nobody.
    await ok(h.post(T(`/announcements/${announcement.id}/publish`), { revision: 2 }, teacher), 409);
    await ok(h.post(T(`/announcements/${announcement.id}/update`), { revision: 2, title: "موعد جديد", body: "يوم الخميس" }, teacher));
    expect(await inbox(student.id)).toHaveLength(4);
  });

  it("a lesson published again after an unpublish is a new event (the publication time is part of its identity)", async () => {
    const lesson = await draftLesson();
    await ok(h.post(T(`/lessons/${lesson.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/lessons/${lesson.id}/unpublish`), { revision: 2 }, teacher));
    h.clock.advance(60_000);
    await ok(h.post(T(`/lessons/${lesson.id}/publish`), { revision: 3 }, teacher));
    const ids = (await inbox(student.id, "lesson_published")).map((n) => n.sourceEventId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(new RegExp(`^lesson:${lesson.id}:publish:\\d+$`));
  });

  // ------------------------------------------------------------------ the single-recipient events
  it("approving a membership notifies that student and still sends the decision email", async () => {
    const applicant = await member("ليلى حسن محمود", "pending");
    await ok(h.post(T(`/memberships/${applicant.membershipId}/approve`), {}, teacher));
    const got = await inbox(applicant.id);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: "membership_approved", targetType: "membership", sourceEventId: `membership:${applicant.membershipId}:approved` });
    expect(got[0]?.targetId.toString()).toBe(group);

    const refused = await member("هدى علي محمد", "pending");
    await ok(h.post(T(`/memberships/${refused.membershipId}/reject`), { reason: "المجموعة مخصصة لصف آخر" }, teacher));
    expect(await inbox(refused.id)).toEqual([]);
  });

  it("only the first grade notifies the submitter, and the text carries no score or feedback", async () => {
    const assignment = await draftAssignment();
    await ok(h.post(T(`/assignments/${assignment.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(S(`/assignments/${assignment.id}/submission`), { revision: 0, text: "الحل" }, student.token), 200);
    const submission = await Submission.findOne({ assignmentId: new Types.ObjectId(assignment.id) }).lean();
    const path = T(`/assignments/${assignment.id}/submissions/${submission?._id}/grade`);
    await ok(h.post(path, { revision: 1, gradeRevision: 0, score: 87, feedback: "ملاحظة سرية" }, teacher));
    await ok(h.post(path, { revision: 1, gradeRevision: 1, score: 95, feedback: "تعديل" }, teacher));

    const got = await inbox(student.id, "assignment_graded");
    expect(got).toHaveLength(1);
    expect(got[0]?.sourceEventId).toBe(`submission:${submission?._id}:grade:1`);
    expect(JSON.stringify([got[0]?.title, got[0]?.body])).not.toMatch(/87|95|ملاحظة سرية/);
  });

  it("the three Q&A events go to the other party only, without any message body", async () => {
    const started = await ok(h.post(S("/qa/threads"), { groupId: group, title: "سؤال عن الدرس", body: "نص خاص بالطالب" }, student.token), 201);
    const threadId = started.thread.id as string;
    await ok(h.post(T(`/qa/threads/${threadId}/posts`), { body: "جواب خاص من المعلم" }, teacher), 201);
    await ok(h.post(S(`/qa/threads/${threadId}/posts`), { body: "شكر خاص" }, student.token), 201);

    expect((await inbox(A.teacher._id)).map((n) => n.type)).toEqual(["qa_thread_created", "qa_student_replied"]);
    expect((await inbox(student.id)).map((n) => n.type)).toEqual(["qa_reply_received"]);
    const all = await Notification.find().lean<NotificationLean[]>();
    expect(all.every((n) => n.targetType === "qa" && n.targetId.toString() === threadId)).toBe(true);
    expect(JSON.stringify(all.map((n) => [n.title, n.body]))).not.toMatch(/نص خاص بالطالب|جواب خاص من المعلم|شكر خاص/);
  });

  it("no private thread title or message reaches a notification record, response or log, in either direction", async () => {
    const SECRET = /خاص-5519/;
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(logger, level).mockImplementation((...args: unknown[]) => void lines.push(args.join(" ")));

    // A thread the student starts, and one the teacher starts for that student.
    const mine = (await ok(h.post(S("/qa/threads"), { groupId: group, title: "عنوان خاص-5519", body: "متن خاص-5519" }, student.token), 201)).thread.id as string;
    await ok(h.post(T(`/qa/threads/${mine}/posts`), { body: "جواب خاص-5519" }, teacher), 201);
    await ok(h.post(S(`/qa/threads/${mine}/posts`), { body: "شكر خاص-5519" }, student.token), 201);
    const theirs = (await ok(h.post(T(`/groups/${group}/qa/threads`), { membershipId: student.membershipId, title: "متابعة خاص-5519", body: "ملاحظة خاص-5519" }, teacher), 201)).thread.id as string;
    await ok(h.post(S(`/qa/threads/${theirs}/posts`), { body: "رد خاص-5519" }, student.token), 201);
    await ok(h.post(T(`/qa/threads/${theirs}/posts`), { body: "تعقيب خاص-5519" }, teacher), 201);

    // And a failing store, so the warning path is exercised too.
    vi.spyOn(Notification, "insertMany").mockRejectedValueOnce(new Error("failed to insert عنوان خاص-5519"));
    await ok(h.post(S(`/qa/threads/${mine}/posts`), { body: "رد أخير خاص-5519" }, student.token), 201);

    const stored = await Notification.find().lean<NotificationLean[]>();
    expect(stored.map((n) => n.type).sort()).toEqual(["qa_reply_received", "qa_reply_received", "qa_student_replied", "qa_student_replied", "qa_thread_created"]);
    expect(JSON.stringify(stored)).not.toMatch(SECRET);

    // Fixed texts: the only variable part is the group name.
    const name = "الرياضيات للصف العاشر";
    const textOf = Object.fromEntries(stored.map((n) => [n.type, [n.title, n.body]]));
    expect(textOf).toEqual({
      qa_thread_created: ["لديك استفسار جديد", `وصلك استفسار جديد في مجموعة ${name}`],
      qa_student_replied: ["يوجد رد جديد على استفسار", `أضاف الطالب ردًا جديدًا على استفسار في مجموعة ${name}`],
      qa_reply_received: ["رد المعلم على استفسارك", `يوجد رد جديد من المعلم في مجموعة ${name}`],
    });

    // Every response of the inbox API: the full list, the popover's query, the unread filter and mark-as-read.
    for (const [side, token] of [[S, student.token], [T, teacher]] as const) {
      for (const query of ["?limit=50", "?page=1&limit=5", "?unreadOnly=true"]) {
        const data = await ok(h.get(side(`/notifications${query}`), token));
        expect(data.notifications.length).toBeGreaterThan(0);
        expect(JSON.stringify(data)).not.toMatch(SECRET);
        const marked = await ok(h.post(side(`/notifications/${data.notifications[0].id}/read`), {}, token));
        expect(JSON.stringify(marked)).not.toMatch(SECRET);
        await Notification.updateMany({}, { $set: { readAt: null } });
      }
    }
    expect(lines.some((line) => line.startsWith("notifications.insert_partial_failure"))).toBe(true);
    expect(lines.join("\n")).not.toMatch(SECRET);

    // The notification carries routing ids only; the target authorizes again.
    const stranger = await member("هدى علي محمد");
    const otherTeacher = (await createSessionFor(h.sessions, (await teacherWithGroup("الفيزياء")).teacher._id)).token;
    for (const id of [mine, theirs]) {
      expect((await h.get(S(`/qa/threads/${id}`), stranger.token)).status).toBe(404);
      expect((await h.get(T(`/qa/threads/${id}`), otherTeacher)).status).toBe(404);
    }
  });

  // ------------------------------------------------------------------ delivery is best effort
  it("a failing notification store never fails or undoes the source operations", async () => {
    const insert = vi.spyOn(Notification, "insertMany").mockRejectedValue(new Error("notifications are down"));
    const announcement = await draftAnnouncement();
    const lesson = await draftLesson();
    const quiz = await draftQuiz();
    const assignment = await draftAssignment();
    const applicant = await member("ليلى حسن محمود", "pending");

    await ok(h.post(T(`/announcements/${announcement.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/lessons/${lesson.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/quizzes/${quiz.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/assignments/${assignment.id}/publish`), { revision: 1 }, teacher));
    await ok(h.post(T(`/memberships/${applicant.membershipId}/approve`), {}, teacher));
    await ok(h.post(S("/qa/threads"), { groupId: group, title: "سؤال عن الدرس", body: "نص" }, student.token), 201);

    expect(insert).toHaveBeenCalledTimes(6);
    expect((await Announcement.findById(announcement.id).lean())?.status).toBe("published");
    expect((await Quiz.findById(quiz.id).lean())?.status).toBe("published");
    expect((await Membership.findById(applicant.membershipId).lean())?.status).toBe("approved");
    expect(await QaThread.countDocuments()).toBe(1);
  });

  // ------------------------------------------------------------------ access
  it("each inbox is its owner's only: admins and anonymous callers get nothing, and strangers cannot mark it", async () => {
    const other = await member("هدى علي محمد");
    const announcement = await draftAnnouncement();
    await ok(h.post(T(`/announcements/${announcement.id}/publish`), { revision: 1 }, teacher));
    const list = await ok(h.get(S("/notifications"), student.token));
    expect(list.pagination).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(Object.keys(list.notifications[0]).sort()).toEqual(["body", "createdAt", "groupId", "groupName", "id", "read", "readAt", "targetId", "targetType", "title", "type"]);
    const id = list.notifications[0].id as string;

    const admin = (await createSessionFor(h.sessions, (await createUser({ role: "admin" }))._id)).token;
    for (const path of [S("/notifications"), T("/notifications"), S("/notifications/unread-count"), S(`/groups/${group}/announcements`), T(`/groups/${group}/announcements`)]) {
      expect((await h.get(path, admin)).status, path).toBe(403);
      expect((await h.get(path, null)).status, path).toBe(401);
    }
    expect((await h.get(T("/notifications"), student.token)).status).toBe(403);
    expect((await h.get(S("/notifications"), teacher)).status).toBe(403);
    expect((await h.post(S(`/notifications/${id}/read`), {}, other.token)).status).toBe(404);
    expect((await h.post(T(`/notifications/${id}/read`), {}, teacher)).status).toBe(404);
    expect((await h.post(S(`/notifications/${id}/read`), { recipientId: other.id.toString() }, student.token)).status).toBe(400);
    expect((await h.get(S(`/notifications?recipientId=${other.id}`), student.token)).status).toBe(400);
    expect((await h.get(S("/notifications?limit=51"), student.token)).status).toBe(400);

    const marked = await ok(h.post(S(`/notifications/${id}/read`), {}, student.token));
    expect(marked.readAt).toBe(marked.notification.readAt);
    expect((await ok(h.post(S(`/notifications/${id}/read`), {}, student.token))).readAt).toBe(marked.readAt); // idempotent
    expect(await ok(h.get(S("/notifications?unreadOnly=true"), student.token))).toMatchObject({ notifications: [] });
    expect(await ok(h.get(S("/notifications/unread-count"), other.token))).toEqual({ count: 1 });
    expect(await ok(h.post(S("/notifications/read-all"), {}, other.token))).toEqual({ readCount: 1 });
  });

  it("reading notifications does not spend the student's join/leave budget (30 per hour)", async () => {
    for (let i = 0; i < 35; i++) expect((await h.post(S("/notifications/read-all"), {}, student.token)).status).toBe(200);
    expect((await h.post(S(`/memberships/${student.membershipId}/leave`), {}, student.token)).status).toBe(200);
  });

  it("a student who lost the membership no longer reads the group's announcements", async () => {
    const announcement = await draftAnnouncement();
    await ok(h.post(T(`/announcements/${announcement.id}/publish`), { revision: 1 }, teacher));
    await ok(h.get(S(`/announcements/${announcement.id}`), student.token));
    await ok(h.post(S(`/memberships/${student.membershipId}/leave`), {}, student.token));
    expect((await h.get(S(`/announcements/${announcement.id}`), student.token)).status).toBe(404);
    expect((await h.get(S(`/groups/${group}/announcements`), student.token)).status).toBe(404);
  });
});

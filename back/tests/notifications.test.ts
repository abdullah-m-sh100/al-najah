import { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { User } from "../src/modules/auth/models/user.model.js";
import { Notification } from "../src/modules/notifications/models/notification.model.js";
import { clipText, createNotificationDispatcher, notifyGroupEvent } from "../src/modules/notifications/notification-dispatcher.js";
import { createNotificationIndexGuard, createNotificationService } from "../src/modules/notifications/notification.service.js";
import { connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();

describe.skipIf(!reachable)("Sprint 7 — Notifications Service & Dispatcher on alnajah_test", () => {
  let teacherId: Types.ObjectId;
  let student1Id: Types.ObjectId;
  let student2Id: Types.ObjectId;
  let groupId: Types.ObjectId;

  const dispatcher = createNotificationDispatcher();
  const service = createNotificationService(async () => {});

  beforeAll(async () => {
    await connectTestDatabase();
    // The dispatcher writes only once its unique index exists.
    await Notification.init();
    await Notification.createIndexes();
  });

  afterAll(async () => {
    await disconnectTestDatabase();
  });

  beforeEach(async () => {
    await Promise.all([
      Notification.deleteMany({}),
      Group.deleteMany({}),
      Membership.deleteMany({}),
      User.deleteMany({}),
    ]);

    teacherId = new Types.ObjectId();
    student1Id = new Types.ObjectId();
    student2Id = new Types.ObjectId();
    groupId = new Types.ObjectId();

    await User.create([
      {
        _id: teacherId,
        fullName: "معلم العلوم",
        email: "teacher@example.com",
        phone: "+201012345678",
        role: "teacher",
        status: "approved",
        passwordHash: "hash",
      },
      {
        _id: student1Id,
        fullName: "طالب أول",
        email: "student1@example.com",
        role: "student",
        status: "approved",
        passwordHash: "hash",
      },
      {
        _id: student2Id,
        fullName: "طالب ثان",
        email: "student2@example.com",
        role: "student",
        status: "approved",
        passwordHash: "hash",
      },
    ]);

    await Group.create({
      _id: groupId,
      name: "مجموعة الأحياء",
      teacherId,
      code: "K7M3QX9B",
    });

    await Membership.create([
      {
        groupId,
        studentId: student1Id,
        teacherId,
        status: "approved",
        removedBy: null,
        requestedAt: new Date(),
        statusChangedAt: new Date(),
        statusChangedBy: teacherId,
        rejectionReason: null,
        requestCount: 1,
        history: [],
      },
      {
        groupId,
        studentId: student2Id,
        teacherId,
        status: "approved",
        removedBy: null,
        requestedAt: new Date(),
        statusChangedAt: new Date(),
        statusChangedBy: teacherId,
        rejectionReason: null,
        requestCount: 1,
        history: [],
      },
    ]);
  });

  it("broadcast event creates one notification per approved student with stable sourceEventId", async () => {
    const announcementId = new Types.ObjectId();
    await dispatcher.dispatch({
      type: "announcement_published",
      announcementId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "مراجعة شاملة",
    });

    const notifs = await Notification.find({ type: "announcement_published" }).lean();
    expect(notifs).toHaveLength(2);
    expect(notifs.map((n) => n.recipientId.toString()).sort()).toEqual([student1Id.toString(), student2Id.toString()].sort());
    expect(notifs[0]?.sourceEventId).toBe(`announcement:${announcementId.toString()}:publish`);

    // Duplicate dispatch with identical event: idempotency prevents duplicate records
    await dispatcher.dispatch({
      type: "announcement_published",
      announcementId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "مراجعة شاملة",
    });

    const afterRetry = await Notification.find({ type: "announcement_published" }).lean();
    expect(afterRetry).toHaveLength(2);
  });

  it("handles all 9 approved notification event types correctly", async () => {
    const lessonId = new Types.ObjectId();
    const quizId = new Types.ObjectId();
    const assignmentId = new Types.ObjectId();
    const submissionId = new Types.ObjectId();
    const threadId = new Types.ObjectId();
    const postId = new Types.ObjectId();
    const replyPostId = new Types.ObjectId();
    const membershipId = new Types.ObjectId();

    // 1. lesson_published -> students
    await dispatcher.dispatch({
      type: "lesson_published",
      publishedAt: new Date(),
      lessonId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "الخلية النباتية",
    });

    // 2. quiz_published -> students
    await dispatcher.dispatch({
      type: "quiz_published",
      quizId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "اختبار قصير 1",
    });

    // 3. assignment_published -> students
    await dispatcher.dispatch({
      type: "assignment_published",
      assignmentId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "واجب الأسبوع",
    });

    // 4. assignment_graded -> student1
    await dispatcher.dispatch({
      type: "assignment_graded",
      submissionId,
      assignmentId,
      assignmentTitle: "واجب الأسبوع",
      groupId,
      groupName: "مجموعة الأحياء",
      studentId: student1Id,
    });

    // 5. qa_thread_created -> teacher
    await dispatcher.dispatch({
      type: "qa_thread_created",
      threadId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
    });

    // 6. qa_student_replied -> teacher
    await dispatcher.dispatch({
      type: "qa_student_replied",
      threadId,
      postId,
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
    });

    // 7. qa_reply_received -> student1
    await dispatcher.dispatch({
      type: "qa_reply_received",
      threadId,
      postId: replyPostId,
      groupId,
      groupName: "مجموعة الأحياء",
      studentId: student1Id,
    });

    // 8. membership_approved -> student1
    await dispatcher.dispatch({
      type: "membership_approved",
      membershipId,
      groupId,
      groupName: "مجموعة الأحياء",
      studentId: student1Id,
    });

    // Verify teacher inbox
    const teacherNotifs = await service.list(teacherId);
    expect(teacherNotifs.notifications).toHaveLength(2);
    expect(teacherNotifs.notifications.map((n) => n.type)).toContain("qa_thread_created");
    expect(teacherNotifs.notifications.map((n) => n.type)).toContain("qa_student_replied");

    // Verify student1 inbox
    const student1Notifs = await service.list(student1Id);
    expect(student1Notifs.notifications.length).toBeGreaterThanOrEqual(6);

    // Verify payload secrecy: no grade numbers or sensitive text in body
    for (const n of student1Notifs.notifications) {
      expect(n.body).not.toMatch(/\b(100|50|\d{1,3}%)\b/);
    }
  });

  it("notification read/unread operations and counts", async () => {
    await dispatcher.dispatch({
      type: "lesson_published",
      publishedAt: new Date(),
      lessonId: new Types.ObjectId(),
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "درس 1",
    });

    await dispatcher.dispatch({
      type: "quiz_published",
      quizId: new Types.ObjectId(),
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "اختبار 1",
    });

    // Initial unread count
    const unread = await service.countUnread(student1Id);
    expect(unread.count).toBe(2);

    const list = await service.list(student1Id);
    expect(list.notifications).toHaveLength(2);

    // Mark single notification as read
    const firstId = list.notifications[0]!.id;
    const marked = await service.markRead(student1Id, firstId);
    expect(marked.read).toBe(true);

    const countAfterOne = await service.countUnread(student1Id);
    expect(countAfterOne.count).toBe(1);

    // Mark all as read
    const allRes = await service.markAllRead(student1Id);
    expect(allRes.readCount).toBe(1);

    const finalCount = await service.countUnread(student1Id);
    expect(finalCount.count).toBe(0);
  });

  it("enforces recipient isolation on read operations", async () => {
    await dispatcher.dispatch({
      type: "lesson_published",
      publishedAt: new Date(),
      lessonId: new Types.ObjectId(),
      groupId,
      groupName: "مجموعة الأحياء",
      teacherId,
      title: "درس 1",
    });

    const s1List = await service.list(student1Id);
    const s1NotifId = s1List.notifications[0]!.id;

    // Student 2 cannot mark Student 1's notification as read
    await expect(service.markRead(student2Id, s1NotifId)).rejects.toThrow();

    // Teacher cannot mark student notification as read
    await expect(service.markRead(teacherId, s1NotifId)).rejects.toThrow();
  });

  const lesson = (over: Partial<{ lessonId: Types.ObjectId; publishedAt: Date; title: string }> = {}) => ({
    type: "lesson_published" as const,
    lessonId: new Types.ObjectId(),
    publishedAt: new Date(),
    groupId,
    groupName: "مجموعة الأحياء",
    teacherId,
    title: "درس",
    ...over,
  });

  it("writes nothing and never throws while the unique index is missing; direct mutations answer 503", async () => {
    const guard = createNotificationIndexGuard(async () => false);
    await expect(createNotificationDispatcher(guard).dispatch(lesson())).resolves.toBeUndefined();
    expect(await Notification.countDocuments()).toBe(0);

    const guarded = createNotificationService(guard);
    await expect(guarded.markAllRead(student1Id)).rejects.toMatchObject({ statusCode: 503, code: "SERVICE_UNAVAILABLE" });
    await expect(guarded.markRead(student1Id, new Types.ObjectId().toString())).rejects.toMatchObject({ statusCode: 503 });
    // Reading stays available (contract §8.3 guards the mutations).
    await expect(guarded.list(student1Id)).resolves.toMatchObject({ notifications: [] });
    await expect(guarded.countUnread(student1Id)).resolves.toEqual({ count: 0 });
  });

  it("a partial retry completes the missing recipients without duplicating the delivered ones", async () => {
    const event = lesson();
    await Membership.updateOne({ groupId, studentId: student2Id }, { $set: { status: "pending" } });
    await dispatcher.dispatch(event);
    expect(await Notification.countDocuments()).toBe(1);
    await Membership.updateOne({ groupId, studentId: student2Id }, { $set: { status: "approved" } });
    await dispatcher.dispatch(event);
    await dispatcher.dispatch(event);
    const stored = await Notification.find().lean();
    expect(stored.map((n) => n.recipientId.toString()).sort()).toEqual([student1Id.toString(), student2Id.toString()].sort());
  });

  it("filters suspended students and former members from every kind of event", async () => {
    await User.updateOne({ _id: student1Id }, { $set: { status: "suspended" } });
    await Membership.updateOne({ groupId, studentId: student2Id }, { $set: { status: "removed", removedBy: "teacher" } });
    await dispatcher.dispatch(lesson());
    for (const studentId of [student1Id, student2Id]) {
      await dispatcher.dispatch({ type: "assignment_graded", submissionId: new Types.ObjectId(), assignmentId: new Types.ObjectId(), assignmentTitle: "واجب", groupId, groupName: "مجموعة", studentId });
      await dispatcher.dispatch({ type: "qa_reply_received", threadId: new Types.ObjectId(), postId: new Types.ObjectId(), groupId, groupName: "مجموعة", studentId });
      await dispatcher.dispatch({ type: "membership_approved", membershipId: new Types.ObjectId(), groupId, groupName: "مجموعة", studentId });
    }
    expect(await Notification.countDocuments()).toBe(0);
  });

  it("composes the Q&A texts itself: a title or body handed in by a caller is never stored", async () => {
    const secret = { threadTitle: "عنوان-خاص-7731", title: "عنوان-خاص-7731", body: "متن-خاص-7731" };
    const base = { ...secret, threadId: new Types.ObjectId(), postId: new Types.ObjectId(), groupId, groupName: "مجموعة الأحياء" };
    await dispatcher.dispatch({ ...base, type: "qa_thread_created", teacherId } as never);
    await dispatcher.dispatch({ ...base, type: "qa_student_replied", teacherId } as never);
    await dispatcher.dispatch({ ...base, postId: new Types.ObjectId(), type: "qa_reply_received", studentId: student1Id } as never);
    const stored = await Notification.find().lean();
    expect(stored).toHaveLength(3);
    expect(JSON.stringify(stored)).not.toMatch(/7731/);
  });

  it("keeps composed titles within 120 characters", async () => {
    await dispatcher.dispatch(lesson({ title: "ع".repeat(120) }));
    const stored = await Notification.findOne().lean();
    expect(Array.from(stored?.title ?? "")).toHaveLength(120);
    expect(stored?.title.endsWith("\u2026")).toBe(true);
    expect(clipText("قصير", 120)).toBe("قصير");
  });

  it("the source hook swallows a throwing notifier and an unknown group", async () => {
    let calls = 0;
    const broken = {
      dispatch: async () => {
        calls += 1;
        throw new Error("down");
      },
    };
    await expect(notifyGroupEvent(broken, groupId, () => lesson())).resolves.toBeUndefined();
    await expect(notifyGroupEvent(broken, new Types.ObjectId(), () => lesson())).resolves.toBeUndefined();
    await expect(notifyGroupEvent(undefined, groupId, () => lesson())).resolves.toBeUndefined();
    expect(calls).toBe(1);
  });
});

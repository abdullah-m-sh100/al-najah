import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { User } from "../src/modules/auth/models/user.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { Notification, type NotificationLean } from "../src/modules/notifications/models/notification.model.js";
import { createNotificationDispatcher, type NotificationEvent } from "../src/modules/notifications/notification-dispatcher.js";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/notification.constants.js";
import { NOTIFICATION_MESSAGES_AR } from "../src/modules/notifications/notification-messages.ar.js";
import { createUser } from "./helpers/auth-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 7 — the exact Arabic payload of the nine notification events (contract §6.2, §10.1). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const ITEM = "الكسور العشرية";
const GROUP = "الرياضيات للصف العاشر";

/** [title, body] of every event. Changing a text is a product change: it must change here too. */
const EXPECTED: Record<NotificationEvent["type"], [string, string]> = {
  announcement_published: ["إعلان جديد: الكسور العشرية", "نشر المعلم إعلاناً جديداً في مجموعة الرياضيات للصف العاشر"],
  lesson_published: ["درس جديد: الكسور العشرية", "أضاف المعلم درساً جديداً إلى مجموعة الرياضيات للصف العاشر"],
  quiz_published: ["اختبار جديد: الكسور العشرية", "أصبح الاختبار متاحاً الآن في مجموعة الرياضيات للصف العاشر"],
  assignment_published: ["واجب جديد: الكسور العشرية", "تم نشر واجب جديد في مجموعة الرياضيات للصف العاشر"],
  assignment_graded: ["تم تصحيح الواجب: الكسور العشرية", "قام المعلم برصد درجتك وملاحظاته على الواجب في مجموعة الرياضيات للصف العاشر"],
  qa_reply_received: ["رد المعلم على استفسارك", "يوجد رد جديد من المعلم في مجموعة الرياضيات للصف العاشر"],
  membership_approved: ["تم قبول انضمامك للمجموعة", "وافق المعلم على انضمامك إلى مجموعة الرياضيات للصف العاشر"],
  qa_thread_created: ["لديك استفسار جديد", "وصلك استفسار جديد في مجموعة الرياضيات للصف العاشر"],
  qa_student_replied: ["يوجد رد جديد على استفسار", "أضاف الطالب ردًا جديدًا على استفسار في مجموعة الرياضيات للصف العاشر"],
};

describe.skipIf(!reachable)("the stored payload of the nine events", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    await clearCollections();
    await Promise.all([User.init(), Membership.init(), Notification.init()]);
    await Notification.createIndexes();
  });
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  it("keeps the exact titles, bodies, recipients, targets and event identities", async () => {
    const teacherId = (await createUser({ role: "teacher", fullName: "خالد محمود حسن" }))._id;
    const studentId = (await createUser({ role: "student", fullName: "سارة أحمد علي" }))._id;
    const groupId = new Types.ObjectId();
    await Membership.create({ groupId, studentId, teacherId, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });

    const id = () => new Types.ObjectId();
    const [announcementId, lessonId, quizId, assignmentId, submissionId, threadId, replyId, studentPostId, membershipId] = [id(), id(), id(), id(), id(), id(), id(), id(), id()];
    const publishedAt = new Date("2026-12-01T10:00:00.000Z");
    const group = { groupId, groupName: GROUP };
    const dispatcher = createNotificationDispatcher();
    const events: NotificationEvent[] = [
      { type: "announcement_published", announcementId, teacherId, title: ITEM, ...group },
      { type: "lesson_published", lessonId, publishedAt, teacherId, title: ITEM, ...group },
      { type: "quiz_published", quizId, teacherId, title: ITEM, ...group },
      { type: "assignment_published", assignmentId, teacherId, title: ITEM, ...group },
      { type: "assignment_graded", submissionId, assignmentId, assignmentTitle: ITEM, studentId, ...group },
      { type: "qa_reply_received", threadId, postId: replyId, studentId, ...group },
      { type: "membership_approved", membershipId, studentId, ...group },
      { type: "qa_thread_created", threadId, teacherId, ...group },
      { type: "qa_student_replied", threadId, postId: studentPostId, teacherId, ...group },
    ];
    for (const event of events) await dispatcher.dispatch(event);

    const stored = await Notification.find().lean<NotificationLean[]>();
    expect(stored).toHaveLength(9);
    const byType = new Map(stored.map((n) => [n.type, n]));
    const row = (type: NotificationEvent["type"]) => {
      const n = byType.get(type)!;
      return [n.recipientId.toString(), n.recipientRole, n.targetType, n.targetId.toString(), n.sourceEventId, n.title, n.body, n.groupName];
    };
    const s = studentId.toString();
    const t = teacherId.toString();
    const routing: Record<NotificationEvent["type"], string[]> = {
      announcement_published: [s, "student", "announcement", announcementId.toString(), `announcement:${announcementId}:publish`],
      lesson_published: [s, "student", "lesson", lessonId.toString(), `lesson:${lessonId}:publish:${publishedAt.getTime()}`],
      quiz_published: [s, "student", "quiz", quizId.toString(), `quiz:${quizId}:publish`],
      assignment_published: [s, "student", "assignment", assignmentId.toString(), `assignment:${assignmentId}:publish`],
      assignment_graded: [s, "student", "assignment", assignmentId.toString(), `submission:${submissionId}:grade:1`],
      qa_reply_received: [s, "student", "qa", threadId.toString(), `qa_post:${replyId}:created`],
      membership_approved: [s, "student", "membership", groupId.toString(), `membership:${membershipId}:approved`],
      qa_thread_created: [t, "teacher", "qa", threadId.toString(), `qa_thread:${threadId}:created`],
      qa_student_replied: [t, "teacher", "qa", threadId.toString(), `qa_post:${studentPostId}:created`],
    };
    for (const type of Object.keys(EXPECTED) as NotificationEvent["type"][]) {
      expect(row(type), type).toEqual([...routing[type], ...EXPECTED[type], GROUP]);
    }
  });
});

describe("the Arabic notification catalogue", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/modules/notifications/notification-messages.ar.ts", import.meta.url)), "utf8");

  it("has a message for each of the nine approved types, and nothing else", () => {
    expect(Object.keys(NOTIFICATION_MESSAGES_AR)).toEqual([...NOTIFICATION_TYPES].sort((a, b) => Object.keys(EXPECTED).indexOf(a) - Object.keys(EXPECTED).indexOf(b)));
    expect(Object.keys(NOTIFICATION_MESSAGES_AR)).toHaveLength(9);
  });

  it("is readable Arabic templates only: no escapes and no runtime import", () => {
    expect(source).toMatch(/[\u0600-\u06FF]/);
    expect(source).not.toMatch(/\\u06[0-9a-fA-F]{2}/);
    expect(source).not.toMatch(/^import (?!type )/m);
  });

  it("the Q&A messages use the group name only, whatever else a caller passes", () => {
    for (const type of ["qa_thread_created", "qa_student_replied", "qa_reply_received"] as const) {
      const message = NOTIFICATION_MESSAGES_AR[type]({ groupName: GROUP, itemTitle: "سري-4410", threadTitle: "سري-4410", body: "سري-4410" } as { groupName: string });
      expect(JSON.stringify(message)).not.toContain("4410");
      expect(message.body).toContain(GROUP);
    }
  });
});

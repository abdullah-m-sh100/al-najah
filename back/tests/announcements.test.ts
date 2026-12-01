import { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { User } from "../src/modules/auth/models/user.model.js";
import { Announcement } from "../src/modules/announcements/models/announcement.model.js";
import { Notification } from "../src/modules/notifications/models/notification.model.js";
import { createAnnouncementIndexGuard } from "../src/modules/announcements/announcement-access.js";
import { createAnnouncementService } from "../src/modules/announcements/announcement.service.js";
import { createNotificationDispatcher } from "../src/modules/notifications/notification-dispatcher.js";
import { connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const reachable = await isTestDatabaseReachable();

describe.skipIf(!reachable)("Sprint 7 — Announcements Service and API on alnajah_test", () => {
  let teacherId: Types.ObjectId;
  let otherTeacherId: Types.ObjectId;
  let studentId: Types.ObjectId;
  let otherStudentId: Types.ObjectId;
  let groupId: Types.ObjectId;
  let workspaceGroupId: Types.ObjectId;
  const dispatcher = createNotificationDispatcher();
  const service = createAnnouncementService(dispatcher, async () => {});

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
      Announcement.deleteMany({}),
      Notification.deleteMany({}),
      Group.deleteMany({}),
      Membership.deleteMany({}),
      User.deleteMany({}),
    ]);

    teacherId = new Types.ObjectId();
    otherTeacherId = new Types.ObjectId();
    studentId = new Types.ObjectId();
    otherStudentId = new Types.ObjectId();
    groupId = new Types.ObjectId();
    workspaceGroupId = new Types.ObjectId();

    await User.create([
      {
        _id: teacherId,
        fullName: "المعلم الأول",
        email: "teacher1@example.com",
        phone: "+201012345678",
        role: "teacher",
        status: "approved",
        passwordHash: "hash",
      },
      {
        _id: otherTeacherId,
        fullName: "معلم آخر",
        email: "other.teacher@example.com",
        phone: "+201012345679",
        role: "teacher",
        status: "approved",
        passwordHash: "hash",
      },
      {
        _id: studentId,
        fullName: "الطالب المعتمد",
        email: "student@example.com",
        role: "student",
        status: "approved",
        passwordHash: "hash",
      },
      {
        _id: otherStudentId,
        fullName: "طالب غير مشترك",
        email: "other.student@example.com",
        role: "student",
        status: "approved",
        passwordHash: "hash",
      },
    ]);

    await Group.create([
      {
        _id: groupId,
        name: "مجموعة الرياضيات",
        teacherId,
        code: "K7M3QX9P",
      },
      {
        _id: workspaceGroupId,
        name: "مجموعة مرتبطة بمساحة",
        teacherId,
        code: "K7M3QX9A",
      },
    ]);

    await Group.collection.updateOne(
      { _id: workspaceGroupId },
      { $set: { workspaceId: new Types.ObjectId() } },
    );

    await Membership.create({
      groupId,
      studentId,
      teacherId,
      status: "approved",
      removedBy: null,
      requestedAt: new Date(),
      statusChangedAt: new Date(),
      statusChangedBy: teacherId,
      rejectionReason: null,
      requestCount: 1,
      history: [],
    });
  });

  it("teacher can create draft, update, publish, and soft delete announcement", async () => {
    // 1. Create draft
    const created = await service.createDraft(teacherId, groupId.toString(), {
      title: "إعلان الاختبار القادم",
      body: "تفاصيل موعد الاختبار",
    });
    expect(created.id).toBeDefined();
    expect(created.status).toBe("draft");
    expect(created.revision).toBe(1);
    expect(created.publishedAt).toBeNull();

    // 2. Draft is invisible to students
    const studentList1 = await service.listStudentAnnouncements(studentId, groupId.toString());
    expect(studentList1.announcements).toHaveLength(0);

    // 3. Update announcement
    const updated = await service.update(teacherId, created.id, {
      revision: 1,
      title: "إعلان الاختبار النهائي",
      body: "تفاصيل محدثة للاختبار النهائي",
    });
    expect(updated.title).toBe("إعلان الاختبار النهائي");
    expect(updated.revision).toBe(2);

    // 4. Stale revision update fails with 409
    await expect(
      service.update(teacherId, created.id, {
        revision: 1,
        title: "تحديث قديم",
        body: "نص قديم",
      }),
    ).rejects.toThrow();

    // 5. Publish announcement
    const published = await service.publish(teacherId, created.id, { revision: 2 });
    expect(published.status).toBe("published");
    expect(published.publishedAt).not.toBeNull();
    expect(published.revision).toBe(3);

    // 6. Publishing again throws conflict
    await expect(service.publish(teacherId, created.id, { revision: 3 })).rejects.toThrow();

    // 7. Student can now see the published announcement
    const studentList2 = await service.listStudentAnnouncements(studentId, groupId.toString());
    expect(studentList2.announcements).toHaveLength(1);
    expect(studentList2.announcements[0]?.title).toBe("إعلان الاختبار النهائي");

    const studentView = await service.getStudentAnnouncement(studentId, created.id);
    expect(studentView.id).toBe(created.id);
    expect(studentView.body).toBe("تفاصيل محدثة للاختبار النهائي");

    // 8. Soft delete announcement
    const delRes = await service.softDelete(teacherId, created.id, { revision: 3 });
    expect(delRes.success).toBe(true);

    // 9. Soft-deleted announcement is hidden from student list and details
    const studentList3 = await service.listStudentAnnouncements(studentId, groupId.toString());
    expect(studentList3.announcements).toHaveLength(0);

    await expect(service.getStudentAnnouncement(studentId, created.id)).rejects.toThrow();
  });

  it("fails closed with 409 when group has a workspace association (S7-04)", async () => {
    await expect(
      service.createDraft(teacherId, workspaceGroupId.toString(), {
        title: "إعلان تجريبي",
        body: "محتوى",
      }),
    ).rejects.toMatchObject({
      code: "ANNOUNCEMENT_WORKSPACE_UNSUPPORTED",
      statusCode: 409,
    });
  });

  it("a stale revision answers with the stored revision, and concurrent writes let exactly one through", async () => {
    const draft = await service.createDraft(teacherId, groupId.toString(), { title: "إعلان متزامن", body: "محتوى" });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => service.publish(teacherId, draft.id, { revision: 1 })),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await Notification.countDocuments({ type: "announcement_published" })).toBe(1);
    await expect(service.update(teacherId, draft.id, { revision: 1, title: "تعديل قديم", body: "نص" })).rejects.toMatchObject({
      code: "ANNOUNCEMENT_REVISION_CONFLICT",
      details: { revision: 2 },
    });
    await expect(service.softDelete(teacherId, draft.id, { revision: 1 })).rejects.toMatchObject({ details: { revision: 2 } });
  });

  it("an existing announcement of a group that later gains a workspace stays listed; only creation is refused", async () => {
    const draft = await service.createDraft(teacherId, groupId.toString(), { title: "إعلان سابق", body: "محتوى" });
    await Group.collection.updateOne({ _id: groupId }, { $set: { workspaceId: new Types.ObjectId() } });
    const listed = await service.listTeacherAnnouncements(teacherId, groupId.toString());
    expect(listed.announcements.map((a) => a.id)).toEqual([draft.id]);
    await expect(service.createDraft(teacherId, groupId.toString(), { title: "إعلان جديد", body: "محتوى" })).rejects.toMatchObject({
      code: "ANNOUNCEMENT_WORKSPACE_UNSUPPORTED",
    });
  });

  it("writes fail closed with 503 while an announcement index is missing; nothing is stored", async () => {
    const guarded = createAnnouncementService(dispatcher, createAnnouncementIndexGuard(async () => false));
    await expect(guarded.createDraft(teacherId, groupId.toString(), { title: "إعلان", body: "محتوى" })).rejects.toMatchObject({
      statusCode: 503,
      code: "SERVICE_UNAVAILABLE",
    });
    expect(await Announcement.countDocuments()).toBe(0);
  });

  it("denies access to unauthorized teachers and students", async () => {
    const draft = await service.createDraft(teacherId, groupId.toString(), {
      title: "إعلان خاص",
      body: "محتوى الإعلان",
    });

    // Foreign teacher cannot view or edit
    await expect(service.getTeacherAnnouncement(otherTeacherId, draft.id)).rejects.toThrow();
    await expect(
      service.update(otherTeacherId, draft.id, { revision: 1, title: "تعديل غير مصرح", body: "نص" }),
    ).rejects.toThrow();

    // Non-member student cannot view published announcements
    await service.publish(teacherId, draft.id, { revision: 1 });
    await expect(service.listStudentAnnouncements(otherStudentId, groupId.toString())).rejects.toThrow();
    await expect(service.getStudentAnnouncement(otherStudentId, draft.id)).rejects.toThrow();
  });
});

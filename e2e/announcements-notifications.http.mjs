// Sprint 7 — Announcements and In-App Notifications HTTP integration test on COMPILED API
// (isolated copy of back/dist on :4100, connected to alnajah_test).
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  API, APP as ORIGIN, BACK, PASSWORD, TEST_URI, assertPortsFree, checker, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, seedUser, sleep, startApi, tempStorageDir, waitForStack,
} from "./lib/harness.mjs";

await assertPortsFree([4100]);
const col = await connectTestDatabase();
const COLLECTIONS = [
  "users",
  "teacherProfiles",
  "sessions",
  "pendingRegistrations",
  "groups",
  "memberships",
  "studentProfiles",
  "announcements",
  "notifications",
  "quizzes",
  "quizAttempts",
  "assignments",
  "assignmentSubmissions",
  "qaThreads",
  "qaPosts",
  "lessons",
  "lessonAttachments",
];
for (const c of COLLECTIONS) await col(c).deleteMany({});

// Ensure all older indexes are built first
ensureTestIndexes();

// Start with announcements and notifications collections dropped to test 503 readiness guard
for (const c of ["announcements", "notifications"]) {
  await col(c).drop().catch(() => undefined);
}

const teacherA = await seedUser(col, { email: "teacher_s7_a@example.com", role: "teacher", fullName: "أحمد علي محمود" });
const teacherB = await seedUser(col, { email: "teacher_s7_b@example.com", role: "teacher", fullName: "طارق زياد حسن" });
const student1 = await seedUser(col, { email: "student_s7_1@example.com", role: "student", fullName: "سارة محمد إبراهيم" });
const student2 = await seedUser(col, { email: "student_s7_2@example.com", role: "student", fullName: "عمر خالد يوسف" });
const student3 = await seedUser(col, { email: "student_s7_3@example.com", role: "student", fullName: "منى سعيد علي" });
await seedUser(col, { email: "student_s7_4@example.com", role: "student", fullName: "ليلى حسن محمود" });
await seedUser(col, { email: "admin_s7@example.com", role: "admin", fullName: "المسؤول الأول" });

const copy = prepareApiCopy();
const lessonStorage = tempStorageDir();
const submissionStorage = tempStorageDir();
const api = startApi(copy.dir, {
  CONTENT_STORAGE_DIR: lessonStorage,
  SUBMISSION_STORAGE_DIR: submissionStorage,
});

const { check, summary } = checker();
const oid = (id) => new mongoose.Types.ObjectId(id);

const member = async (studentId, groupId, teacherId, status) => {
  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  await col("memberships").insertOne({
    _id,
    groupId: oid(groupId),
    studentId: oid(studentId),
    teacherId: oid(teacherId),
    status,
    removedBy: null,
    requestedAt: now,
    statusChangedAt: now,
    statusChangedBy: oid(teacherId),
    rejectionReason: null,
    requestCount: 1,
    history: [],
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (status === "approved") {
    await col("groups").updateOne({ _id: oid(groupId) }, { $push: { seats: { membershipId: _id, reservedAt: now } } });
  }
  return _id;
};

function client() {
  let cookie = null;
  const call = async (method, path, body, headers = {}) => {
    const h = { Origin: ORIGIN, Accept: "application/json", ...headers };
    if (method !== "GET" && !h["Content-Type"]) h["Content-Type"] = "application/json";
    if (cookie) h.Cookie = cookie;
    const res = await fetch(API + path, {
      method,
      headers: h,
      body: method === "GET" ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const raw = Buffer.from(await res.arrayBuffer());
    const text = raw.toString("utf8");
    let json = null;
    if ((res.headers.get("content-type") ?? "").includes("json")) {
      try {
        json = JSON.parse(text);
      } catch {}
    }
    return { status: res.status, body: json, text, raw, headers: res.headers };
  };
  return {
    get: (p) => call("GET", p),
    post: (p, b) => call("POST", p, b),
    login: (email) => call("POST", "/auth/login", { email, password: PASSWORD }),
    cookie: () => cookie,
  };
}

try {
  await waitForStack();

  const cTeacherA = client();
  const cTeacherB = client();
  const cStudent1 = client();
  const cStudent2 = client();
  const cStudent3 = client();

  await cTeacherA.login("teacher_s7_a@example.com");
  await cTeacherB.login("teacher_s7_b@example.com");
  await cStudent1.login("student_s7_1@example.com");
  await cStudent2.login("student_s7_2@example.com");
  await cStudent3.login("student_s7_3@example.com");

  // Create Groups
  const g1Res = await cTeacherA.post("/teacher/groups", { name: "مجموعة الرياضيات المتقدمة" });
  check("1. teacher A creates group 1", g1Res.status === 201);
  const g1Id = g1Res.body.data.group.id;

  const gWorkspaceRes = await cTeacherA.post("/teacher/groups", { name: "مجموعة مرتبطة بمساحة عمل" });
  check("2. teacher A creates group 2", gWorkspaceRes.status === 201);
  const gWorkspaceId = gWorkspaceRes.body.data.group.id;

  // Artificially attach workspaceId to group in MongoDB to test S7-04 fail-closed rule
  await col("groups").updateOne(
    { _id: oid(gWorkspaceId) },
    { $set: { workspaceId: new mongoose.Types.ObjectId() } },
  );

  // Memberships
  await member(student1, g1Id, teacherA, "approved");
  await member(student2, g1Id, teacherA, "approved");
  const pendingMembership = await member(student3, g1Id, teacherA, "pending");

  // -------------------------------------------------------------
  // Step 1: 503 Readiness Guard (S7-11)
  // -------------------------------------------------------------
  const guardDraft = await cTeacherA.post(`/teacher/groups/${g1Id}/announcements`, {
    title: "إعلان تجريبي",
    body: "محتوى تجريبي",
  });
  check("3. announcements fail with 503 SERVICE_UNAVAILABLE when indexes are missing", guardDraft.status === 503 && guardDraft.body.error.code === "SERVICE_UNAVAILABLE");

  const guardRead = await cStudent1.get("/student/notifications");
  const guardWrite = await cStudent1.post("/student/notifications/read-all", {});
  check("4. missing indexes: the inbox still reads, its mutations answer 503", guardRead.status === 200 && guardWrite.status === 503 && guardWrite.body.error.code === "SERVICE_UNAVAILABLE", [guardRead.status, guardWrite.status]);

  // Build Sprint 7 indexes on alnajah_test
  const runEnsure = (scope) => {
    const res = spawnSync(
      process.execPath,
      [join(BACK, "dist", "maintenance", "ensure-indexes.js"), "--scope", scope, "--execute", "--confirm-database", "alnajah_test"],
      {
        cwd: BACK,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          DOTENV_CONFIG_PATH: join(BACK, "no-such-env-file"),
          MONGODB_URI: TEST_URI,
          NODE_ENV: "development",
        },
      },
    );
    if (res.status !== 0) throw new Error(`ensure-indexes failed for ${scope}: ${res.stderr || res.stdout}`);
  };

  runEnsure("announcements");
  runEnsure("notifications");

  // -------------------------------------------------------------
  // Step 2: S7-04 Workspace association refusal
  // -------------------------------------------------------------
  const wsAttempt = await cTeacherA.post(`/teacher/groups/${gWorkspaceId}/announcements`, {
    title: "إعلان في مساحة",
    body: "محتوى إعلان",
  });
  check("5. S7-04: group with workspace association is refused with 409 ANNOUNCEMENT_WORKSPACE_UNSUPPORTED", wsAttempt.status === 409 && wsAttempt.body.error.code === "ANNOUNCEMENT_WORKSPACE_UNSUPPORTED");

  // -------------------------------------------------------------
  // Step 3: Announcement Lifecycle (S7-01, S7-02, S7-03)
  // -------------------------------------------------------------
  // 1. Create draft
  const draftRes = await cTeacherA.post(`/teacher/groups/${g1Id}/announcements`, {
    title: "موعد الاختبار التجريبي الأول",
    body: "يرجى من جميع الطلاب مراجعة الوحدة الأولى والاستعداد للاختبار غداً.",
  });
  check("6. teacher creates draft announcement (201)", draftRes.status === 201 && draftRes.body.data.announcement.status === "draft");
  const announcementId = draftRes.body.data.announcement.id;

  // 2. Draft is invisible to students
  const sListDraft = await cStudent1.get(`/student/groups/${g1Id}/announcements`);
  check("7. students cannot see drafts (empty list)", sListDraft.status === 200 && sListDraft.body.data.announcements.length === 0);

  // 3. Valid update (revision 1 -> 2)
  const updateRes = await cTeacherA.post(`/teacher/announcements/${announcementId}/update`, {
    revision: 1,
    title: "موعد الاختبار التجريبي الأول المحدث",
    body: "تحديث: تم تأجيل الاختبار إلى يوم الأربعاء القادم.",
  });
  check("8. valid update succeeds with revision 2", updateRes.status === 200 && updateRes.body.data.announcement.revision === 2);

  // 4. Stale update conflict (sending revision 1 when current revision is 2)
  const staleRes = await cTeacherA.post(`/teacher/announcements/${announcementId}/update`, {
    revision: 1,
    title: "تحديث قديم",
    body: "نص قديم",
  });
  check("9. stale revision update fails with 409 ANNOUNCEMENT_REVISION_CONFLICT", staleRes.status === 409 && staleRes.body.error.code === "ANNOUNCEMENT_REVISION_CONFLICT");

  // 5. Foreign teacher cannot update or publish
  const foreignRes = await cTeacherB.post(`/teacher/announcements/${announcementId}/update`, {
    revision: 2,
    title: "تعديل غير مصرح",
    body: "نص غير مصرح",
  });
  check("10. foreign teacher denied access (404)", foreignRes.status === 404);

  // 6. Publish announcement
  const publishRes = await cTeacherA.post(`/teacher/announcements/${announcementId}/publish`, {
    revision: 2,
  });
  check("11. teacher publishes announcement (200, status=published)", publishRes.status === 200 && publishRes.body.data.announcement.status === "published");

  // 7. Double publication refusal
  const doublePubRes = await cTeacherA.post(`/teacher/announcements/${announcementId}/publish`, {
    revision: 3,
  });
  check("12. double publication refused with 409 ANNOUNCEMENT_ALREADY_PUBLISHED", doublePubRes.status === 409 && doublePubRes.body.error.code === "ANNOUNCEMENT_ALREADY_PUBLISHED");

  // 8. Published announcement visible to approved students
  const sListPub = await cStudent1.get(`/student/groups/${g1Id}/announcements`);
  check("13. published announcement visible to student", sListPub.status === 200 && sListPub.body.data.announcements.length === 1 && sListPub.body.data.announcements[0].id === announcementId);

  // -------------------------------------------------------------
  // Step 4: In-App Notifications Verification (S7-05..S7-08)
  // -------------------------------------------------------------
  // Student 1 (approved) has notification
  const n1Res = await cStudent1.get("/student/notifications");
  check("14. student 1 receives announcement_published notification", n1Res.status === 200 && n1Res.body.data.notifications.some((n) => n.type === "announcement_published" && n.targetId === announcementId));
  const notifId1 = n1Res.body.data.notifications.find((n) => n.type === "announcement_published")?.id;

  // Student 2 (approved) has notification
  const n2Res = await cStudent2.get("/student/notifications");
  check("15. student 2 receives announcement_published notification", n2Res.status === 200 && n2Res.body.data.notifications.some((n) => n.type === "announcement_published" && n.targetId === announcementId));

  // Student 3 (pending member) does NOT receive announcement notification
  const n3Res = await cStudent3.get("/student/notifications");
  check("16. pending student 3 does NOT receive notification", n3Res.status === 200 && !n3Res.body.data.notifications.some((n) => n.targetId === announcementId));

  // Unread count
  const unreadCount1 = await cStudent1.get("/student/notifications/unread-count");
  check("17. student 1 unread count is at least 1", unreadCount1.status === 200 && unreadCount1.body.data.count >= 1);

  // Recipient isolation: Student 2 cannot mark Student 1's notification as read
  const isolationRes = await cStudent2.post(`/student/notifications/${notifId1}/read`, {});
  check("18. recipient isolation: cannot mark another user's notification (404)", isolationRes.status === 404);

  // Mark single notification read
  const markReadRes = await cStudent1.post(`/student/notifications/${notifId1}/read`, {});
  check("19. student 1 marks notification read", markReadRes.status === 200 && markReadRes.body.data.notification.readAt !== null);

  // Mark all read
  const markAllRes = await cStudent2.post("/student/notifications/read-all", {});
  check("20. student 2 marks all read", markAllRes.status === 200 && markAllRes.body.data.readCount >= 1);

  const unreadCount2After = await cStudent2.get("/student/notifications/unread-count");
  check("21. student 2 unread count is 0 after mark-all-read", unreadCount2After.status === 200 && unreadCount2After.body.data.count === 0);

  // -------------------------------------------------------------
  // Step 5: Educational Events Notification Integration
  // -------------------------------------------------------------
  // Q&A Thread created by student 1
  const qaThreadRes = await cStudent1.post("/student/qa/threads", {
    groupId: g1Id,
    title: "سؤال حول مسألة المصفوفات",
    body: "هل يمكن استخدام طريقة كرامر في حل هذه المسألة؟",
  });
  check("22. student 1 starts Q&A thread", qaThreadRes.status === 201);
  const threadId = qaThreadRes.body.data.thread.id;

  // Teacher A should receive qa_thread_created notification
  const teacherNotifs = await cTeacherA.get("/teacher/notifications");
  check("23. teacher receives qa_thread_created notification", teacherNotifs.status === 200 && teacherNotifs.body.data.notifications.some((n) => n.type === "qa_thread_created" && n.targetId === threadId));

  // Teacher A replies
  const teacherReplyRes = await cTeacherA.post(`/teacher/qa/threads/${threadId}/posts`, {
    body: "نعم، طريقة كرامر مناسبة تماماً إذا كان المحدد لا يساوي صفراً.",
  });
  check("24. teacher replies to Q&A thread", teacherReplyRes.status === 201);

  // Student 1 should receive qa_reply_received notification
  const student1NotifsAfter = await cStudent1.get("/student/notifications");
  check("25. student receives qa_reply_received notification", student1NotifsAfter.status === 200 && student1NotifsAfter.body.data.notifications.some((n) => n.type === "qa_reply_received" && n.targetId === threadId));

  // The remaining events: lesson, quiz, assignment, grade, student reply, membership approval.
  const inboxOf = async (client_, side = "student") => (await client_.get(`/${side}/notifications?limit=50`)).body.data.notifications;
  const count = () => col("notifications").countDocuments();

  const lesson = (await cTeacherA.post(`/teacher/groups/${g1Id}/lessons`, { title: "الدرس الأول" })).body.data.lesson;
  const lessonPub = await cTeacherA.post(`/teacher/lessons/${lesson.id}/publish`, { revision: 1 });
  const quiz = (await cTeacherA.post(`/teacher/groups/${g1Id}/quizzes`, { title: "اختبار المصفوفات", questions: [{ type: "true_false", text: "المحدد عدد", correct: true, points: 2 }] })).body.data.quiz;
  const quizPub = await cTeacherA.post(`/teacher/quizzes/${quiz.id}/publish`, { revision: 1 });
  const assignment = (await cTeacherA.post(`/teacher/groups/${g1Id}/assignments`, { title: "واجب المصفوفات", instructions: "حلّ التمارين", submissionMode: "text" })).body.data.assignment;
  const assignmentPub = await cTeacherA.post(`/teacher/assignments/${assignment.id}/publish`, { revision: 1 });
  check("23a. lesson, quiz and assignment publish (200)", [lessonPub, quizPub, assignmentPub].every((r) => r.status === 200), [lessonPub.status, quizPub.status, assignmentPub.status]);

  const submitted = await cStudent1.post(`/student/assignments/${assignment.id}/submission`, { revision: 0, text: "هذا حلي" });
  const submission = await col("assignmentSubmissions").findOne({ assignmentId: oid(assignment.id), studentId: oid(student1) });
  const gradePath = `/teacher/assignments/${assignment.id}/submissions/${submission?._id}/grade`;
  const graded = await cTeacherA.post(gradePath, { revision: 1, gradeRevision: 0, score: 87, feedback: "ملاحظة خاصة" });
  const regraded = await cTeacherA.post(gradePath, { revision: 1, gradeRevision: 1, score: 91, feedback: "تعديل" });
  const studentReply = await cStudent1.post(`/student/qa/threads/${threadId}/posts`, { body: "شكرًا للتوضيح" });
  const approved = await cTeacherA.post(`/teacher/memberships/${pendingMembership}/approve`, {});
  check("23b. submit, grade twice, student reply, approve membership", submitted.status === 200 && graded.status === 200 && regraded.status === 200 && studentReply.status === 201 && approved.status === 200, [submitted.status, graded.status, regraded.status, studentReply.status, approved.status]);

  const s1 = await inboxOf(cStudent1);
  const has = (list, type, targetId) => list.filter((n) => n.type === type && n.targetId === targetId).length;
  check("23c. lesson_published reaches the member once", has(s1, "lesson_published", lesson.id) === 1);
  check("23d. quiz_published reaches the member once", has(s1, "quiz_published", quiz.id) === 1);
  check("23e. assignment_published reaches the member once", has(s1, "assignment_published", assignment.id) === 1);
  check("23f. assignment_graded once only (the re-grade is silent), without score or feedback", has(s1, "assignment_graded", assignment.id) === 1 && !/87|91|ملاحظة خاصة/.test(JSON.stringify(s1.filter((n) => n.type === "assignment_graded").map((n) => [n.title, n.body]))), s1.filter((n) => n.type === "assignment_graded").map((n) => [n.title, n.body]));
  const s3 = await inboxOf(cStudent3);
  check("23g. membership_approved reaches the approved student, with the group as target", s3.length === 1 && s3[0].type === "membership_approved" && s3[0].targetId === g1Id, s3.map((n) => n.type));
  const t = await inboxOf(cTeacherA, "teacher");
  check("23h. qa_student_replied reaches the teacher once", has(t, "qa_student_replied", threadId) === 1);
  const types = new Set((await col("notifications").find().toArray()).map((n) => n.type));
  check("23i. all nine approved event types were produced", types.size === 9, [...types]);

  // Privacy: the private thread title and messages appear in no record and no inbox response, of either role.
  const PRIVATE_QA = /سؤال حول مسألة المصفوفات|طريقة كرامر|للتوضيح/;
  const exposed = [
    await col("notifications").find().toArray(),
    (await cStudent1.get("/student/notifications?limit=50")).body,
    (await cStudent1.get("/student/notifications?page=1&limit=5")).body,
    (await cTeacherA.get("/teacher/notifications?limit=50")).body,
    (await cTeacherA.get("/teacher/notifications?page=1&limit=5")).body,
  ].map((value) => JSON.stringify(value));
  const qaTitles = (await col("notifications").find({ targetType: "qa" }).toArray()).map((n) => n.title);
  check("23q. no private Q&A title or message in any record or inbox response", qaTitles.length >= 3 && exposed.every((text) => text.length > 2 && !PRIVATE_QA.test(text)), qaTitles);

  // Duplicate prevention at the database
  const sample = await col("notifications").findOne({});
  const { _id: _ignored, ...copyOfSample } = sample;
  const duplicate = await col("notifications").insertOne(copyOfSample).then(() => "inserted", (error) => error.code);
  check("23j. the unique {sourceEventId, recipientId} index refuses a second record", duplicate === 11000, duplicate);

  // Best effort: with the notification store refusing every insert, the source operation still commits.
  const before = await count();
  await mongoose.connection.db.command({ collMod: "notifications", validator: { never: { $exists: true } }, validationLevel: "strict" });
  const failing = (await cTeacherA.post(`/teacher/groups/${g1Id}/announcements`, { title: "إعلان أثناء العطل", body: "نص" })).body.data.announcement;
  const failingPub = await cTeacherA.post(`/teacher/announcements/${failing.id}/publish`, { revision: 1 });
  await mongoose.connection.db.command({ collMod: "notifications", validator: {} });
  const stored = await col("announcements").findOne({ _id: oid(failing.id) });
  check("23k. a failing notification insert never fails or undoes the publication", failingPub.status === 200 && stored?.status === "published" && (await count()) === before, [failingPub.status, stored?.status]);
  const failingDel = await cTeacherA.post(`/teacher/announcements/${failing.id}/delete`, { revision: 2 });
  check("23l. cleanup of that announcement", failingDel.status === 200);

  // Isolation: a non-member, a foreign teacher and an administrator
  const cStudent4 = client();
  const cAdmin = client();
  await cStudent4.login("student_s7_4@example.com");
  await cAdmin.login("admin_s7@example.com");
  const outsider = [await cStudent4.get(`/student/groups/${g1Id}/announcements`), await cStudent4.get(`/student/announcements/${announcementId}`), await cTeacherB.get(`/teacher/groups/${g1Id}/announcements`), await cTeacherB.get(`/teacher/announcements/${announcementId}`)];
  check("23m. non-member and foreign teacher get 404", outsider.every((r) => r.status === 404), outsider.map((r) => r.status));
  check("23n. the non-member has an empty inbox", (await inboxOf(cStudent4)).length === 0);
  const adminTries = [await cAdmin.get("/student/notifications"), await cAdmin.get("/teacher/notifications"), await cAdmin.get(`/student/announcements/${announcementId}`), await cAdmin.get(`/teacher/announcements/${announcementId}`)];
  check("23o. the administrator is refused everywhere (403)", adminTries.every((r) => r.status === 403), adminTries.map((r) => r.status));

  // A suspended student loses access and is not a recipient any more.
  await col("users").updateOne({ _id: student2 }, { $set: { status: "suspended" } });
  const suspendedBefore = await col("notifications").countDocuments({ recipientId: student2 });
  const lateAnnouncement = (await cTeacherA.post(`/teacher/groups/${g1Id}/announcements`, { title: "إعلان لاحق", body: "نص" })).body.data.announcement;
  await cTeacherA.post(`/teacher/announcements/${lateAnnouncement.id}/publish`, { revision: 1 });
  const suspendedRead = await cStudent2.get("/student/notifications");
  check("23p. a suspended student cannot read and receives nothing new", [401, 403].includes(suspendedRead.status) && (await col("notifications").countDocuments({ recipientId: student2 })) === suspendedBefore, suspendedRead.status);
  await cTeacherA.post(`/teacher/announcements/${lateAnnouncement.id}/delete`, { revision: 2 });

  // -------------------------------------------------------------
  // Step 6: Announcement Soft Deletion (S7-01)
  // -------------------------------------------------------------
  const delRes = await cTeacherA.post(`/teacher/announcements/${announcementId}/delete`, { revision: 3 });
  check("26. teacher soft deletes announcement (200)", delRes.status === 200 && delRes.body.data.success === true);

  const sListAfterDel = await cStudent1.get(`/student/groups/${g1Id}/announcements`);
  check("27. soft deleted announcement invisible to students", sListAfterDel.status === 200 && sListAfterDel.body.data.announcements.length === 0);

  const tListAfterDel = await cTeacherA.get(`/teacher/groups/${g1Id}/announcements`);
  check("28. soft deleted announcement excluded from teacher active list", tListAfterDel.status === 200 && tListAfterDel.body.data.announcements.length === 0);
} catch (err) {
  // An exception must never end as a green run.
  console.error("Test execution error:", err);
  check("the suite ran to completion", false, String(err));
} finally {
  const failed = summary();
  api.kill();
  await sleep(500);
  copy.cleanup();
  for (const dir of [lessonStorage, submissionStorage]) rmSync(dir, { recursive: true, force: true });
  await mongoose.disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

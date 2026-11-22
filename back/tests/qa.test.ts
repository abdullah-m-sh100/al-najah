import { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { QaPost } from "../src/modules/qa/models/qa-post.model.js";
import { QaThread } from "../src/modules/qa/models/qa-thread.model.js";
import { createQaIndexGuard } from "../src/modules/qa/qa-access.js";
import { createSessionFor, createUser, HOUR } from "./helpers/auth-fixtures.js";
import { adultStudent, groupOf, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 6 — the private educational Q&A «اسأل المعلم» (contract §9). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const PRIVATE = /teacherId|studentId|authorId|schemaVersion|"_id"|"__v"|passwordHash|workspaceId|@/;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

describe.skipIf(!reachable)("private Q&A API on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let B: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init(), QaThread.init(), QaPost.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes(), QaThread.createIndexes(), QaPost.createIndexes()]);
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
  const T = (path: string) => `/api/v1/teacher${path}`;
  const S = (path: string) => `/api/v1/student/qa${path}`;

  async function member(groupId = A.group._id, teacherId = A.teacher._id, name = "سارة أحمد علي", status: "approved" | "pending" | "rejected" | "removed" = "approved") {
    const s = await adultStudent(name);
    const m = await Membership.create({ groupId, studentId: s._id, teacherId, status, removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });
    if (status === "approved") await Group.updateOne({ _id: groupId }, { $push: { seats: { membershipId: m._id, reservedAt: new Date() } } });
    return { student: s, membership: m, token: (await createSessionFor(h.sessions, s._id)).token };
  }
  const ask = (token: string, over: Record<string, unknown> = {}, groupId = A.group._id.toString()) =>
    h.post(S("/threads"), { groupId, title: "سؤال عن الدرس الثالث", body: "ما المقصود بالمعادلة الخطية؟", ...over }, token);
  const tStart = (membershipId: string, over: Record<string, unknown> = {}, token = tokenA, groupId = A.group._id.toString()) =>
    h.post(T(`/groups/${groupId}/qa/threads`), { membershipId, title: "متابعة واجبك", body: "لاحظت تأخرك في الحل", ...over }, token);
  const sReply = (token: string, id: string, body = "شكرًا، فهمت") => h.post(S(`/threads/${id}/posts`), { body }, token);
  const tReply = (id: string, body = "المعادلة الخطية هي ...", token = tokenA) => h.post(T(`/qa/threads/${id}/posts`), { body }, token);
  const threadOf = async (token: string, id: string, side: "s" | "t" = "s", query = "") => h.get(side === "s" ? S(`/threads/${id}${query}`) : T(`/qa/threads/${id}${query}`), token);

  // ================================================================== starting and replying
  describe("a private conversation between ONE student and the owning teacher", () => {
    it("a student starts a question: 201, own view with the opening post; the teacher sees it in the inbox with the student's name only", async () => {
      const st = await member();
      const res = await ask(st.token);
      expect(res.status).toBe(201);
      const { thread, posts, group } = res.body.data;
      expect(thread).toMatchObject({ title: "سؤال عن الدرس الثالث", createdBy: "student", postCount: 1, deleted: false, deletedBy: null });
      expect(thread).not.toHaveProperty("student"); // the student's own view carries no name
      expect(group).toMatchObject({ name: "الرياضيات للصف العاشر" });
      expect(posts).toEqual([expect.objectContaining({ authorRole: "student", mine: true, isOpening: true, body: "ما المقصود بالمعادلة الخطية؟", edited: false, deleted: false, revision: 1 })]);
      expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
      const doc = await QaThread.collection.findOne({ _id: new Types.ObjectId(thread.id) });
      expect(String(doc?.studentId)).toBe(st.student._id.toString());
      expect(String(doc?.teacherId)).toBe(A.teacher._id.toString());
      expect(doc).not.toHaveProperty("workspaceId");
      const inbox = await h.get(T(`/groups/${A.group._id}/qa/threads`), tokenA);
      expect(inbox.status).toBe(200);
      expect(inbox.body.data.threads).toEqual([expect.objectContaining({ id: thread.id, title: "سؤال عن الدرس الثالث", student: { fullName: "سارة أحمد علي" }, postCount: 1, createdBy: "student" })]);
      expect(JSON.stringify(inbox.body)).not.toMatch(PRIVATE);
    });

    it("the teacher replies; the student sees the reply and may answer inside their own thread", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      const reply = await tReply(id);
      expect(reply.status).toBe(201);
      expect(reply.body.data.post).toMatchObject({ authorRole: "teacher", mine: true, isOpening: false, body: "المعادلة الخطية هي ..." });
      h.clock.advance(1000);
      const answer = await sReply(st.token, id);
      expect(answer.status).toBe(201);
      const view = await threadOf(st.token, id);
      expect(view.body.data.posts.map((p: Json) => [p.authorRole, p.mine, p.body])).toEqual([["student", true, "ما المقصود بالمعادلة الخطية؟"], ["teacher", false, "المعادلة الخطية هي ..."], ["student", true, "شكرًا، فهمت"]]);
      expect(view.body.data.thread.postCount).toBe(3);
      const teacherView = await threadOf(tokenA, id, "t");
      expect(teacherView.body.data.posts.map((p: Json) => p.mine)).toEqual([false, true, false]);
      expect(teacherView.body.data.thread.student).toEqual({ fullName: "سارة أحمد علي" });
    });

    it("the teacher starts a thread for ONE approved student, named by the MEMBERSHIP id", async () => {
      const st = await member();
      const res = await tStart(String(st.membership._id));
      expect(res.status).toBe(201);
      expect(res.body.data.thread).toMatchObject({ createdBy: "teacher", title: "متابعة واجبك", student: { fullName: "سارة أحمد علي" } });
      expect(res.body.data.posts[0]).toMatchObject({ authorRole: "teacher", mine: true, isOpening: true });
      const mine = await h.get(S(`/threads?groupId=${A.group._id}`), st.token);
      expect(mine.body.data.threads.map((t: Json) => [t.title, t.createdBy])).toEqual([["متابعة واجبك", "teacher"]]);
      expect((await sReply(st.token, res.body.data.thread.id, "حاضر")).status).toBe(201); // the student answers inside it
    });

    it("a teacher cannot address a membership that is not an approved one of THEIR group (all the same 404)", async () => {
      const own = await member();
      const pending = await member(A.group._id, A.teacher._id, "طالب معلق", "pending");
      const rejected = await member(A.group._id, A.teacher._id, "طالب مرفوض", "rejected");
      const removed = await member(A.group._id, A.teacher._id, "طالب مُزال", "removed");
      const foreign = await member(B.group._id, B.teacher._id, "طالب المعلم الآخر");
      for (const id of [pending.membership._id, rejected.membership._id, removed.membership._id, foreign.membership._id, new Types.ObjectId()]) {
        expect((await tStart(String(id))).status, String(id)).toBe(404);
      }
      expect((await tStart(String(own.membership._id), {}, tokenB)).status).toBe(404); // another teacher, even with a valid membership
      expect((await h.post(T(`/groups/${A.group._id}/qa/threads`), { studentId: String(own.student._id), title: "متابعة", body: "نص" }, tokenA)).status).toBe(400);
      await User.updateOne({ _id: own.student._id }, { $set: { status: "suspended" } });
      expect((await tStart(String(own.membership._id))).status).toBe(404); // an account that is not approved cannot be addressed
      expect(await QaThread.countDocuments()).toBe(0);
    });

    it("replies are limited to the participants: a student only in their own thread, a teacher only in their own groups' threads", async () => {
      const s1 = await member(A.group._id, A.teacher._id, "الطالبة الأولى");
      const s2 = await member(A.group._id, A.teacher._id, "الطالب الثاني");
      const id = (await ask(s1.token)).body.data.thread.id;
      expect((await sReply(s2.token, id)).status).toBe(404);
      expect((await tReply(id, "رد", tokenB)).status).toBe(404);
      expect(await QaPost.countDocuments({ threadId: id })).toBe(1);
      expect((await h.post(S(`/threads/${id}/posts`), { body: "نص", authorRole: "teacher" }, s1.token)).status).toBe(400);
      expect((await h.post(S(`/threads/${id}/posts`), { body: "نص", studentId: String(s2.student._id) }, s1.token)).status).toBe(400);
    });
  });

  // ================================================================== privacy (S6-19)
  describe("privacy", () => {
    it("another student never sees the thread or learns that it exists; a student's list holds only their own threads", async () => {
      const s1 = await member(A.group._id, A.teacher._id, "الطالبة الأولى");
      const s2 = await member(A.group._id, A.teacher._id, "الطالب الثاني");
      const secret = "سؤال خاص جدًا 7731";
      const id = (await ask(s1.token, { body: secret })).body.data.thread.id;
      await tReply(id, "جواب خاص 5521");
      await ask(s2.token, { title: "سؤال الطالب الثاني", body: "نص الثاني" });
      expect((await threadOf(s2.token, id)).status).toBe(404);
      const list2 = await h.get(S(`/threads?groupId=${A.group._id}`), s2.token);
      expect(list2.body.data.threads.map((t: Json) => t.title)).toEqual(["سؤال الطالب الثاني"]);
      expect(list2.body.data.pagination.total).toBe(1);
      expect(JSON.stringify(list2.body)).not.toMatch(/7731|5521|الطالبة الأولى/);
      for (const [method, path, payload] of [
        ["post", S(`/threads/${id}/delete`), {}],
        ["post", S(`/threads/${id}/posts`), { body: "تسلل" }],
      ] as const) {
        const res = await h[method](path, payload, s2.token);
        expect(res.status, path).toBe(404);
        expect(res.text).not.toMatch(/7731|5521/);
      }
      const postId = String((await QaPost.findOne({ threadId: id, isOpening: true }).lean())?._id);
      expect((await h.post(S(`/posts/${postId}/update`), { revision: 1, body: "تغيير" }, s2.token)).status).toBe(404);
      expect((await h.post(S(`/posts/${postId}/delete`), {}, s2.token)).status).toBe(404);
      expect((await QaPost.findById(postId).lean())?.body).toBe(secret);
    });

    it("another teacher, an administrator, a pending teacher and anonymous visitors have no access; there is no administrator route", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      expect((await threadOf(tokenB, id, "t")).status).toBe(404);
      expect((await h.get(T(`/groups/${A.group._id}/qa/threads`), tokenB)).status).toBe(404);
      expect((await h.post(T(`/qa/threads/${id}/delete`), {}, tokenB)).status).toBe(404);
      for (const [path, token] of [[T(`/qa/threads/${id}`), adminToken], [T(`/groups/${A.group._id}/qa/threads`), adminToken], [S(`/threads/${id}`), adminToken], [S(`/threads?groupId=${A.group._id}`), adminToken]] as const) {
        expect((await h.get(path, token)).status, path).toBe(403);
      }
      for (const path of [T(`/qa/threads/${id}`), S(`/threads/${id}`)]) expect((await h.get(path)).status, path).toBe(401);
      expect((await h.get(T(`/qa/threads/${id}`), st.token)).status).toBe(403); // a student on a teacher route
      expect((await h.get(S(`/threads/${id}`), tokenA)).status).toBe(403); // a teacher on a student route
      expect((await h.get("/api/v1/admin/qa", adminToken)).status).toBe(404);
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
      expect((await threadOf(tokenA, id, "t")).status).toBe(403);
    });

    it("cross-group isolation: a thread of one group is not listed under another and its group id is not usable elsewhere", async () => {
      const two = await groupOf(A.teacher._id, "مجموعة ثانية للمعلم نفسه");
      const st = await member();
      await Membership.create({ groupId: two._id, studentId: st.student._id, teacherId: A.teacher._id, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
      await ask(st.token, { title: "سؤال المجموعة الأولى" });
      await ask(st.token, { title: "سؤال المجموعة الثانية" }, two._id.toString());
      expect((await h.get(S(`/threads?groupId=${A.group._id}`), st.token)).body.data.threads.map((t: Json) => t.title)).toEqual(["سؤال المجموعة الأولى"]);
      expect((await h.get(S(`/threads?groupId=${two._id}`), st.token)).body.data.threads.map((t: Json) => t.title)).toEqual(["سؤال المجموعة الثانية"]);
      expect((await h.get(T(`/groups/${two._id}/qa/threads`), tokenA)).body.data.threads).toHaveLength(1);
      const foreign = await ask(st.token, {}, B.group._id.toString()); // a group the student does not belong to
      expect(foreign.status).toBe(404);
      expect((await h.get(S(`/threads?groupId=${B.group._id}`), st.token)).status).toBe(404);
    });

    it("pending, rejected and removed members, strangers and an unapproved owner cannot ask or read; suspended students are denied", async () => {
      for (const status of ["pending", "rejected", "removed"] as const) {
        const m = await member(A.group._id, A.teacher._id, `طالب ${status}`, status);
        expect((await ask(m.token)).status, status).toBe(404);
        expect((await h.get(S(`/threads?groupId=${A.group._id}`), m.token)).status, status).toBe(404);
      }
      const stranger = await adultStudent("غريب");
      expect((await ask((await createSessionFor(h.sessions, stranger._id)).token)).status).toBe(404);
      const ok = await member();
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
      expect((await ask(ok.token)).status).toBe(404);
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "approved" } });
      await User.updateOne({ _id: ok.student._id }, { $set: { status: "suspended" } });
      expect((await ask(ok.token)).status).toBe(403);
      expect((await ask((await createSessionFor(h.sessions, ok.student._id)).token)).status).toBe(403);
      expect(await QaThread.countDocuments()).toBe(0);
    });

    it("a student who leaves the group loses the thread; the teacher keeps it", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      await Membership.updateOne({ _id: st.membership._id }, { $set: { status: "removed" } });
      expect((await threadOf(st.token, id)).status).toBe(404);
      expect((await sReply(st.token, id)).status).toBe(404);
      expect((await h.get(S(`/threads?groupId=${A.group._id}`), st.token)).status).toBe(404);
      const teacher = await threadOf(tokenA, id, "t");
      expect(teacher.status).toBe(200);
      expect(teacher.body.data.posts).toHaveLength(1);
    });
  });

  // ================================================================== editing and deleting (S6-22)
  describe("editing, deletion and moderation", () => {
    it("an author edits their own post (marked edited) with the revision; a stale revision is 409; nobody edits another's text", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      const reply = (await tReply(id)).body.data.post;
      const opening = (await threadOf(st.token, id)).body.data.posts[0];
      const edited = await h.post(S(`/posts/${opening.id}/update`), { revision: 1, body: "سؤال بعد التعديل" }, st.token);
      expect(edited.status).toBe(200);
      expect(edited.body.data.post).toMatchObject({ body: "سؤال بعد التعديل", edited: true, revision: 2, mine: true });
      const stale = await h.post(S(`/posts/${opening.id}/update`), { revision: 1, body: "قديم" }, st.token);
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "QA_POST_REVISION_CONFLICT", details: { revision: 2 } });
      // the title never changes
      expect((await threadOf(st.token, id)).body.data.thread.title).toBe("سؤال عن الدرس الثالث");
      expect((await h.post(S(`/posts/${opening.id}/update`), { revision: 2, body: "x", title: "عنوان جديد" }, st.token)).status).toBe(400);
      // a student cannot edit the teacher's reply, the teacher cannot edit the student's question
      expect((await h.post(S(`/posts/${reply.id}/update`), { revision: 1, body: "تزوير" }, st.token)).status).toBe(404);
      expect((await h.post(T(`/qa/posts/${opening.id}/update`), { revision: 2, body: "تعديل المعلم" }, tokenA)).status).toBe(404);
      expect((await QaPost.findById(reply.id).lean())?.body).toBe("المعادلة الخطية هي ...");
      expect((await QaPost.findById(opening.id).lean())?.body).toBe("سؤال بعد التعديل");
      // the teacher edits their own
      const own = await h.post(T(`/qa/posts/${reply.id}/update`), { revision: 1, body: "رد معدّل" }, tokenA);
      expect(own.body.data.post).toMatchObject({ body: "رد معدّل", edited: true, revision: 2 });
      // parallel edits with the same revision: one winner
      const racers = await Promise.all([1, 2, 3].map((i) => h.post(S(`/posts/${opening.id}/update`), { revision: 2, body: `نسخة ${i}` }, st.token)));
      expect(racers.filter((r) => r.status === 200)).toHaveLength(1);
    });

    it("deleting a reply erases its text everywhere: the tombstone carries no text and no response leaks it", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      const mine = (await sReply(st.token, id, "رد سيُحذف 9142")).body.data.post;
      const del = await h.post(S(`/posts/${mine.id}/delete`), {}, st.token);
      expect(del.status).toBe(200);
      expect(del.body.data.post).toMatchObject({ deleted: true, deletedBy: "student", body: null, edited: false });
      const doc = await QaPost.findById(mine.id).lean();
      expect(doc).toMatchObject({ body: null, deletedBy: "student" });
      expect(doc?.deletedAt).not.toBeNull();
      for (const [path, token] of [[S(`/threads/${id}`), st.token], [T(`/qa/threads/${id}`), tokenA]] as const) {
        const view = await h.get(path, token);
        expect(view.text, path).not.toMatch(/9142/);
        expect(view.body.data.posts.find((p: Json) => p.id === mine.id)).toMatchObject({ deleted: true, deletedBy: "student", body: null });
        expect(view.body.data.thread.postCount).toBe(1); // only the visible post counts
      }
      expect((await h.post(S(`/posts/${mine.id}/update`), { revision: 1, body: "إحياء" }, st.token)).status).toBe(404); // a deleted post cannot be edited
      expect((await h.post(S(`/posts/${mine.id}/delete`), {}, st.token)).status).toBe(200); // idempotent
    });

    it("the owning teacher moderates: deletes a student's reply (text erased, deletedBy teacher); a student cannot delete the teacher's post", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id;
      const reply = (await tReply(id, "رد المعلم")).body.data.post;
      const studentReply = (await sReply(st.token, id, "كلام غير لائق 4408")).body.data.post;
      expect((await h.post(S(`/posts/${reply.id}/delete`), {}, st.token)).status).toBe(404);
      expect((await h.post(T(`/qa/posts/${studentReply.id}/delete`), {}, tokenB)).status).toBe(404);
      const mod = await h.post(T(`/qa/posts/${studentReply.id}/delete`), {}, tokenA);
      expect(mod.body.data.post).toMatchObject({ deleted: true, deletedBy: "teacher", body: null, authorRole: "student" });
      expect(JSON.stringify((await threadOf(st.token, id)).body)).not.toMatch(/4408/);
      expect((await QaPost.findById(studentReply.id).lean())?.body).toBeNull();
      expect((await QaPost.findById(reply.id).lean())?.body).toBe("رد المعلم");
    });

    it("deleting a thread erases its title and every text; it stays as a tombstone and refuses replies", async () => {
      const st = await member();
      const id = (await ask(st.token, { title: "عنوان سيُمحى", body: "متن 3317" })).body.data.thread.id;
      await tReply(id, "جواب 6620");
      const del = await h.post(S(`/threads/${id}/delete`), {}, st.token);
      expect(del.status).toBe(200);
      expect(del.body.data.thread).toMatchObject({ deleted: true, deletedBy: "student", title: null, postCount: 0 });
      const stored = await QaThread.findById(id).lean();
      expect(stored).toMatchObject({ title: null, deletedBy: "student" });
      expect((await QaPost.find({ threadId: id }).lean()).every((p) => p.body === null && p.deletedAt !== null)).toBe(true);
      for (const [path, token] of [[S(`/threads/${id}`), st.token], [T(`/qa/threads/${id}`), tokenA], [S(`/threads?groupId=${A.group._id}`), st.token], [T(`/groups/${A.group._id}/qa/threads`), tokenA]] as const) {
        const res = await h.get(path, token);
        expect(res.text, path).not.toMatch(/عنوان سيُمحى|3317|6620/);
      }
      const view = await threadOf(st.token, id);
      expect(view.body.data.thread).toMatchObject({ deleted: true, title: null });
      expect(view.body.data.posts).toEqual([]);
      const inbox = await h.get(T(`/groups/${A.group._id}/qa/threads`), tokenA);
      expect(inbox.body.data.threads[0]).toMatchObject({ id, deleted: true, deletedBy: "student", title: null });
      expect((await sReply(st.token, id)).status).toBe(404);
      expect((await tReply(id)).status).toBe(404);
      expect((await h.post(S(`/threads/${id}/delete`), {}, st.token)).status).toBe(200); // idempotent
    });

    it("a student deletes only a thread THEY started; the teacher deletes any thread of their groups", async () => {
      const st = await member();
      const teacherThread = (await tStart(String(st.membership._id))).body.data.thread.id;
      expect((await h.post(S(`/threads/${teacherThread}/delete`), {}, st.token)).status).toBe(404);
      const openingId = String((await QaPost.findOne({ threadId: teacherThread, isOpening: true }).lean())?._id);
      expect((await h.post(S(`/posts/${openingId}/delete`), {}, st.token)).status).toBe(404); // not their post either
      expect((await QaThread.findById(teacherThread).lean())?.deletedAt).toBeNull();
      const studentThread = (await ask(st.token)).body.data.thread.id;
      expect((await h.post(T(`/qa/threads/${studentThread}/delete`), {}, tokenB)).status).toBe(404);
      const del = await h.post(T(`/qa/threads/${studentThread}/delete`), {}, tokenA);
      expect(del.body.data.thread).toMatchObject({ deleted: true, deletedBy: "teacher", title: null });
    });

    it("deleting the OPENING post is deleting the thread", async () => {
      const st = await member();
      const created = (await ask(st.token)).body.data;
      const del = await h.post(S(`/posts/${created.posts[0].id}/delete`), {}, st.token);
      expect(del.body.data.post).toMatchObject({ deleted: true, body: null });
      expect((await QaThread.findById(created.thread.id).lean())?.deletedAt).not.toBeNull();
      expect((await threadOf(st.token, created.thread.id)).body.data.thread).toMatchObject({ deleted: true, title: null });
    });
  });

  // ================================================================== input, limits, injection
  describe("input and abuse limits (S6-22b)", () => {
    it("validates title and body, refuses control characters and every forbidden field", async () => {
      const st = await member();
      for (const bad of [{ title: "" }, { title: "ab" }, { title: "س".repeat(121) }, { title: "عنوان\u0007" }, { body: "" }, { body: "   " }, { body: "س".repeat(3001) }, { body: "نص\u0000خفي" }, { body: "نص‮معكوس" }]) {
        expect((await ask(st.token, bad)).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
      }
      expect((await ask(st.token, { title: "س".repeat(120), body: "س".repeat(3000) })).status).toBe(201);
      for (const key of ["studentId", "teacherId", "authorId", "authorRole", "createdBy", "deletedBy", "attachments", "lessonId", "workspaceId", "public"]) {
        expect((await ask(st.token, { [key]: "x" })).status, key).toBe(400);
      }
      expect(await QaThread.countDocuments()).toBe(1);
    });

    it("HTML and scripts are plain text: stored and returned verbatim as JSON text, never interpreted", async () => {
      const st = await member();
      const payload = '<script>alert("x")</script><img src=x onerror=alert(1)> & <b>غامق</b>';
      const created = await ask(st.token, { title: "عنوان <b>ليس HTML</b>", body: payload });
      expect(created.status).toBe(201);
      expect(created.headers["content-type"]).toMatch(/application\/json/);
      expect(created.body.data.posts[0].body).toBe(payload);
      expect((await QaPost.findOne().lean())?.body).toBe(payload);
      expect(created.headers["cache-control"]).toMatch(/no-store/);
    });

    it("20 new posts per hour per student (questions and replies share the budget); edits, deletes and the teacher are not limited; it resets", async () => {
      const st = await member();
      const id = (await ask(st.token)).body.data.thread.id; // 1
      const other = await member(A.group._id, A.teacher._id, "طالب آخر");
      for (let i = 0; i < 18; i += 1) expect((await sReply(st.token, id, `رد ${i}`)).status, `reply ${i}`).toBe(201); // 2..19
      expect((await ask(st.token, { title: "سؤال آخر" })).status).toBe(201); // 20
      const over = await sReply(st.token, id, "الحادي والعشرون");
      expect(over.status).toBe(429);
      expect(over.body.error.code).toBe("RATE_LIMITED");
      expect((await ask(st.token, { title: "سؤال زائد" })).status).toBe(429);
      expect(await QaPost.countDocuments({ studentId: st.student._id })).toBe(20);
      const opening = (await threadOf(st.token, id)).body.data.posts[0];
      expect((await h.post(S(`/posts/${opening.id}/update`), { revision: 1, body: "تعديل مسموح" }, st.token)).status).toBe(200);
      expect((await h.post(S(`/posts/${opening.id}/delete`), {}, st.token)).status).toBe(200);
      expect((await ask(other.token)).status).toBe(201); // another student has their own budget
      expect((await tReply(id, "رد المعلم")).status).toBe(404); // the thread was deleted above (opening post) — but the teacher's budget is separate
      h.advanceLimiters(HOUR + 1000);
      expect((await ask(st.token, { title: "بعد ساعة" })).status).toBe(201);
    });
  });

  // ================================================================== lists, pagination, infrastructure
  describe("lists, workspace policy and failure handling", () => {
    it("the inbox and the student's list are ordered by the latest activity and paginated; posts are paginated", async () => {
      const st = await member();
      const first = (await ask(st.token, { title: "السؤال الأول" })).body.data.thread.id;
      h.clock.advance(1000);
      const second = (await ask(st.token, { title: "السؤال الثاني" })).body.data.thread.id;
      expect((await h.get(S(`/threads?groupId=${A.group._id}`), st.token)).body.data.threads.map((t: Json) => t.title)).toEqual(["السؤال الثاني", "السؤال الأول"]);
      h.clock.advance(1000);
      await tReply(first, "رد يرفع الأول");
      expect((await h.get(T(`/groups/${A.group._id}/qa/threads`), tokenA)).body.data.threads.map((t: Json) => t.title)).toEqual(["السؤال الأول", "السؤال الثاني"]);
      const page1 = await h.get(S(`/threads?groupId=${A.group._id}&pageSize=1`), st.token);
      expect(page1.body.data.threads).toHaveLength(1);
      expect(page1.body.data.pagination).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
      expect((await h.get(S(`/threads?groupId=${A.group._id}&pageSize=1&page=2`), st.token)).body.data.threads[0].title).toBe("السؤال الثاني");
      expect((await h.get(S(`/threads?groupId=${A.group._id}&pageSize=500`), st.token)).status).toBe(400);
      for (let i = 0; i < 4; i += 1) await tReply(second, `رد ${i}`);
      const posts1 = await threadOf(st.token, second, "s", "?pageSize=2");
      expect(posts1.body.data.posts).toHaveLength(2);
      expect(posts1.body.data.pagination).toMatchObject({ total: 5, totalPages: 3 });
      expect((await threadOf(st.token, second, "s", "?pageSize=2&page=3")).body.data.posts).toHaveLength(1);
    });

    it("rejects selector injection in ids and queries", async () => {
      const st = await member();
      expect((await h.get(S(`/threads/%7B%22$ne%22:null%7D`), st.token)).status).toBe(400);
      expect((await h.get(S(`/threads?groupId[$ne]=x`), st.token)).status).toBe(400);
      expect((await h.get(T(`/groups/${A.group._id}/qa/threads?page[$gt]=0`), tokenA)).status).toBe(400);
      expect((await h.post(T(`/groups/${A.group._id}/qa/threads`), { membershipId: { $ne: null }, title: "عنوان", body: "نص" }, tokenA)).status).toBe(400);
    });

    it("a group that already has a workspace association is refused for both sides; null is not an association", async () => {
      const st = await member();
      await Group.collection.updateOne({ _id: A.group._id }, { $set: { workspaceId: new Types.ObjectId() } });
      const s = await ask(st.token);
      expect(s.status).toBe(409);
      expect(s.body.error.code).toBe("QA_WORKSPACE_UNSUPPORTED");
      const t = await tStart(String(st.membership._id));
      expect(t.status).toBe(409);
      expect(t.body.error.code).toBe("QA_WORKSPACE_UNSUPPORTED");
      await Group.collection.updateOne({ _id: A.group._id }, { $set: { workspaceId: null } });
      expect((await ask(st.token)).status).toBe(201);
      expect(await QaThread.collection.countDocuments({ workspaceId: { $exists: true } })).toBe(0);
      expect(await QaPost.collection.countDocuments({ workspaceId: { $exists: true } })).toBe(0);
    });

    it("answers 503 on writes without the indexes; reads keep working", async () => {
      const closed = studentHarness({ qa: { ensureIndexes: createQaIndexGuard(async () => false) } });
      const st = await member();
      const stToken = (await createSessionFor(closed.sessions, st.student._id)).token;
      const tToken = (await createSessionFor(closed.sessions, A.teacher._id)).token;
      const res = await closed.post(S("/threads"), { groupId: A.group._id.toString(), title: "سؤال", body: "نص" }, stToken);
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect((await closed.post(T(`/groups/${A.group._id}/qa/threads`), { membershipId: String(st.membership._id), title: "متابعة", body: "نص" }, tToken)).status).toBe(503);
      expect(await QaThread.countDocuments()).toBe(0);
      expect((await closed.get(S(`/threads?groupId=${A.group._id}`), stToken)).status).toBe(200);
      expect((await closed.get(T(`/groups/${A.group._id}/qa/threads`), tToken)).status).toBe(200);
    });

    it("a failed opening post leaves no empty thread behind; an unexpected database error is a generic 500", async () => {
      const st = await member();
      vi.spyOn(QaPost, "create").mockRejectedValueOnce(new Error("boom: mongodb://secret-host/internal"));
      const res = await ask(st.token);
      expect(res.status).toBe(500);
      expect(res.text).not.toMatch(/boom|mongodb|secret-host/);
      expect(await QaThread.countDocuments()).toBe(0);
      expect((await ask(st.token)).status).toBe(201);
    });

    it("end to end: the student asks → the teacher replies → the student reads, answers and finally deletes their own question", async () => {
      const st = await member();
      const created = await ask(st.token, { title: "سؤال شامل", body: "كيف أحلّ المسألة 4؟" });
      const id = created.body.data.thread.id;
      expect((await h.get(T(`/groups/${A.group._id}/qa/threads`), tokenA)).body.data.threads[0]).toMatchObject({ title: "سؤال شامل", student: { fullName: "سارة أحمد علي" }, createdBy: "student" });
      expect((await tReply(id, "ابدأ بنقل الحدود")).status).toBe(201);
      const read = await threadOf(st.token, id);
      expect(read.body.data.posts.map((p: Json) => p.body)).toEqual(["كيف أحلّ المسألة 4؟", "ابدأ بنقل الحدود"]);
      expect((await sReply(st.token, id, "فهمت، شكرًا")).status).toBe(201);
      expect((await h.post(S(`/threads/${id}/delete`), {}, st.token)).body.data.thread.deleted).toBe(true);
      expect(JSON.stringify((await threadOf(tokenA, id, "t")).body)).not.toMatch(/ابدأ بنقل|فهمت|كيف أحلّ/);
    });
  });
});

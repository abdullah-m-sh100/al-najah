import mongoose, { Types } from "mongoose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { createContentIndexGuard } from "../src/modules/content/content-access.js";
import { CONTENT_LIMITS } from "../src/modules/content/content.constants.js";
import { LessonAttachment } from "../src/modules/content/models/lesson-attachment.model.js";
import { Lesson } from "../src/modules/content/models/lesson.model.js";
import { embedUrl, parseVideoLink } from "../src/modules/content/video-links.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor, createTeacherProfile, createUser, DAY } from "./helpers/auth-fixtures.js";
import { adultStudent, groupOf, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 4 — lessons, lifecycle, quotas, ordering, video links and authorization (contract §2–§7). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const SECRET = /teacherId|storageKey|sha256|schemaVersion|"_id"|"__v"|history|attachmentSlots|lessonSlots|\.local-storage|[A-Z]:\\\\/;

// ------------------------------------------------------------------ video links (no database)
describe("video link parser (no network, allow-list only)", () => {
  it("accepts the documented YouTube and Vimeo forms and rebuilds safe embed URLs", () => {
    const yt = ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s", "https://m.youtube.com/watch?v=dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ", "https://www.youtube.com/embed/dQw4w9WgXcQ", "https://www.youtube.com/shorts/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", "http://youtu.be/dQw4w9WgXcQ"];
    for (const url of yt) expect(parseVideoLink(url), url).toEqual({ provider: "youtube", videoId: "dQw4w9WgXcQ", hash: null });
    expect(parseVideoLink("https://vimeo.com/76979871")).toEqual({ provider: "vimeo", videoId: "76979871", hash: null });
    expect(parseVideoLink("https://vimeo.com/76979871/abcdef1234")).toEqual({ provider: "vimeo", videoId: "76979871", hash: "abcdef1234" });
    expect(parseVideoLink("https://player.vimeo.com/video/76979871?h=abcdef1234")).toEqual({ provider: "vimeo", videoId: "76979871", hash: "abcdef1234" });
    expect(embedUrl({ provider: "youtube", videoId: "dQw4w9WgXcQ", hash: null })).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0");
    expect(embedUrl({ provider: "vimeo", videoId: "76979871", hash: "abcdef1234" })).toBe("https://player.vimeo.com/video/76979871?h=abcdef1234&dnt=1");
  });

  it("refuses other providers, look-alike hosts, schemes, credentials, ports, HTML and malformed ids", () => {
    const bad = [
      "https://dailymotion.com/video/x7tgad0",
      "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
      "https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
      "https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com:8443/watch?v=dQw4w9WgXcQ",
      '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>',
      "https://www.youtube.com/watch?v=short",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ<x",
      "https://youtu.be/dQw4w9WgXcQ/extra",
      "https://vimeo.com/12",
      "https://vimeo.com/76979871/NOT-HEX",
      "https://vimeo.com/channels/staffpicks/76979871",
      "https://player.vimeo.com/video/76979871?h=zz",
      "http://127.0.0.1/watch?v=dQw4w9WgXcQ",
      "",
      `https://youtu.be/${"a".repeat(600)}`,
    ];
    for (const url of bad) expect(parseVideoLink(url), url).toBeNull();
  });
});

// ------------------------------------------------------------------ the API (alnajah_test)
describe.skipIf(!reachable)("lessons API on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init(), Lesson.init(), LessonAttachment.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes(), Lesson.createIndexes(), LessonAttachment.createIndexes()]);
    h = studentHarness();
    A = await teacherWithGroup("الرياضيات للصف العاشر");
    tokenA = (await createSessionFor(h.sessions, A.teacher._id)).token;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const lessonsOf = (groupId: string) => `/api/v1/teacher/groups/${groupId}/lessons`;
  const L = (id: string, action = "") => `/api/v1/teacher/lessons/${id}${action ? `/${action}` : ""}`;
  const create = (title = "الدرس الأول", token = tokenA, groupId = A.group._id.toString()) => h.post(lessonsOf(groupId), { title }, token);
  const lessonId = async (title?: string) => (await create(title)).body.data.lesson.id as string;

  /** An approved student with an approved membership in `groupId` (and its seat, as the API would leave it). */
  async function approvedStudent(groupId = A.group._id, teacherId = A.teacher._id, email?: string) {
    const s = await adultStudent("سارة أحمد علي", email);
    const m = await Membership.create({ groupId, studentId: s._id, teacherId, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });
    await Group.updateOne({ _id: groupId }, { $push: { seats: { membershipId: m._id, reservedAt: new Date() } } });
    return { student: s, membership: m, token: (await createSessionFor(h.sessions, s._id)).token };
  }

  // ---------------------------------------------------------------- create / validation
  it("creates a draft lesson: 201, position, revision 1, allow-listed fields only", async () => {
    const res = await h.post(lessonsOf(A.group._id.toString()), { title: "  مقدمة   في الجبر ", description: " شرح\r\nمبسّط " }, tokenA);
    expect(res.status).toBe(201);
    const lesson = res.body.data.lesson;
    expect(lesson).toMatchObject({ title: "مقدمة في الجبر", description: "شرح\nمبسّط", status: "draft", revision: 1, position: 1, attachments: [] });
    expect(Object.keys(lesson).sort()).toEqual(["attachments", "createdAt", "description", "id", "position", "publishedAt", "revision", "status", "title", "updatedAt"]);
    expect(JSON.stringify(res.body)).not.toMatch(SECRET);
    const stored = await Lesson.findById(lesson.id).lean();
    expect(String(stored?.teacherId)).toBe(A.teacher._id.toString());
    expect(stored?.history.map((e) => e.action)).toEqual(["created"]);
    expect((await Group.findById(A.group._id).lean())?.content?.lessonSlots).toHaveLength(1);
  });

  it("refuses invalid input and injected fields (nothing written)", async () => {
    for (const body of [{ title: "" }, { title: "ab" }, { title: "س".repeat(121) }, { title: "عنوان\u0007" }, { title: "عنوان‮" }, { title: 5 }, { title: "درس", description: "س".repeat(3001) }]) {
      expect((await h.post(lessonsOf(A.group._id.toString()), body, tokenA)).status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    for (const key of ["groupId", "teacherId", "status", "position", "revision", "attachments"]) {
      const res = await h.post(lessonsOf(A.group._id.toString()), { title: "درس صالح", [key]: "x" }, tokenA);
      expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
    }
    expect(await Lesson.countDocuments()).toBe(0);
  });

  // ---------------------------------------------------------------- access
  it("access: anonymous 401; admin, student and pending teacher refused; another teacher gets 404 for everything", async () => {
    const id = await lessonId();
    const admin = await createUser({ role: "admin" });
    const adminT = (await createSessionFor(h.sessions, admin._id)).token;
    const pendingT = await createUser({ role: "teacher", status: "pending_approval" });
    await createTeacherProfile(pendingT._id);
    const pendingTok = (await createSessionFor(h.sessions, pendingT._id)).token;
    const { token: studentTok } = await approvedStudent();
    const B = await teacherWithGroup("مجموعة المعلم الثاني");
    const tokenB = (await createSessionFor(h.sessions, B.teacher._id)).token;
    const routes: Array<[string, string, unknown?]> = [
      ["get", lessonsOf(A.group._id.toString())],
      ["post", lessonsOf(A.group._id.toString()), { title: "درس جديد" }],
      ["get", L(id)],
      ["post", L(id, "update"), { revision: 1, title: "تعديل" }],
      ["post", L(id, "publish"), { revision: 1 }],
      ["post", L(id, "delete"), { revision: 1 }],
      ["post", L(id, "move"), { direction: "up", orderVersion: 1 }],
      ["post", L(id, "attachments/video"), { title: "فيديو", url: "https://youtu.be/dQw4w9WgXcQ" }],
    ];
    for (const [method, path, body] of routes) {
      const call = (tok: string | null) => (method === "get" ? h.get(path, tok) : h.post(path, body, tok));
      expect((await call(null)).status, path).toBe(401);
      expect((await call(adminT)).status, path).toBe(403);
      expect((await call(studentTok)).status, path).toBe(403);
      expect((await call(pendingTok)).body.error.code, path).toBe("ACCOUNT_NOT_APPROVED");
      const foreign = await call(tokenB);
      expect(foreign.status, path).toBe(404);
      expect(foreign.body.error.code).toBe("NOT_FOUND");
    }
    expect(await Lesson.countDocuments()).toBe(1);
    expect((await Lesson.findById(id).lean())?.status).toBe("draft");
  });

  // ---------------------------------------------------------------- quota
  it("300 lessons per group: concurrent creations at 299 → exactly one succeeds; deleting frees a slot", async () => {
    const now = new Date();
    const ids = Array.from({ length: 299 }, () => new Types.ObjectId());
    await mongoose.connection.collection("lessons").insertMany(ids.map((_id, i) => ({ _id, groupId: A.group._id, teacherId: A.teacher._id, title: `درس رقم ${i}`, description: null, status: "draft", position: i + 1, revision: 1, publishedAt: null, deletedAt: null, attachmentSlots: [], attachmentSeq: 0, history: [], schemaVersion: 1, createdAt: now, updatedAt: now })));
    await Group.collection.updateOne({ _id: A.group._id }, { $set: { content: { lessonSlots: ids.map((id) => ({ id, reservedAt: now })), lessonSeq: 299, orderVersion: 299 } } });
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`درس إضافي ${i}`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409 && r.body.error.code === "LESSON_LIMIT_REACHED")).toHaveLength(9);
    expect(results.find((r) => r.status === 409)?.body.error.details).toEqual({ max: CONTENT_LIMITS.lessonsPerGroup });
    expect(await Lesson.countDocuments({ status: { $ne: "deleted" } })).toBe(300);
    expect((await Group.findById(A.group._id).lean())?.content?.lessonSlots).toHaveLength(300);
    expect((await h.post(L(ids[0]!.toString(), "delete"), { revision: 1 }, tokenA)).status).toBe(200);
    expect((await create("درس بعد الحذف")).status).toBe(201);
  });

  it("a failed lesson insert releases its slot; a stale slot of a missing lesson is reclaimed after the grace period", async () => {
    vi.spyOn(Lesson, "create").mockRejectedValueOnce(new Error("disk full"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await create()).status).toBe(500);
    expect((await Group.findById(A.group._id).lean())?.content?.lessonSlots ?? []).toHaveLength(0);
    // A crash between slot and insert: a slot whose lesson never existed, 299 real lessons → full only during the grace.
    const old = new Date(Date.now() - DAY);
    const ghost = new Types.ObjectId();
    const ids = Array.from({ length: 299 }, () => new Types.ObjectId());
    await mongoose.connection.collection("lessons").insertMany(ids.map((_id, i) => ({ _id, groupId: A.group._id, teacherId: A.teacher._id, title: `درس رقم ${i}`, description: null, status: "draft", position: i + 1, revision: 1, attachmentSlots: [], attachmentSeq: 0, history: [], schemaVersion: 1, createdAt: old, updatedAt: old })));
    await Group.collection.updateOne({ _id: A.group._id }, { $set: { content: { lessonSlots: [...ids, ghost].map((id) => ({ id, reservedAt: h.clock.now() })), lessonSeq: 300, orderVersion: 1 } } });
    expect((await create("داخل المهلة")).body.error.code).toBe("LESSON_LIMIT_REACHED");
    await Group.collection.updateOne({ _id: A.group._id, "content.lessonSlots.id": ghost }, { $set: { "content.lessonSlots.$.reservedAt": old } });
    expect((await create("بعد المهلة")).status).toBe(201);
    expect(await Lesson.countDocuments()).toBe(300);
  });

  // ---------------------------------------------------------------- edit / publish / delete
  it("edit with the right revision; a stale revision is 409 with the current one; concurrent edits: one wins", async () => {
    const id = await lessonId();
    const ok = await h.post(L(id, "update"), { revision: 1, title: "عنوان جديد", description: "وصف" }, tokenA);
    expect(ok.status).toBe(200);
    expect(ok.body.data.lesson).toMatchObject({ title: "عنوان جديد", revision: 2 });
    const stale = await h.post(L(id, "update"), { revision: 1, title: "تعديل قديم" }, tokenA);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatchObject({ code: "LESSON_REVISION_CONFLICT", details: { revision: 2 } });
    const race = await Promise.all([h.post(L(id, "update"), { revision: 2, title: "نسخة أ" }, tokenA), h.post(L(id, "update"), { revision: 2, title: "نسخة ب" }, tokenA)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
    const stored = await Lesson.findById(id).lean();
    expect(stored?.revision).toBe(3);
    expect(["نسخة أ", "نسخة ب"]).toContain(stored?.title);
  });

  it("publish / unpublish transitions; repeated or stale → 409; publish vs delete → exactly one", async () => {
    const id = await lessonId();
    const pub = await h.post(L(id, "publish"), { revision: 1 }, tokenA);
    expect(pub.body.data.lesson).toMatchObject({ status: "published", revision: 2 });
    expect(pub.body.data.lesson.publishedAt).not.toBeNull();
    expect((await h.post(L(id, "publish"), { revision: 2 }, tokenA)).body.error).toMatchObject({ code: "LESSON_STATUS_CONFLICT", details: { status: "published" } });
    expect((await h.post(L(id, "unpublish"), { revision: 1 }, tokenA)).body.error.code).toBe("LESSON_REVISION_CONFLICT");
    expect((await h.post(L(id, "unpublish"), { revision: 2 }, tokenA)).body.data.lesson.status).toBe("draft");
    const id2 = await lessonId("درس للسباق");
    const [p, d] = await Promise.all([h.post(L(id2, "publish"), { revision: 1 }, tokenA), h.post(L(id2, "delete"), { revision: 1 }, tokenA)]);
    expect([p.status, d.status].sort()).toEqual([200, 409]);
    expect((await Lesson.findById(id2).lean())?.history).toHaveLength(2);
  });

  it("soft delete: gone from lists and details, the record kept with deletedAt, its attachments deleted", async () => {
    const id = await lessonId();
    await h.post(L(id, "attachments/video"), { title: "شرح بالفيديو", url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA);
    expect((await h.post(L(id, "delete"), { revision: 1 }, tokenA)).status).toBe(200);
    expect((await h.get(L(id), tokenA)).status).toBe(404);
    expect((await h.get(lessonsOf(A.group._id.toString()), tokenA)).body.data.lessons).toEqual([]);
    expect((await h.post(L(id, "delete"), { revision: 2 }, tokenA)).status).toBe(404);
    const stored = await Lesson.findById(id).lean();
    expect(stored).toMatchObject({ status: "deleted" });
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(await LessonAttachment.countDocuments({ lessonId: id, status: "deleted" })).toBe(1);
  });

  // ---------------------------------------------------------------- ordering
  it("ordering: deterministic list order, move up/down, first/last are no-ops, a stale order version is 409", async () => {
    const [a, b, c] = [await lessonId("الدرس أ"), await lessonId("الدرس ب"), await lessonId("الدرس ج")];
    const list = async () => (await h.get(lessonsOf(A.group._id.toString()), tokenA)).body.data;
    let state = await list();
    expect(state.lessons.map((l: { id: string }) => l.id)).toEqual([a, b, c]);
    const moved = await h.post(L(c, "move"), { direction: "up", orderVersion: state.orderVersion }, tokenA);
    expect(moved.status).toBe(200);
    state = await list();
    expect(state.lessons.map((l: { id: string }) => l.id)).toEqual([a, c, b]);
    expect(state.orderVersion).toBe(moved.body.data.orderVersion);
    expect((await h.post(L(b, "move"), { direction: "up", orderVersion: state.orderVersion - 1 }, tokenA)).body.error.code).toBe("LESSON_ORDER_CONFLICT");
    expect((await h.post(L(a, "move"), { direction: "up", orderVersion: state.orderVersion }, tokenA)).status).toBe(200); // first: no-op
    state = await list();
    expect(state.lessons.map((l: { id: string }) => l.id)).toEqual([a, c, b]);
    // A creation changes the order version too: a reorder based on the old list is refused.
    const before = state.orderVersion;
    await lessonId("الدرس د");
    expect((await h.post(L(b, "move"), { direction: "down", orderVersion: before }, tokenA)).body.error.code).toBe("LESSON_ORDER_CONFLICT");
    expect(state.quota).toEqual({ lessons: 3, max: 300 });
  });

  it("concurrent moves with the same order version: exactly one applies; positions stay a total order", async () => {
    const ids = [await lessonId("الدرس 1"), await lessonId("الدرس 2"), await lessonId("الدرس 3"), await lessonId("الدرس 4")];
    const { orderVersion } = (await h.get(lessonsOf(A.group._id.toString()), tokenA)).body.data;
    const results = await Promise.all([h.post(L(ids[1]!, "move"), { direction: "up", orderVersion }, tokenA), h.post(L(ids[3]!, "move"), { direction: "up", orderVersion }, tokenA), h.post(L(ids[2]!, "move"), { direction: "down", orderVersion }, tokenA)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    const positions = (await Lesson.find({ groupId: A.group._id }).lean()).map((l) => l.position);
    expect(new Set(positions).size).toBe(4);
  });

  // ---------------------------------------------------------------- videos
  it("video attachments: YouTube and Vimeo accepted with server-built embeds; bad links 422; HTML fields refused", async () => {
    const id = await lessonId();
    const yt = await h.post(L(id, "attachments/video"), { title: "شرح الدرس", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, tokenA);
    expect(yt.status).toBe(201);
    expect(yt.body.data.attachment).toMatchObject({ kind: "video_link", title: "شرح الدرس", video: { provider: "youtube", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0" } });
    const vm = await h.post(L(id, "attachments/video"), { title: "تمرين", url: "https://vimeo.com/76979871" }, tokenA);
    expect(vm.body.data.attachment.video.embedUrl).toBe("https://player.vimeo.com/video/76979871?dnt=1");
    for (const url of ["https://dailymotion.com/video/x7tgad0", "javascript:alert(1)", "https://youtu.be/bad"]) {
      const res = await h.post(L(id, "attachments/video"), { title: "فيديو", url }, tokenA);
      expect(res.status, url).toBe(422);
      expect(res.body.error.code).toBe("VIDEO_LINK_INVALID");
    }
    for (const key of ["embedHtml", "iframe", "embedUrl", "provider"]) {
      expect((await h.post(L(id, "attachments/video"), { title: "فيديو", url: "https://youtu.be/dQw4w9WgXcQ", [key]: "<iframe>" }, tokenA)).status, key).toBe(400);
    }
    const details = (await h.get(L(id), tokenA)).body.data.lesson;
    expect(details.attachments.map((a: { title: string }) => a.title)).toEqual(["شرح الدرس", "تمرين"]);
    expect(JSON.stringify(details)).not.toContain("watch?v=");
    expect(await LessonAttachment.countDocuments()).toBe(2);
  });

  it("10 attachments per lesson: concurrent additions at 9 → exactly one; removal frees a slot and hides it", async () => {
    const id = await lessonId();
    for (let i = 0; i < 9; i++) expect((await h.post(L(id, "attachments/video"), { title: `فيديو ${i}`, url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA)).status).toBe(201);
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => h.post(L(id, "attachments/video"), { title: `زائد ${i}`, url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.body.error?.code === "ATTACHMENT_LIMIT_REACHED")).toHaveLength(4);
    const att = (await h.get(L(id), tokenA)).body.data.lesson.attachments[0].id as string;
    expect((await h.post(`/api/v1/teacher/attachments/${att}/delete`, {}, tokenA)).status).toBe(200);
    expect((await h.post(`/api/v1/teacher/attachments/${att}/delete`, {}, tokenA)).status).toBe(404);
    expect((await h.get(L(id), tokenA)).body.data.lesson.attachments).toHaveLength(9);
    expect((await h.post(L(id, "attachments/video"), { title: "بعد الحذف", url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA)).status).toBe(201);
  });

  // ---------------------------------------------------------------- students
  it("approved student: published lessons only, ordered, with attachments and navigation; no private field", async () => {
    const [a, draft, c] = [await lessonId("الدرس الأول"), await lessonId("مسودة"), await lessonId("الدرس الثالث")];
    await h.post(L(a, "attachments/video"), { title: "فيديو", url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA);
    await h.post(L(a, "publish"), { revision: 1 }, tokenA);
    await h.post(L(c, "publish"), { revision: 1 }, tokenA);
    const { token } = await approvedStudent();
    const list = await h.get(`/api/v1/student/groups/${A.group._id.toString()}/lessons`, token);
    expect(list.status).toBe(200);
    expect(list.body.data.group).toEqual({ id: A.group._id.toString(), name: A.group.name });
    expect(list.body.data.lessons.map((l: { id: string }) => l.id)).toEqual([a, c]);
    expect(list.body.data.lessons[0].attachments).toEqual({ pdf: 0, video: 1 });
    const one = await h.get(`/api/v1/student/lessons/${a}`, token);
    expect(one.body.data.lesson).toMatchObject({ id: a, navigation: { previousId: null, nextId: c }, group: { name: A.group.name } });
    expect(one.body.data.lesson.attachments[0].video.embedUrl).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect((await h.get(`/api/v1/student/lessons/${c}`, token)).body.data.lesson.navigation).toEqual({ previousId: a, nextId: null });
    expect(JSON.stringify([list.body, one.body])).not.toMatch(SECRET);
    expect(JSON.stringify(one.body)).not.toMatch(/revision|status/);
    expect((await h.get(`/api/v1/student/lessons/${draft}`, token)).status).toBe(404);
  });

  it("students without an approved membership in THAT group get 404: pending, rejected, removed, left, other group; admin 403; anonymous 401", async () => {
    const a = await lessonId();
    await h.post(L(a, "publish"), { revision: 1 }, tokenA);
    const paths = [`/api/v1/student/groups/${A.group._id.toString()}/lessons`, `/api/v1/student/lessons/${a}`];
    for (const [status, removedBy] of [["pending", null], ["rejected", null], ["removed", "teacher"], ["removed", "student"]] as const) {
      const s = await adultStudent(`طالب ${status} هنا`, `${status}-${removedBy ?? "x"}@example.com`);
      await Membership.create({ groupId: A.group._id, studentId: s._id, teacherId: A.teacher._id, status, removedBy, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
      const tok = (await createSessionFor(h.sessions, s._id)).token;
      for (const p of paths) expect((await h.get(p, tok)).status, `${status}/${removedBy} ${p}`).toBe(404);
    }
    const B = await teacherWithGroup("مجموعة أخرى");
    const { token: other } = await approvedStudent(B.group._id, B.teacher._id, "other@example.com");
    for (const p of paths) expect((await h.get(p, other)).status).toBe(404);
    const admin = await createUser({ role: "admin" });
    const adminT = (await createSessionFor(h.sessions, admin._id)).token;
    for (const p of paths) {
      expect((await h.get(p, adminT)).status).toBe(403);
      expect((await h.get(p)).status).toBe(401);
      expect((await h.get(p, tokenA)).status).toBe(403); // a teacher is not a student
    }
  });

  it("access is re-checked on every request: unpublish, deletion, membership removal and a suspended owner revoke it at once", async () => {
    const a = await lessonId();
    await h.post(L(a, "publish"), { revision: 1 }, tokenA);
    const { token, membership } = await approvedStudent();
    const path = `/api/v1/student/lessons/${a}`;
    expect((await h.get(path, token)).status).toBe(200);
    await h.post(L(a, "unpublish"), { revision: 2 }, tokenA);
    expect((await h.get(path, token)).status).toBe(404);
    await h.post(L(a, "publish"), { revision: 3 }, tokenA);
    expect((await h.get(path, token)).status).toBe(200);
    await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
    expect((await h.get(path, token)).status).toBe(404); // SAFE DEFAULT: a non-approved owner's group is closed
    await User.updateOne({ _id: A.teacher._id }, { $set: { status: "approved" } });
    await Membership.updateOne({ _id: membership._id }, { $set: { status: "removed", removedBy: "teacher" } });
    expect((await h.get(path, token)).status).toBe(404);
    await Membership.updateOne({ _id: membership._id }, { $set: { status: "approved", removedBy: null } });
    const tokA2 = (await createSessionFor(h.sessions, A.teacher._id)).token;
    await h.post(L(a, "delete"), { revision: 4 }, tokA2);
    expect((await h.get(path, token)).status).toBe(404);
  });

  it("a group of the same teacher without the membership stays closed (approval is per group)", async () => {
    const G2 = await groupOf(A.teacher._id, "مجموعة ثانية");
    const second = (await create("درس المجموعة الثانية", tokenA, G2._id.toString())).body.data.lesson.id as string;
    await h.post(L(second, "publish"), { revision: 1 }, tokenA);
    const { token } = await approvedStudent();
    expect((await h.get(`/api/v1/student/lessons/${second}`, token)).status).toBe(404);
    expect((await h.get(`/api/v1/student/groups/${G2._id.toString()}/lessons`, token)).status).toBe(404);
  });

  it("index guard: content writes answer 503 until the content indexes exist; reads still work", async () => {
    const closed = studentHarness({ content: { ensureIndexes: createContentIndexGuard(async () => false) } });
    const t = (await createSessionFor(closed.sessions, A.teacher._id)).token;
    const res = await closed.post(lessonsOf(A.group._id.toString()), { title: "درس" }, t);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(await Lesson.countDocuments()).toBe(0);
    expect((await closed.get(lessonsOf(A.group._id.toString()), t)).status).toBe(200);
  });

  it("pagination is bounded and stable", async () => {
    for (let i = 0; i < 23; i++) await lessonId(`الدرس رقم ${i + 1}`);
    const p1 = (await h.get(`${lessonsOf(A.group._id.toString())}?pageSize=20`, tokenA)).body.data;
    const p2 = (await h.get(`${lessonsOf(A.group._id.toString())}?page=2&pageSize=20`, tokenA)).body.data;
    expect(p1.pagination).toEqual({ page: 1, pageSize: 20, total: 23, totalPages: 2 });
    expect(p2.lessons).toHaveLength(3);
    expect(new Set([...p1.lessons, ...p2.lessons].map((l: { id: string }) => l.id)).size).toBe(23);
    for (const q of ["?pageSize=51", "?page=0", "?x=1"]) expect((await h.get(`${lessonsOf(A.group._id.toString())}${q}`, tokenA)).status).toBe(400);
  });
});

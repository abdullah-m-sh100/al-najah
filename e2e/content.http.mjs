// Sprint 4 — educational content over HTTP on the COMPILED API (isolated copy of back/dist on :4100, its own temporary
// outbox AND temporary private storage, a "*_test" database). Usage (repository root, after `npm run build` in back/):
//   node e2e/content.http.mjs
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  API, APP as ORIGIN, BACK, PASSWORD, assertPortsFree, checker, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, samplePdf, seedUser, sleep, startApi, tempStorageDir, waitForStack,
} from "./lib/harness.mjs";

await assertPortsFree([4100]);
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "lessons", "lessonAttachments"];
for (const c of COLLECTIONS) await col(c).deleteMany({});
ensureTestIndexes();
const localStorageBefore = existsSync(join(BACK, ".local-storage")) ? readdirSync(join(BACK, ".local-storage"), { recursive: true }).length : null;
const teacherA = await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
const teacherB = await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "adm@example.com", role: "admin", fullName: "مدير الاختبار" });
const s1 = await seedUser(col, { email: "s1@example.com", role: "student", fullName: "سارة أحمد علي" });
const s2 = await seedUser(col, { email: "s2@example.com", role: "student", fullName: "عمر خالد يوسف" });
const s3 = await seedUser(col, { email: "s3@example.com", role: "student", fullName: "لينا سمير فؤاد" });
const storageDir = tempStorageDir();
const copy = prepareApiCopy();
const api = startApi(copy.dir, { CONTENT_STORAGE_DIR: storageDir });
const { check, summary } = checker();

function client() {
  let cookie = null;
  const call = async (method, path, body, headers = {}) => {
    const h = { Origin: ORIGIN, Accept: "application/json", ...headers };
    if (method !== "GET" && !h["Content-Type"]) h["Content-Type"] = "application/json";
    if (cookie) h.Cookie = cookie;
    const res = await fetch(API + path, { method, headers: h, body: method === "GET" ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const buf = Buffer.from(await res.arrayBuffer());
    let json = null;
    if ((res.headers.get("content-type") ?? "").includes("json")) {
      try { json = JSON.parse(buf.toString("utf8")); } catch {}
    }
    return { status: res.status, body: json, raw: buf, headers: res.headers };
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), upload: (p, b, type = "application/pdf") => call("POST", p, b, { "Content-Type": type }), login: (email) => call("POST", "/auth/login", { email, password: PASSWORD }), cookie: () => cookie };
}
const member = async (studentId, groupId, teacherId, status) => {
  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  await col("memberships").insertOne({ _id, groupId, studentId, teacherId, status, removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now });
  if (status === "approved") await col("groups").updateOne({ _id: groupId }, { $push: { seats: { membershipId: _id, reservedAt: now } } });
  return _id;
};
const SECRET = /storageKey|sha256|teacherId|schemaVersion|"_id"|history|attachmentSlots|lessonSlots|local-storage|alnajah-e2e-storage|[A-Z]:\\\\/;

try {
  await waitForStack();
  const ta = client(), tb = client(), adm = client(), c1 = client(), c2 = client(), c3 = client(), anon = client();
  for (const [c, e] of [[ta, "ta@example.com"], [tb, "tb@example.com"], [adm, "adm@example.com"], [c1, "s1@example.com"], [c2, "s2@example.com"], [c3, "s3@example.com"]]) await c.login(e);
  check("1. approved teacher and the other users log in", [ta, tb, adm, c1, c2, c3].every((c) => c.cookie()));
  const gA = (await ta.post("/teacher/groups", { name: "الرياضيات للصف العاشر" })).body.data.group;
  const gB = (await tb.post("/teacher/groups", { name: "الفيزياء للصف العاشر" })).body.data.group;
  check("2. teacher creates a group", gA?.id && gB?.id);
  const oid = (id) => new mongoose.Types.ObjectId(id);
  const m1 = await member(s1, oid(gA.id), teacherA, "approved");
  await member(s2, oid(gA.id), teacherA, "pending");
  await member(s3, oid(gB.id), teacherB, "approved");

  const created = await ta.post(`/teacher/groups/${gA.id}/lessons`, { title: "مقدمة في المعادلات الخطية", description: "نتعرّف على المعادلة الخطية وحلّها." });
  const lesson = created.body?.data?.lesson;
  check("3. teacher creates a lesson (201)", created.status === 201 && lesson?.id, created.body);
  check("4. the lesson starts as a draft", lesson?.status === "draft" && lesson?.revision === 1);
  const draftList = await c1.get(`/student/groups/${gA.id}/lessons`);
  check("5. an approved student cannot see the draft (list empty, details 404)", draftList.status === 200 && draftList.body.data.lessons.length === 0 && (await c1.get(`/student/lessons/${lesson.id}`)).status === 404);

  const video = await ta.post(`/teacher/lessons/${lesson.id}/attachments/video`, { title: "شرح الدرس", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
  check("6. teacher adds a YouTube video; the server builds a nocookie embed", video.status === 201 && video.body.data.attachment.video.embedUrl === "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0");
  const pdfBytes = samplePdf("e2e-http");
  const up = await ta.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=${encodeURIComponent("ملخص الدرس")}&filename=${encodeURIComponent("ملخص.pdf")}`, pdfBytes);
  const pdfId = up.body?.data?.attachment?.id;
  check("7. teacher uploads a valid PDF (201), no private field in the answer", up.status === 201 && pdfId && !SECRET.test(JSON.stringify(up.body)), up.body);
  const onDisk = readdirSync(join(storageDir, "pdf"));
  check("7b. the file is in the TEMPORARY private storage under an opaque key, nothing in tmp/", onDisk.length === 1 && /^[0-9a-f]{32}$/.test(onDisk[0]) && readdirSync(join(storageDir, "tmp")).length === 0);
  const pub = await ta.post(`/teacher/lessons/${lesson.id}/publish`, { revision: 1 });
  check("8. teacher publishes the lesson", pub.status === 200 && pub.body.data.lesson.status === "published");
  const list = await c1.get(`/student/groups/${gA.id}/lessons`);
  check("9. the approved student sees the published lesson", list.body?.data?.lessons?.[0]?.id === lesson.id && list.body.data.lessons[0].attachments.pdf === 1 && list.body.data.lessons[0].attachments.video === 1);
  const details = await c1.get(`/student/lessons/${lesson.id}`);
  const studentVideo = details.body?.data?.lesson?.attachments?.find((a) => a.kind === "video_link");
  check("10. the student gets the safe video embed metadata", studentVideo?.video?.embedUrl?.startsWith("https://www.youtube-nocookie.com/embed/") && !SECRET.test(JSON.stringify(details.body)));
  const view = await c1.get(`/student/attachments/${pdfId}/file`);
  check("11. the student opens the PDF inline: exact bytes and protective headers", view.status === 200 && Buffer.compare(view.raw, pdfBytes) === 0 && view.headers.get("cache-control") === "private, no-store" && view.headers.get("x-content-type-options") === "nosniff" && view.headers.get("content-type") === "application/pdf" && /^inline; /.test(view.headers.get("content-disposition") ?? ""));
  const dl = await c1.get(`/student/attachments/${pdfId}/file?download=1`);
  check("12. the student downloads the PDF (attachment disposition, UTF-8 name)", dl.status === 200 && /^attachment; filename="document\.pdf"; filename\*=UTF-8''/.test(dl.headers.get("content-disposition") ?? "") && Buffer.compare(dl.raw, pdfBytes) === 0);
  check("13. a pending student cannot access the lesson or the PDF", (await c2.get(`/student/lessons/${lesson.id}`)).status === 404 && (await c2.get(`/student/attachments/${pdfId}/file`)).status === 404 && (await c2.get(`/student/groups/${gA.id}/lessons`)).status === 404);
  check("14. a student of another group is denied", (await c3.get(`/student/lessons/${lesson.id}`)).status === 404 && (await c3.get(`/student/attachments/${pdfId}/file`)).status === 404);
  await ta.post(`/teacher/lessons/${lesson.id}/unpublish`, { revision: 2 });
  check("15–16. unpublished → the student loses access immediately (lesson, list, file)", (await c1.get(`/student/lessons/${lesson.id}`)).status === 404 && (await c1.get(`/student/attachments/${pdfId}/file`)).status === 404 && (await c1.get(`/student/groups/${gA.id}/lessons`)).body.data.lessons.length === 0);
  await ta.post(`/teacher/lessons/${lesson.id}/publish`, { revision: 3 });
  check("17. republished → access is back", (await c1.get(`/student/attachments/${pdfId}/file`)).status === 200);
  check("18. teacher removes the PDF attachment", (await ta.post(`/teacher/attachments/${pdfId}/delete`, {})).status === 200);
  check("19. the removed attachment is unavailable to the student and the teacher; the lesson stays", (await c1.get(`/student/attachments/${pdfId}/file`)).status === 404 && (await ta.get(`/teacher/attachments/${pdfId}/file`)).status === 404 && (await c1.get(`/student/lessons/${lesson.id}`)).body.data.lesson.attachments.length === 1);
  check("19b. the physical file is retained (30-day retention, cleanup command)", readdirSync(join(storageDir, "pdf")).length === 1);

  check("22. a teacher of another group is denied (404) on list, details, writes and files", (await tb.get(`/teacher/groups/${gA.id}/lessons`)).status === 404 && (await tb.get(`/teacher/lessons/${lesson.id}`)).status === 404 && (await tb.post(`/teacher/lessons/${lesson.id}/publish`, { revision: 4 })).status === 404 && (await tb.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=x`, samplePdf("b"))).status === 404);
  check("23. admin has no content access (403 on teacher and student content)", (await adm.get(`/teacher/groups/${gA.id}/lessons`)).status === 403 && (await adm.get(`/student/lessons/${lesson.id}`)).status === 403 && (await adm.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=x`, samplePdf("c"))).status === 403);
  check("23b. anonymous: 401 everywhere", (await anon.get(`/student/lessons/${lesson.id}`)).status === 401 && (await anon.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=x`, samplePdf("d"))).status === 401);

  // Upload refusals.
  check("upload: wrong type → 415", (await ta.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=x`, Buffer.from("{}"), "application/json")).status === 415);
  check("upload: not a PDF → 422 ATTACHMENT_INVALID_FILE", (await ta.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=x`, Buffer.from("GIF89a....."))).body?.error?.code === "ATTACHMENT_INVALID_FILE");
  check("upload: the same PDF twice → 409 ATTACHMENT_DUPLICATE", (await ta.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=a`, samplePdf("dup"))).status === 201 && (await ta.upload(`/content-uploads/lessons/${lesson.id}/pdf?title=b`, samplePdf("dup"))).body?.error?.code === "ATTACHMENT_DUPLICATE");
  check("video: unsupported provider → 422 VIDEO_LINK_INVALID", (await ta.post(`/teacher/lessons/${lesson.id}/attachments/video`, { title: "x", url: "https://dailymotion.com/video/x7tgad0" })).body?.error?.code === "VIDEO_LINK_INVALID");
  check("edit with a stale revision → 409 LESSON_REVISION_CONFLICT", (await ta.post(`/teacher/lessons/${lesson.id}/update`, { revision: 1, title: "تعديل قديم" })).body?.error?.code === "LESSON_REVISION_CONFLICT");

  const del = await ta.post(`/teacher/lessons/${lesson.id}/delete`, { revision: 4 });
  check("20. teacher soft-deletes the lesson", del.status === 200);
  check("21. the deleted lesson is inaccessible to everyone; its record is kept", (await c1.get(`/student/lessons/${lesson.id}`)).status === 404 && (await ta.get(`/teacher/lessons/${lesson.id}`)).status === 404 && (await col("lessons").findOne({ _id: oid(lesson.id) }))?.status === "deleted");

  // 24. logout and session expiry
  await c1.post("/auth/logout", {});
  check("24a. after logout the student's content requests are 401", (await c1.get(`/student/groups/${gA.id}/lessons`)).status === 401);
  await col("sessions").updateMany({ userId: s3 }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await c3.get(`/student/groups/${gB.id}/lessons`);
  check("24b. an expired session is refused (401 SESSION_EXPIRED)", expired.status === 401 && expired.body?.error?.code === "SESSION_EXPIRED");
  void m1;

  check("storage isolation: back/.local-storage was not created or changed by this run", (existsSync(join(BACK, ".local-storage")) ? readdirSync(join(BACK, ".local-storage"), { recursive: true }).length : null) === localStorageBefore);
} finally {
  api.kill();
  await sleep(300);
  for (const c of COLLECTIONS) await col(c).deleteMany({});
  await mongoose.disconnect();
  copy.cleanup();
  rmSync(storageDir, { recursive: true, force: true });
}
process.exit(summary() === 0 ? 0 : 1);

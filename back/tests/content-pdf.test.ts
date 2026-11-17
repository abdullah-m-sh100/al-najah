import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { runContentCleanup } from "../src/modules/content/content-cleanup.js";
import { createLocalContentStorage, UploadRejectedError, type ContentStorage } from "../src/modules/content/content-storage.js";
import { sanitizeOriginalName } from "../src/modules/content/content.schemas.js";
import { LessonAttachment } from "../src/modules/content/models/lesson-attachment.model.js";
import { Lesson } from "../src/modules/content/models/lesson.model.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { createSessionFor, createUser, DAY } from "./helpers/auth-fixtures.js";
import { captureLogs, cookieHeader, ORIGIN } from "./helpers/auth-api.js";
import { adultStudent, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 4 — private PDF storage, upload protocol, authorised delivery, recovery and retention (contract §8, §10). */

const reachable = await isTestDatabaseReachable();
const pdf = (body = "1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>") => Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`, "latin1");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/**
 * A request body whose client disconnects mid-upload: it delivers `firstChunk`, then fails with "aborted" the next time the
 * consumer asks for data. The failure is tied to the consumer reading (which is when its error handling is attached), never
 * to a timer: a timer can fire while the upload is still doing its database work, destroying a stream nobody listens to
 * yet, which Node reports as an uncaught `Error: aborted` (vitest then exits 1 although every test passed).
 */
function disconnectingBody(firstChunk: Buffer): Readable {
  let delivered = false;
  return new Readable({
    read() {
      if (!delivered) {
        delivered = true;
        this.push(firstChunk);
      } else {
        this.destroy(new Error("aborted"));
      }
    },
  });
}

// ------------------------------------------------------------------ storage (no database)
describe("local content storage", () => {
  const fresh = () => createLocalContentStorage(mkdtempSync(join(tmpdir(), "alnajah-storage-unit-")));

  it("writes bounded, hashed, checked temp files; finalises by rename; refuses keys that are not 32 hex", async () => {
    const s = fresh();
    const key = s.newKey();
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const data = pdf();
    expect(await s.writeTemp(key, Readable.from([data]), 1024)).toEqual({ sizeBytes: data.length, sha256: sha(data) });
    expect(existsSync(join(s.root, "tmp", `${key}.part`))).toBe(true);
    await s.finalize(key);
    expect(existsSync(join(s.root, "pdf", key))).toBe(true);
    expect(existsSync(join(s.root, "tmp", `${key}.part`))).toBe(false);
    for (const bad of ["../../etc/passwd", "..", "A".repeat(32), `${key}/x`, ""]) {
      await expect(s.writeTemp(bad, Readable.from([data]), 1024)).rejects.toThrow(/invalid storage key/);
      await expect(s.openFinal(bad)).rejects.toThrow(/invalid storage key/);
    }
  });

  it("rejects oversized (mid-stream), non-PDF, truncated and empty bodies; an interrupted stream leaves no temp file", async () => {
    const s = fresh();
    const cases: Array<[Buffer[], string]> = [
      [[pdf(), Buffer.alloc(2000)], "too_large"],
      [[Buffer.from("GIF89a....")], "invalid_pdf"],
      [[Buffer.from("%PDF-1.4\nno end marker")], "invalid_pdf"],
      [[Buffer.from("%PD"), Buffer.from("X-1.4 ... %%EOF")], "invalid_pdf"],
      [[], "incomplete"],
    ];
    for (const [chunks, reason] of cases) {
      const key = s.newKey();
      await expect(s.writeTemp(key, Readable.from(chunks), 1024)).rejects.toMatchObject({ reason });
      expect(existsSync(join(s.root, "tmp", `${key}.part`))).toBe(false);
    }
    const key = s.newKey();
    const broken = disconnectingBody(Buffer.from("%PDF-1.4\n"));
    await expect(s.writeTemp(key, broken, 1024)).rejects.toThrow("aborted");
    expect(readdirSync(join(s.root, "tmp"))).toEqual([]);
    expect(new UploadRejectedError("too_large").reason).toBe("too_large");
  });

  it("refuses a storage folder that is a symbolic link / junction", async () => {
    const root = mkdtempSync(join(tmpdir(), "alnajah-storage-link-"));
    const target = mkdtempSync(join(tmpdir(), "alnajah-storage-target-"));
    symlinkSync(target, join(root, "pdf"), process.platform === "win32" ? "junction" : "dir");
    const s = createLocalContentStorage(root);
    await expect(s.writeTemp(s.newKey(), Readable.from([pdf()]), 1024)).rejects.toThrow(/not a real directory/);
  });

  it("sanitises client file names for display only", () => {
    expect(sanitizeOriginalName("../../etc/pass<wd>.pdf", "درس")).toBe("passwd.pdf");
    expect(sanitizeOriginalName("C:\\Users\\x\\ملخص الدرس.PDF", "درس")).toBe("ملخص الدرس.PDF");
    expect(sanitizeOriginalName("evil\u202Efdp.exe", "درس")).toBe("evilfdp.exe.pdf");
    expect(sanitizeOriginalName(undefined, "مذكرة الوحدة")).toBe("مذكرة الوحدة.pdf");
    expect(sanitizeOriginalName("...", "x")).toBe("x.pdf");
    expect(Array.from(sanitizeOriginalName("س".repeat(300), "x")).length).toBeLessThanOrEqual(120);
  });
});

// ------------------------------------------------------------------ the API (alnajah_test)
describe.skipIf(!reachable)("PDF attachments on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let lessonId: string;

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
    lessonId = (await h.post(`/api/v1/teacher/groups/${A.group._id.toString()}/lessons`, { title: "الدرس الأول" }, tokenA)).body.data.lesson.id;
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  const upload = (body: Buffer | string, token: string | null = tokenA, query = "?title=%D9%85%D9%84%D8%AE%D8%B5&filename=summary.pdf", type = "application/pdf", target = lessonId, harness = h) => {
    const req = request(harness.app).post(`/api/v1/content-uploads/lessons/${target}/pdf${query}`).set("Origin", ORIGIN).set("Content-Type", type);
    if (token) req.set("Cookie", cookieHeader(token));
    return req.send(body);
  };
  const files = (dir = h.storageDir) => (existsSync(join(dir, "pdf")) ? readdirSync(join(dir, "pdf")) : []);
  const temps = (dir = h.storageDir) => (existsSync(join(dir, "tmp")) ? readdirSync(join(dir, "tmp")) : []);
  const slots = async () => (await Lesson.findById(lessonId).lean())?.attachmentSlots.length ?? 0;
  const publish = async () => {
    const rev = (await Lesson.findById(lessonId).lean())?.revision;
    await h.post(`/api/v1/teacher/lessons/${lessonId}/publish`, { revision: rev }, tokenA);
  };
  async function approvedStudent(email?: string, groupId = A.group._id, teacherId = A.teacher._id) {
    const s = await adultStudent("سارة أحمد علي", email);
    const m = await Membership.create({ groupId, studentId: s._id, teacherId, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });
    return { membership: m, token: (await createSessionFor(h.sessions, s._id)).token };
  }
  const fileGet = (path: string, token: string | null) => {
    const req = request(h.app).get(path).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    return token ? req.set("Cookie", cookieHeader(token)) : req;
  };

  it("uploads a valid PDF: 201, stored under an opaque key in the private folder, ready with size and SHA-256", async () => {
    const data = pdf();
    const res = await upload(data);
    expect(res.status).toBe(201);
    const att = res.body.data.attachment;
    expect(att).toMatchObject({ kind: "pdf", title: "ملخص", pdf: { fileName: "summary.pdf", sizeBytes: data.length } });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|sha256|local-storage|tmp|[A-Z]:\\\\|\/pdf\//);
    const stored = await LessonAttachment.findById(att.id).lean();
    expect(stored).toMatchObject({ status: "ready", pdf: { sizeBytes: data.length, sha256: sha(data), mimeType: "application/pdf" } });
    expect(files()).toEqual([stored?.pdf?.storageKey]);
    expect(temps()).toEqual([]);
    expect(await slots()).toBe(1);
  });

  it("teacher view and download: exact bytes, private / no-store, nosniff, restrictive CSP, inline vs attachment", async () => {
    const data = pdf();
    const id = (await upload(data)).body.data.attachment.id as string;
    const view = await fileGet(`/api/v1/teacher/attachments/${id}/file`, tokenA);
    expect(view.status).toBe(200);
    expect(Buffer.compare(view.body as Buffer, data)).toBe(0);
    expect(view.headers).toMatchObject({
      "content-type": "application/pdf",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "referrer-policy": "no-referrer",
    });
    expect(view.headers["content-disposition"]).toBe(`inline; filename="document.pdf"; filename*=UTF-8''summary.pdf`);
    const dl = await fileGet(`/api/v1/teacher/attachments/${id}/file?download=1`, tokenA);
    expect(dl.headers["content-disposition"]).toMatch(/^attachment; /);
    expect((await fileGet(`/api/v1/teacher/attachments/${id}/file?download=yes`, tokenA)).status).toBe(400);
  });

  it("student view/download only for a PUBLISHED lesson of an APPROVED membership; every other case is refused", async () => {
    const data = pdf();
    const id = (await upload(data)).body.data.attachment.id as string;
    const { token, membership } = await approvedStudent();
    const view = `/api/v1/student/attachments/${id}/file`;
    expect((await fileGet(view, token)).status).toBe(404); // draft
    await publish();
    const ok = await fileGet(view, token);
    expect(ok.status).toBe(200);
    expect(Buffer.compare(ok.body as Buffer, data)).toBe(0);
    expect((await fileGet(`${view}?download=1`, token)).headers["content-disposition"]).toMatch(/^attachment; /);
    // pending / left / other group / admin / anonymous / teacher route
    const pending = await adultStudent("طالب معلّق هنا", "p@example.com");
    await Membership.create({ groupId: A.group._id, studentId: pending._id, teacherId: A.teacher._id, status: "pending", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: pending._id, rejectionReason: null, requestCount: 1, history: [] });
    expect((await fileGet(view, (await createSessionFor(h.sessions, pending._id)).token)).status).toBe(404);
    const B = await teacherWithGroup("مجموعة أخرى");
    const { token: other } = await approvedStudent("o@example.com", B.group._id, B.teacher._id);
    expect((await fileGet(view, other)).status).toBe(404);
    const admin = await createUser({ role: "admin" });
    expect((await fileGet(view, (await createSessionFor(h.sessions, admin._id)).token)).status).toBe(403);
    expect((await fileGet(view, null)).status).toBe(401);
    expect((await fileGet(`/api/v1/teacher/attachments/${id}/file`, token)).status).toBe(403);
    expect((await fileGet(`/api/v1/teacher/attachments/${id}/file`, (await createSessionFor(h.sessions, B.teacher._id)).token)).status).toBe(404);
    // revoked membership, unpublished lesson, deleted attachment, deleted lesson
    await Membership.updateOne({ _id: membership._id }, { $set: { status: "removed", removedBy: "student" } });
    expect((await fileGet(view, token)).status).toBe(404);
    await Membership.updateOne({ _id: membership._id }, { $set: { status: "approved", removedBy: null } });
    expect((await fileGet(view, token)).status).toBe(200);
    const rev = (await Lesson.findById(lessonId).lean())?.revision;
    await h.post(`/api/v1/teacher/lessons/${lessonId}/unpublish`, { revision: rev }, tokenA);
    expect((await fileGet(view, token)).status).toBe(404);
    await publish();
    await h.post(`/api/v1/teacher/attachments/${id}/delete`, {}, tokenA);
    expect((await fileGet(view, token)).status).toBe(404);
    expect((await fileGet(`/api/v1/teacher/attachments/${id}/file`, tokenA)).status).toBe(404);
    expect(files()).toHaveLength(1); // the file is kept for the retention period
  });

  it("a deleted lesson makes its PDF unavailable to everyone, the file kept for retention", async () => {
    const id = (await upload(pdf())).body.data.attachment.id as string;
    await publish();
    const { token } = await approvedStudent();
    const rev = (await Lesson.findById(lessonId).lean())?.revision;
    await h.post(`/api/v1/teacher/lessons/${lessonId}/delete`, { revision: rev }, tokenA);
    expect((await fileGet(`/api/v1/student/attachments/${id}/file`, token)).status).toBe(404);
    expect((await fileGet(`/api/v1/teacher/attachments/${id}/file`, tokenA)).status).toBe(404);
    expect((await LessonAttachment.findById(id).lean())?.status).toBe("deleted");
  });

  it("refuses wrong types (415), oversized declarations (413), invalid and truncated PDFs (422), empty bodies (400) — nothing kept", async () => {
    expect((await upload(JSON.stringify({ x: 1 }), tokenA, undefined, "application/json")).status).toBe(415);
    expect((await upload(pdf(), tokenA, undefined, "application/octet-stream")).body.error.code).toBe("ATTACHMENT_INVALID_TYPE");
    const big = await request(h.app).post(`/api/v1/content-uploads/lessons/${lessonId}/pdf?title=x`).set("Origin", ORIGIN).set("Content-Type", "application/pdf").set("Cookie", cookieHeader(tokenA)).set("Content-Length", String(20 * 1024 * 1024 + 1)).send(pdf()).catch((e: { response?: request.Response }) => e.response);
    expect(big?.status).toBe(413);
    expect(big?.body.error.code).toBe("ATTACHMENT_TOO_LARGE");
    expect((await upload(Buffer.from("GIF89a not a pdf"))).body.error.code).toBe("ATTACHMENT_INVALID_FILE");
    expect((await upload(Buffer.from("%PDF-1.4\ntruncated"))).status).toBe(422);
    expect((await upload(Buffer.alloc(0))).body.error.code).toBe("UPLOAD_INCOMPLETE");
    expect((await upload(pdf(), tokenA, "?filename=x.pdf")).body.error.code).toBe("VALIDATION_ERROR"); // title required
    expect(files()).toEqual([]);
    expect(temps()).toEqual([]);
    expect(await LessonAttachment.countDocuments({ status: "ready" })).toBe(0);
    expect(await slots()).toBe(0);
  });

  it("the mid-stream size limit is enforced while streaming (small limit injected)", async () => {
    const small = studentHarness({ content: { maxBytes: 64 } });
    const t = (await createSessionFor(small.sessions, A.teacher._id)).token;
    const lid = (await small.post(`/api/v1/teacher/groups/${A.group._id.toString()}/lessons`, { title: "درس صغير" }, t)).body.data.lesson.id as string;
    // A declared length above the limit is refused before anything is written (no record at all).
    expect((await upload(pdf("x".repeat(200)), t, "?title=x", "application/pdf", lid, small)).status).toBe(413);
    expect(await LessonAttachment.countDocuments({ lessonId: lid })).toBe(0);
    // No declared length (chunked): the limit is enforced while streaming; the partial temp file is removed.
    await expect(small.content.uploads.upload({ teacherId: A.teacher._id, lessonId: lid, title: "ملف", fileName: undefined, declaredLength: null, body: Readable.from([pdf("x".repeat(200))]) })).rejects.toMatchObject({ code: "ATTACHMENT_TOO_LARGE" });
    expect(files(small.storageDir)).toEqual([]);
    expect(temps(small.storageDir)).toEqual([]);
    expect((await LessonAttachment.findOne({ lessonId: lid }).lean())?.status).toBe("failed");
  });

  it("unsafe client file names are sanitised; the stored path is the random key only", async () => {
    const res = await upload(pdf(), tokenA, `?title=x&filename=${encodeURIComponent("../../windows/<b>evil</b>.pdf")}`);
    // "</b>" contains a "/": only the last path segment ("b>.pdf") is kept, then cleaned.
    expect(res.body.data.attachment.pdf.fileName).toBe("b.pdf");
    const stored = await LessonAttachment.findById(res.body.data.attachment.id).lean();
    expect(files()).toEqual([stored?.pdf?.storageKey]);
  });

  it("anonymous, admin, student, other teacher and a foreign/deleted lesson cannot upload; nothing is written", async () => {
    const admin = await createUser({ role: "admin" });
    const { token: student } = await approvedStudent();
    const B = await teacherWithGroup("مجموعة أخرى");
    expect((await upload(pdf(), null)).status).toBe(401);
    expect((await upload(pdf(), (await createSessionFor(h.sessions, admin._id)).token)).status).toBe(403);
    expect((await upload(pdf(), student)).status).toBe(403);
    expect((await upload(pdf(), (await createSessionFor(h.sessions, B.teacher._id)).token)).status).toBe(404);
    expect((await request(h.app).post(`/api/v1/content-uploads/lessons/${lessonId}/pdf?title=x`).set("Origin", "https://evil.example").set("Content-Type", "application/pdf").set("Cookie", cookieHeader(tokenA)).send(pdf())).status).toBe(403);
    expect(files()).toEqual([]);
    expect(await LessonAttachment.countDocuments()).toBe(0);
  });

  it("the same PDF twice in one lesson → 409 ATTACHMENT_DUPLICATE (one ready copy, the second file removed)", async () => {
    const data = pdf();
    expect((await upload(data)).status).toBe(201);
    const dup = await upload(data);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("ATTACHMENT_DUPLICATE");
    expect(await LessonAttachment.countDocuments({ status: "ready" })).toBe(1);
    expect(files()).toHaveLength(1);
    expect(await slots()).toBe(1);
  });

  // S4-ACCEPTANCE-PREFLIGHT: the duplicate rule covers READY copies only (partial index), never retries or other lessons.
  it("duplicate policy: a failed attempt, a soft-deleted copy or another lesson never blocks the same PDF", async () => {
    const data = pdf("retry me");
    const broken = disconnectingBody(data.subarray(0, 12));
    await expect(h.content.uploads.upload({ teacherId: A.teacher._id, lessonId, title: "ملف", fileName: "a.pdf", declaredLength: null, body: broken })).rejects.toMatchObject({ code: "UPLOAD_INCOMPLETE" });
    expect(await LessonAttachment.countDocuments({ lessonId, status: "failed" })).toBe(1);

    const first = await upload(data);
    expect(first.status).toBe(201); // the failed attempt does not block the retry
    expect((await h.post(`/api/v1/teacher/attachments/${first.body.data.attachment.id}/delete`, {}, tokenA)).status).toBe(200);
    expect((await upload(data)).status).toBe(201); // the soft-deleted copy does not block a re-upload
    expect((await upload(data)).status).toBe(409); // a second ACTIVE copy is still refused

    const other = (await h.post(`/api/v1/teacher/groups/${A.group._id.toString()}/lessons`, { title: "الدرس الثاني" }, tokenA)).body.data.lesson.id;
    expect((await upload(data, tokenA, undefined, undefined, other)).status).toBe(201); // per lesson, not global

    expect(await LessonAttachment.countDocuments({ lessonId, status: "ready" })).toBe(1);
    expect(await LessonAttachment.countDocuments({ lessonId, status: "deleted" })).toBe(1);
    expect(await slots()).toBe(1);
    expect(temps()).toEqual([]);
  });

  it("concurrent uploads of the same PDF → exactly one 201 and one 409; one file, one slot", async () => {
    const data = pdf("same bytes");
    const results = await Promise.all([upload(data), upload(data)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await LessonAttachment.countDocuments({ status: "ready" })).toBe(1);
    expect(await LessonAttachment.countDocuments({ status: "failed" })).toBe(1);
    expect(files()).toHaveLength(1);
    expect(temps()).toEqual([]);
    expect(await slots()).toBe(1);
  });

  it("the raw upload mount keeps every request guard: Origin / Referer, CSRF-simple types, path case, JSON mounts", async () => {
    const path = `/api/v1/content-uploads/lessons/${lessonId}/pdf?title=x`;
    const raw = (p = path) => request(h.app).post(p).set("Cookie", cookieHeader(tokenA));
    // A session cookie with neither Origin nor Referer, a foreign Referer, a `null` Origin: refused before any read.
    for (const r of [raw(), raw().set("Referer", "https://evil.example/page"), raw().set("Origin", "null")]) {
      const res = await r.set("Content-Type", "application/pdf").send(pdf());
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("ORIGIN_NOT_ALLOWED");
    }
    // The content types a cross-site form can send without a preflight are refused.
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      expect((await raw().set("Origin", ORIGIN).set("Content-Type", type).send(pdf().toString("latin1"))).status).toBe(415);
    }
    // A differently-cased path is the same route behind the same guards.
    const upper = `/API/V1/CONTENT-UPLOADS/lessons/${lessonId}/pdf?title=x`;
    expect((await raw(upper).set("Content-Type", "application/pdf").send(pdf())).status).toBe(403);
    expect((await raw(upper).set("Origin", ORIGIN).set("Content-Type", "application/json").send("{}")).status).toBe(415);
    // A PDF body cannot reach the JSON-only mounts.
    for (const p of [`/api/v1/teacher/groups/${A.group._id.toString()}/lessons`, `/api/v1/teacher/lessons/${lessonId}/attachments/video`]) {
      const res = await raw(p).set("Origin", ORIGIN).set("Content-Type", "application/pdf").send(pdf());
      expect(res.status).toBe(415);
      expect(res.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    }
    expect(files()).toEqual([]);
    expect(temps()).toEqual([]);
    expect(await LessonAttachment.countDocuments()).toBe(0);
    expect(await slots()).toBe(0);
  });

  it("concurrency: per-teacher parallel uploads are bounded (429); the 10-attachment limit holds under parallel uploads", async () => {
    for (let i = 0; i < 9; i++) await h.post(`/api/v1/teacher/lessons/${lessonId}/attachments/video`, { title: `فيديو ${i}`, url: "https://youtu.be/dQw4w9WgXcQ" }, tokenA);
    const results = await Promise.all([upload(pdf("a")), upload(pdf("b")), upload(pdf("c"))]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [201, 409, 429].includes(r.status))).toBe(true);
    expect(await LessonAttachment.countDocuments({ status: "ready" })).toBe(10);
    expect(files()).toHaveLength(1);
  });

  it("failure injection: record insert fails → 500, nothing on disk, slot freed", async () => {
    vi.spyOn(LessonAttachment, "create").mockRejectedValueOnce(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await upload(pdf())).status).toBe(500);
    expect(files()).toEqual([]);
    expect(temps()).toEqual([]);
    expect(await slots()).toBe(0);
  });

  function failingStorage(overrides: Partial<ContentStorage>, dir = mkdtempSync(join(tmpdir(), "alnajah-storage-fail-"))) {
    const real = createLocalContentStorage(dir);
    return { dir, storage: { ...real, ...overrides, root: real.root } as ContentStorage };
  }

  it("failure injection: the atomic rename fails → 500, temp removed, record failed, slot freed, never served", async () => {
    const { dir, storage } = failingStorage({ finalize: async () => Promise.reject(new Error("EXDEV")) });
    const f = studentHarness({ content: { storage, storageDir: dir } });
    const t = (await createSessionFor(f.sessions, A.teacher._id)).token;
    expect((await upload(pdf(), t, undefined, "application/pdf", lessonId, f)).status).toBe(500);
    expect(temps(dir)).toEqual([]);
    expect(files(dir)).toEqual([]);
    expect((await LessonAttachment.findOne({ lessonId }).lean())?.status).toBe("failed");
    expect(await slots()).toBe(0);
  });

  it("failure injection: the final status update fails → file removed, record failed; a lesson deleted during the upload → 404 and no file", async () => {
    const orig = LessonAttachment.findOneAndUpdate.bind(LessonAttachment);
    vi.spyOn(LessonAttachment, "findOneAndUpdate").mockImplementationOnce((() => Promise.reject(new Error("timeout"))) as never);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await upload(pdf())).status).toBe(500);
    expect(files()).toEqual([]);
    expect((await LessonAttachment.findOne({ lessonId }).lean())?.status).toBe("failed");
    vi.mocked(LessonAttachment.findOneAndUpdate).mockImplementation(orig as never);
    // Deleted while uploading: the storage deletes the lesson in the middle of finalising.
    const { dir, storage } = failingStorage({});
    const real = storage.finalize.bind(storage);
    storage.finalize = async (key) => {
      const rev = (await Lesson.findById(lessonId).lean())?.revision;
      await h.post(`/api/v1/teacher/lessons/${lessonId}/delete`, { revision: rev }, tokenA);
      return real(key);
    };
    const f = studentHarness({ content: { storage, storageDir: dir } });
    const t = (await createSessionFor(f.sessions, A.teacher._id)).token;
    const res = await upload(pdf("other"), t, undefined, "application/pdf", lessonId, f);
    expect(res.status).toBe(404);
    expect(files(dir)).toEqual([]);
  });

  it("a missing physical file is 404 (integrity logged by id), never a crash or a leak", async () => {
    const logs = captureLogs();
    const id = (await upload(pdf())).body.data.attachment.id as string;
    const key = (await LessonAttachment.findById(id).lean())?.pdf?.storageKey as string;
    await h.content.storage.removeFinal(key);
    const res = await fileGet(`/api/v1/teacher/attachments/${id}/file`, tokenA);
    expect(res.status).toBe(404);
    expect(logs.lines().some((l) => new RegExp(`^content\\.integrity\\.file_missing attachmentId=${id}$`).test(l))).toBe(true);
    expect(logs.all()).not.toContain(key);
  });

  it("an interrupted upload body (client disconnect) → UPLOAD_INCOMPLETE, record failed, nothing kept", async () => {
    const broken = disconnectingBody(Buffer.from("%PDF-1.4\npartial"));
    await expect(h.content.uploads.upload({ teacherId: A.teacher._id, lessonId, title: "ملف", fileName: "a.pdf", declaredLength: null, body: broken })).rejects.toMatchObject({ code: "UPLOAD_INCOMPLETE" });
    expect(temps()).toEqual([]);
    expect((await LessonAttachment.findOne({ lessonId }).lean())?.status).toBe("failed");
    expect(await slots()).toBe(0);
  });

  // ---------------------------------------------------------------- cleanup and retention
  it("cleanup: dry run changes nothing; execute repairs stale uploads, removes expired and orphan files, never a ready file; idempotent", async () => {
    const readyId = (await upload(pdf("keep"))).body.data.attachment.id as string;
    const readyKey = (await LessonAttachment.findById(readyId).lean())?.pdf?.storageKey as string;
    const deletedId = (await upload(pdf("old"))).body.data.attachment.id as string;
    await h.post(`/api/v1/teacher/attachments/${deletedId}/delete`, {}, tokenA);
    const deletedKey = (await LessonAttachment.findById(deletedId).lean())?.pdf?.storageKey as string;
    const old = new Date(Date.now() - 31 * DAY);
    await LessonAttachment.collection.updateOne({ _id: new Types.ObjectId(deletedId) }, { $set: { deletedAt: old } });
    // A stale upload (crash): record `uploading` 2 h old + its temp file.
    const staleKey = h.content.storage.newKey();
    const staleId = new Types.ObjectId();
    await Lesson.collection.updateOne({ _id: new Types.ObjectId(lessonId) }, { $push: { attachmentSlots: { id: staleId, reservedAt: new Date(Date.now() - 2 * 3600_000) } } } as never);
    await LessonAttachment.collection.insertOne({ _id: staleId, lessonId: new Types.ObjectId(lessonId), groupId: A.group._id, teacherId: A.teacher._id, kind: "pdf", title: "عالق", position: 99, status: "uploading", pdf: { storageKey: staleKey, originalName: "a.pdf", sizeBytes: null, sha256: null, mimeType: "application/pdf" }, video: null, deletedAt: null, failedAt: null, fileRemovedAt: null, schemaVersion: 1, createdAt: new Date(Date.now() - 2 * 3600_000), updatedAt: new Date() });
    writeFileSync(join(h.storageDir, "tmp", `${staleKey}.part`), "%PDF-");
    // Orphan files: one old (removed), one young (kept); and the ready file made old (kept).
    const orphanOld = h.content.storage.newKey();
    const orphanNew = h.content.storage.newKey();
    for (const k of [orphanOld, orphanNew]) writeFileSync(join(h.storageDir, "pdf", k), "%PDF-");
    const oldTime = new Date(Date.now() - 2 * DAY);
    for (const k of [orphanOld, readyKey]) utimesSync(join(h.storageDir, "pdf", k), oldTime, oldTime);

    const before = JSON.stringify([files().sort(), temps().sort(), await LessonAttachment.find().lean()]);
    const dry = await runContentCleanup({ storage: h.content.storage, now: new Date(), execute: false });
    expect(dry).toMatchObject({ mode: "dry-run", staleUploads: [staleId.toString()], expiredFiles: [deletedId], orphanFiles: 1 });
    expect(JSON.stringify([files().sort(), temps().sort(), await LessonAttachment.find().lean()])).toBe(before);

    const run = await runContentCleanup({ storage: h.content.storage, now: new Date(), execute: true });
    expect(run.staleUploads).toEqual([staleId.toString()]);
    expect(run.expiredFiles).toEqual([deletedId]);
    expect(run.orphanFiles).toBe(1);
    expect(files().sort()).toEqual([orphanNew, readyKey].sort());
    expect(files()).not.toContain(deletedKey);
    expect(temps()).toEqual([]);
    expect((await LessonAttachment.findById(staleId).lean())?.status).toBe("failed");
    expect((await LessonAttachment.findById(deletedId).lean())?.fileRemovedAt).toBeInstanceOf(Date);
    expect(run.reclaimedSlots).toBeGreaterThanOrEqual(1);
    expect((await fileGet(`/api/v1/teacher/attachments/${readyId}/file`, tokenA)).status).toBe(200);
    const again = await runContentCleanup({ storage: h.content.storage, now: new Date(), execute: true });
    expect(again).toMatchObject({ staleUploads: [], expiredFiles: [], orphanFiles: 0, orphanTempFiles: 0 });
    expect(statSync(join(h.storageDir, "pdf", readyKey)).isFile()).toBe(true);
  });

  it("cleanup failure between claim and removal leaves a file the next run removes as an orphan", async () => {
    const id = (await upload(pdf("gone"))).body.data.attachment.id as string;
    await h.post(`/api/v1/teacher/attachments/${id}/delete`, {}, tokenA);
    const key = (await LessonAttachment.findById(id).lean())?.pdf?.storageKey as string;
    await LessonAttachment.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: { deletedAt: new Date(Date.now() - 31 * DAY) } });
    const flaky = { ...h.content.storage, removeFinal: async () => Promise.reject(new Error("EBUSY")) } as ContentStorage;
    await expect(runContentCleanup({ storage: flaky, now: new Date(), execute: true })).rejects.toThrow("EBUSY");
    expect(files()).toEqual([key]);
    expect((await LessonAttachment.findById(id).lean())?.fileRemovedAt).toBeInstanceOf(Date);
    const oldTime = new Date(Date.now() - 2 * DAY);
    utimesSync(join(h.storageDir, "pdf", key), oldTime, oldTime);
    const next = await runContentCleanup({ storage: h.content.storage, now: new Date(), execute: true });
    expect(next.orphanFiles).toBe(1);
    expect(files()).toEqual([]);
  });
});

import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { Assignment } from "../src/modules/assignments/models/assignment.model.js";
import { Submission } from "../src/modules/assignments/models/submission.model.js";
import { createAssignmentIndexGuard } from "../src/modules/assignments/assignment-access.js";
import { createAssignmentModule } from "../src/modules/assignments/assignment.module.js";
import { PendingRegistration, Session, StudentProfile, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { runContentCleanup } from "../src/modules/content/content-cleanup.js";
import { Group } from "../src/modules/groups/models/group.model.js";
import { Membership } from "../src/modules/memberships/models/membership.model.js";
import { cookieHeader, ORIGIN } from "./helpers/auth-api.js";
import { createSessionFor, createUser, HOUR } from "./helpers/auth-fixtures.js";
import { adultStudent, studentHarness, teacherWithGroup, type StudentHarness } from "./helpers/student-fixtures.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 6 — assignments, submissions, PDF storage, grading and results (contract §5–§8). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const MINUTE = 60_000;
const pdf = (body = "1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>") => Buffer.from(`%PDF-1.4\n${body}\n%%EOF\n`, "latin1");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const PRIVATE = /teacherId|studentId|storageKey|sha256|schemaVersion|"_id"|"__v"|passwordHash|workspaceId|alnajah-test|[A-Z]:\\\\/;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

describe.skipIf(!reachable)("assignments API on alnajah_test", () => {
  let h: StudentHarness;
  let A: Awaited<ReturnType<typeof teacherWithGroup>>;
  let B: Awaited<ReturnType<typeof teacherWithGroup>>;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init(), Group.init(), StudentProfile.init(), Membership.init(), Assignment.init(), Submission.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
    await Promise.all([Group.createIndexes(), StudentProfile.createIndexes(), Membership.createIndexes(), Assignment.createIndexes(), Submission.createIndexes()]);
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
  const S = (path: string) => `/api/v1/student/assignments${path}`;
  const UPLOAD = (id: string, revision: number, name = "حل.pdf") => `/api/v1/submission-uploads/assignments/${id}/pdf?revision=${revision}&filename=${encodeURIComponent(name)}`;
  const iso = (ms: number) => new Date(h.clock.now().getTime() + ms).toISOString();
  const body = (over: Record<string, unknown> = {}) => ({ title: "واجب الجبر الأول", instructions: "حلّ التمارين من 1 إلى 5", submissionMode: "text", ...over });

  async function createAssignment(over: Record<string, unknown> = {}, token = tokenA, groupId = A.group._id.toString()) {
    return h.post(T(`/groups/${groupId}/assignments`), body(over), token);
  }
  /** A published assignment (the teacher DTO). */
  async function published(over: Record<string, unknown> = {}, token = tokenA, groupId = A.group._id.toString()): Promise<Json> {
    const created = await createAssignment(over, token, groupId);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const pub = await h.post(T(`/assignments/${created.body.data.assignment.id}/publish`), { revision: 1 }, token);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    return pub.body.data.assignment;
  }
  async function approvedStudent(groupId = A.group._id, teacherId = A.teacher._id, name = "سارة أحمد علي") {
    const s = await adultStudent(name);
    const m = await Membership.create({ groupId, studentId: s._id, teacherId, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [] });
    await Group.updateOne({ _id: groupId }, { $push: { seats: { membershipId: m._id, reservedAt: new Date() } } });
    return { student: s, membership: m, token: (await createSessionFor(h.sessions, s._id)).token };
  }
  const submitText = (id: string, token: string, revision: number, text: string | null) => h.post(S(`/${id}/submission`), { revision, text }, token);
  const upload = (id: string, token: string, revision: number, data: Buffer | string = pdf(), name?: string, type = "application/pdf") =>
    request(h.app).post(UPLOAD(id, revision, name)).set("Origin", ORIGIN).set("Cookie", cookieHeader(token)).set("Content-Type", type).send(data);
  const grade = (aid: string, sid: string, token: string, over: Record<string, unknown> = {}) =>
    h.post(T(`/assignments/${aid}/submissions/${sid}/grade`), { revision: 1, gradeRevision: 0, score: 80, feedback: "عمل جيد", ...over }, token);
  const fileGet = (path: string, token: string | null) => {
    const req = request(h.app)
      .get(path)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    return token ? req.set("Cookie", cookieHeader(token)) : req;
  };
  const stored = (assignmentId: string) => Submission.findOne({ assignmentId }).lean();
  const filesIn = (dir: string, sub: "pdf" | "tmp") => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)) : []);

  // ================================================================== teacher management
  describe("teacher management", () => {
    it("creates a draft: 201, defaults, owner copied from the group, no workspaceId, no private field", async () => {
      const res = await createAssignment({ instructions: "  سطر\r\nثان " });
      expect(res.status).toBe(201);
      const a = res.body.data.assignment;
      expect(a).toMatchObject({ title: "واجب الجبر الأول", instructions: "سطر\nثان", status: "draft", submissionMode: "text", maxScore: 100, dueAt: null, closed: false, revision: 1, locked: false, publishedAt: null, participation: { submissions: 0, graded: 0 }, members: 0 });
      const doc = await Assignment.collection.findOne({ _id: new Types.ObjectId(a.id) });
      expect(String(doc?.teacherId)).toBe(A.teacher._id.toString());
      expect(String(doc?.groupId)).toBe(A.group._id.toString());
      expect(doc).not.toHaveProperty("workspaceId");
      expect(doc?.lockedAt).toBeNull();
      expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
    });

    it("refuses invalid input and injected fields; nothing is stored", async () => {
      const group = A.group._id.toString();
      for (const bad of [{ title: "" }, { title: "ab" }, body({ submissionMode: "image" }), body({ maxScore: 0 }), body({ maxScore: 101 }), body({ dueAt: "2030-01-01" }), body({ instructions: "س".repeat(5001) })]) {
        expect((await h.post(T(`/groups/${group}/assignments`), bad, tokenA)).status, JSON.stringify(bad).slice(0, 60)).toBe(400);
      }
      for (const key of ["groupId", "teacherId", "status", "lockedAt", "revision", "workspaceId", "attachments"]) {
        const res = await createAssignment({ [key]: "x" });
        expect(res.body.error.details).toEqual([expect.objectContaining({ path: key, code: "unrecognized_key" })]);
      }
      expect(await Assignment.countDocuments()).toBe(0);
    });

    it("isolates teachers; students and administrators are refused; anonymous is 401", async () => {
      const a = await published();
      const st = await approvedStudent();
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      expect((await createAssignment({}, tokenB, A.group._id.toString())).status).toBe(404);
      expect((await h.get(T(`/groups/${A.group._id}/assignments`), tokenB)).status).toBe(404);
      for (const path of [`/assignments/${a.id}`, `/assignments/${a.id}/submissions`]) expect((await h.get(T(path), tokenB)).status, path).toBe(404);
      expect((await h.post(T(`/assignments/${a.id}/update`), { revision: 2, ...body() }, tokenB)).status).toBe(404);
      expect((await h.post(T(`/assignments/${a.id}/publish`), { revision: 2 }, tokenB)).status).toBe(404);
      const mine = await published({}, tokenB, B.group._id.toString());
      expect((await h.get(T(`/groups/${A.group._id}/assignments`), tokenA)).body.data.assignments.map((x: Json) => x.id)).toEqual([a.id]);
      for (const [method, path] of [["get", `/assignments/${a.id}`], ["get", `/groups/${A.group._id}/assignments`]] as const) {
        expect((await h[method](T(path))).status, path).toBe(401);
        expect((await h[method](T(path), st.token)).status, path).toBe(403);
        expect((await h[method](T(path), adminToken)).status, path).toBe(403);
      }
      expect((await h.get("/api/v1/admin/assignments", adminToken)).status).toBe(404); // no administrator route exists
      expect(mine.id).not.toBe(a.id);
    });

    it("publishes once: current revision, draft only; parallel publishes → one winner", async () => {
      const c = (await createAssignment()).body.data.assignment;
      expect((await h.post(T(`/assignments/${c.id}/publish`), { revision: 9 }, tokenA)).body.error).toMatchObject({ code: "ASSIGNMENT_REVISION_CONFLICT", details: { revision: 1 } });
      const results = await Promise.all(Array.from({ length: 5 }, () => h.post(T(`/assignments/${c.id}/publish`), { revision: 1 }, tokenA)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      expect((await h.post(T(`/assignments/${c.id}/publish`), { revision: 2 }, tokenA)).body.error).toMatchObject({ code: "ASSIGNMENT_STATUS_CONFLICT", details: { status: "published" } });
      expect((await h.post(T(`/assignments/${c.id}/publish`), { revision: 2, status: "draft" }, tokenA)).status).toBe(400);
    });

    it("a draft is invisible to students (404 on list, details, submission)", async () => {
      const draft = (await createAssignment()).body.data.assignment;
      const st = await approvedStudent();
      expect((await h.get(S(`?groupId=${A.group._id}`), st.token)).body.data.assignments).toEqual([]);
      expect((await h.get(S(`/${draft.id}`), st.token)).status).toBe(404);
      expect((await submitText(draft.id, st.token, 0, "x")).status).toBe(404);
      expect((await upload(draft.id, st.token, 0)).status).toBe(404);
    });

    it("edits everything while unlocked; a stale revision is 409", async () => {
      const c = (await createAssignment()).body.data.assignment;
      const edit = await h.post(T(`/assignments/${c.id}/update`), { revision: 1, ...body({ title: "عنوان معدّل", submissionMode: "pdf", maxScore: 20, dueAt: iso(HOUR) }) }, tokenA);
      expect(edit.status).toBe(200);
      expect(edit.body.data.assignment).toMatchObject({ title: "عنوان معدّل", submissionMode: "pdf", maxScore: 20, revision: 2, dueAt: iso(HOUR) });
      expect((await h.post(T(`/assignments/${c.id}/update`), { revision: 1, ...body() }, tokenA)).body.error).toMatchObject({ code: "ASSIGNMENT_REVISION_CONFLICT", details: { revision: 2 } });
      expect((await h.post(T(`/assignments/${c.id}/update`), body(), tokenA)).status).toBe(400);
    });

    it("after the first submission: maxScore and the type are frozen; title, instructions and deadline stay editable; submissions untouched (S6-15)", async () => {
      const a = await published({ submissionMode: "text_or_pdf", maxScore: 50 });
      const st = await approvedStudent();
      expect((await submitText(a.id, st.token, 0, "إجابتي")).status).toBe(200);
      const before = JSON.stringify(await stored(a.id));
      expect((await Assignment.findById(a.id).lean())?.lockedAt).not.toBeNull();
      const locked = await h.post(T(`/assignments/${a.id}/update`), { revision: 2, ...body({ submissionMode: "text_or_pdf", maxScore: 80 }) }, tokenA);
      expect(locked.status).toBe(409);
      expect(locked.body.error.code).toBe("ASSIGNMENT_LOCKED");
      expect((await h.post(T(`/assignments/${a.id}/update`), { revision: 2, ...body({ submissionMode: "text", maxScore: 50 }) }, tokenA)).body.error.code).toBe("ASSIGNMENT_LOCKED");
      const ok = await h.post(T(`/assignments/${a.id}/update`), { revision: 2, ...body({ title: "عنوان بعد التسليم", instructions: "تعليمات جديدة", submissionMode: "text_or_pdf", maxScore: 50, dueAt: iso(3 * HOUR) }) }, tokenA);
      expect(ok.status).toBe(200);
      expect(ok.body.data.assignment).toMatchObject({ title: "عنوان بعد التسليم", maxScore: 50, submissionMode: "text_or_pdf", locked: true, dueAt: iso(3 * HOUR), revision: 3 });
      expect(JSON.stringify(await stored(a.id))).toBe(before);
    });

    it("lock race: an edit and the first submission never leave a submission under changed frozen fields", async () => {
      for (let round = 0; round < 6; round += 1) {
        const a = await published({ title: `سباق القفل ${round}`, maxScore: 100 });
        const st = await approvedStudent(A.group._id, A.teacher._id, `طالب ${round}`);
        const [edit, sub] = await Promise.all([
          h.post(T(`/assignments/${a.id}/update`), { revision: a.revision, ...body({ title: `سباق القفل ${round}`, maxScore: 10 }) }, tokenA),
          submitText(a.id, st.token, 0, "إجابة"),
        ]);
        expect(sub.status).toBe(200);
        const doc = await Assignment.findById(a.id).lean();
        if (edit.status === 200) expect(doc?.maxScore).toBe(10);
        else expect(edit.body.error.code).toBe("ASSIGNMENT_LOCKED");
        expect(doc?.lockedAt).not.toBeNull();
      }
    });

    it("S6-02: a group that already has a workspace association is refused; null is not an association; nothing stores a workspaceId", async () => {
      await Group.collection.updateOne({ _id: B.group._id }, { $set: { workspaceId: new Types.ObjectId() } });
      const blocked = await createAssignment({}, tokenB, B.group._id.toString());
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe("ASSIGNMENT_WORKSPACE_UNSUPPORTED");
      await Group.collection.updateOne({ _id: A.group._id }, { $set: { workspaceId: null } });
      expect((await createAssignment()).status).toBe(201);
      expect(await Assignment.collection.countDocuments({ workspaceId: { $exists: true } })).toBe(0);
    });

    it("lists a group's assignments newest first with participation and pagination", async () => {
      const first = await published({ title: "الواجب الأول" });
      const second = await published({ title: "الواجب الثاني" });
      const st = await approvedStudent();
      await submitText(first.id, st.token, 0, "x");
      const page1 = await h.get(T(`/groups/${A.group._id}/assignments?pageSize=1`), tokenA);
      expect(page1.body.data.assignments.map((x: Json) => x.id)).toEqual([second.id]);
      expect(page1.body.data.pagination).toMatchObject({ total: 2, totalPages: 2 });
      const page2 = await h.get(T(`/groups/${A.group._id}/assignments?pageSize=1&page=2`), tokenA);
      expect(page2.body.data.assignments[0]).toMatchObject({ id: first.id, locked: true, participation: { submissions: 1, graded: 0 } });
      expect((await h.get(T(`/groups/${A.group._id}/assignments?pageSize=500`), tokenA)).status).toBe(400);
    });
  });

  // ================================================================== student access
  describe("student access and eligibility", () => {
    it("shows published assignments of approved groups only, with the student's own status", async () => {
      const a = await published({ title: "منشور", dueAt: iso(HOUR) });
      await createAssignment({ title: "مسودة مخفية" });
      const st = await approvedStudent();
      const list = await h.get(S(`?groupId=${A.group._id}`), st.token);
      expect(list.status).toBe(200);
      expect(list.body.data.assignments).toEqual([expect.objectContaining({ id: a.id, title: "منشور", submissionMode: "text", maxScore: 100, closed: false, submission: null })]);
      const detail = await h.get(S(`/${a.id}`), st.token);
      expect(detail.body.data.assignment).toMatchObject({ id: a.id, instructions: "حلّ التمارين من 1 إلى 5", submission: null, group: { name: "الرياضيات للصف العاشر" } });
      expect(JSON.stringify(detail.body)).not.toMatch(PRIVATE);
    });

    it("answers 404 for pending / rejected / removed members, another group, a stranger and an unapproved owner", async () => {
      const a = await published();
      const stranger = await adultStudent("طالب غريب");
      const strangerToken = (await createSessionFor(h.sessions, stranger._id)).token;
      for (const [path, token] of [[S(`?groupId=${A.group._id}`), strangerToken], [S(`/${a.id}`), strangerToken]] as const) expect((await h.get(path, token)).status, path).toBe(404);
      expect((await submitText(a.id, strangerToken, 0, "x")).status).toBe(404);
      expect((await upload(a.id, strangerToken, 0)).status).toBe(404);
      for (const status of ["pending", "rejected", "removed"] as const) {
        const s = await adultStudent(`طالب ${status}`);
        await Membership.create({ groupId: A.group._id, studentId: s._id, teacherId: A.teacher._id, status, removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
        const token = (await createSessionFor(h.sessions, s._id)).token;
        expect((await h.get(S(`/${a.id}`), token)).status, status).toBe(404);
        expect((await submitText(a.id, token, 0, "x")).status, status).toBe(404);
      }
      const inB = await approvedStudent(B.group._id, B.teacher._id, "طالب المجموعة الأخرى");
      expect((await h.get(S(`/${a.id}`), inB.token)).status).toBe(404);
      const ok = await approvedStudent();
      await User.updateOne({ _id: A.teacher._id }, { $set: { status: "suspended" } });
      expect((await h.get(S(`/${a.id}`), ok.token)).status).toBe(404);
    });

    it("denies suspended students (even with a fresh session), administrators and teachers; anonymous is 401", async () => {
      const a = await published();
      const st = await approvedStudent();
      expect((await h.get(S(`/${a.id}`))).status).toBe(401);
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      expect((await h.get(S(`/${a.id}`), adminToken)).status).toBe(403);
      expect((await h.get(S(`/${a.id}`), tokenA)).status).toBe(403);
      await User.updateOne({ _id: st.student._id }, { $set: { status: "suspended" } });
      expect((await h.get(S(`/${a.id}`), st.token)).status).toBe(403);
      // each denial revokes that session (Sprint 4.5 P2): every request below uses its own fresh session of the suspended account
      const fresh = async () => (await createSessionFor(h.sessions, st.student._id)).token;
      expect((await submitText(a.id, await fresh(), 0, "x")).status).toBe(403);
      expect((await upload(a.id, await fresh(), 0)).status).toBe(403);
      expect(await Submission.countDocuments()).toBe(0);
    });

    it("a student who leaves the group loses access to the assignment and the result; the teacher keeps the record (S6-16)", async () => {
      const a = await published();
      const st = await approvedStudent();
      await submitText(a.id, st.token, 0, "إجابتي");
      const sub = await stored(a.id);
      await grade(a.id, String(sub?._id), tokenA);
      expect((await h.get(S(`/${a.id}`), st.token)).status).toBe(200);
      await Membership.updateOne({ _id: st.membership._id }, { $set: { status: "removed" } });
      expect((await h.get(S(`/${a.id}`), st.token)).status).toBe(404);
      expect((await h.get(S(`?groupId=${A.group._id}`), st.token)).status).toBe(404);
      const teacherView = await h.get(T(`/assignments/${a.id}/submissions/${sub?._id}`), tokenA);
      expect(teacherView.status).toBe(200);
      expect(teacherView.body.data.submission).toMatchObject({ text: "إجابتي", status: "graded" });
    });
  });

  // ================================================================== text submissions
  describe("text submissions (S6-07, S6-09, S6-11)", () => {
    it("creates (revision 0), replaces with the current revision, refuses a stale one, and shows only the student's own record", async () => {
      const a = await published();
      const st = await approvedStudent();
      const first = await submitText(a.id, st.token, 0, "  الإجابة الأولى\r\nسطر ثان ");
      expect(first.status).toBe(200);
      expect(first.body.data.submission).toMatchObject({ status: "submitted", revision: 1, text: "الإجابة الأولى\nسطر ثان", file: null, grade: null, replacedAt: null });
      const doc = await stored(a.id);
      expect(doc).toMatchObject({ status: "submitted", revision: 1, gradeRevision: 0, score: null });
      expect(String(doc?.studentId)).toBe(st.student._id.toString());
      expect(String(doc?.teacherId)).toBe(A.teacher._id.toString());
      h.clock.advance(MINUTE);
      const second = await submitText(a.id, st.token, 1, "الإجابة المعدّلة");
      expect(second.body.data.submission).toMatchObject({ revision: 2, text: "الإجابة المعدّلة", replacedAt: h.clock.now().toISOString() });
      const stale = await submitText(a.id, st.token, 1, "نسخة قديمة");
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "SUBMISSION_REVISION_CONFLICT", details: { revision: 2 } });
      expect((await stored(a.id))?.text).toBe("الإجابة المعدّلة");
      expect(await Submission.countDocuments()).toBe(1);
      const view = await h.get(S(`/${a.id}`), st.token);
      expect(view.body.data.assignment.submission).toMatchObject({ revision: 2, text: "الإجابة المعدّلة" });
    });

    it("parallel FIRST submissions of one student create exactly ONE logical submission", async () => {
      const a = await published();
      const st = await approvedStudent();
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => submitText(a.id, st.token, 0, `محاولة ${i}`)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === "SUBMISSION_REVISION_CONFLICT" && r.body.error.details.revision === 1)).toBe(true);
      expect(await Submission.countDocuments({ assignmentId: a.id })).toBe(1);
      const indexes = await Submission.collection.indexes();
      expect(indexes.find((i) => i.name === "assignmentId_1_studentId_1")).toMatchObject({ unique: true });
    });

    it("parallel replacements with the same revision: one winner, the others conflict, the stored text is the winner's", async () => {
      const a = await published();
      const st = await approvedStudent();
      await submitText(a.id, st.token, 0, "أولى");
      const results = await Promise.all([0, 1, 2, 3].map((i) => submitText(a.id, st.token, 1, `نسخة ${i}`)));
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      const winner = results.findIndex((r) => r.status === 200);
      const doc = await stored(a.id);
      expect(doc?.revision).toBe(2);
      expect(doc?.text).toBe(`نسخة ${winner}`);
    });

    it("the submission type is enforced: pdf refuses text; text_or_pdf needs one component; an empty text is refused", async () => {
      const pdfOnly = await published({ title: "واجب ملف", submissionMode: "pdf" });
      const either = await published({ title: "واجب مرن", submissionMode: "text_or_pdf" });
      const textOnly = await published({ title: "واجب نص", submissionMode: "text" });
      const st = await approvedStudent();
      const refuse = await submitText(pdfOnly.id, st.token, 0, "نص");
      expect(refuse.status).toBe(422);
      expect(refuse.body.error).toMatchObject({ code: "SUBMISSION_INVALID", details: { reason: "mode_text_not_allowed" } });
      for (const [id, expected] of [[either.id, "missing_component"], [textOnly.id, "missing_component"]] as const) {
        const empty = await submitText(id, st.token, 0, "   ");
        expect(empty.status).toBe(422);
        expect(empty.body.error.details.reason).toBe(expected);
        expect((await submitText(id, st.token, 0, null)).status).toBe(422);
      }
      const pdfInText = await upload(textOnly.id, st.token, 0);
      expect(pdfInText.status).toBe(422);
      expect(pdfInText.body.error.details.reason).toBe("mode_pdf_not_allowed");
      expect(await Submission.countDocuments()).toBe(0);
    });

    it("rejects every client-controlled field (status, score, time, owner)", async () => {
      const a = await published();
      const st = await approvedStudent();
      for (const field of ["status", "score", "feedback", "submittedAt", "studentId", "teacherId", "gradeRevision", "file", "assignmentId"]) {
        const res = await h.post(S(`/${a.id}/submission`), { revision: 0, text: "x", [field]: 1 }, st.token);
        expect(res.status, field).toBe(400);
      }
      expect(await Submission.countDocuments()).toBe(0);
    });

    it("deadline: open until dueAt, closed AT dueAt (server clock); replacement is refused after it; extending reopens", async () => {
      const a = await published({ dueAt: iso(10 * MINUTE) });
      const st = await approvedStudent();
      expect((await submitText(a.id, st.token, 0, "قبل الموعد")).status).toBe(200);
      h.clock.advance(10 * MINUTE - 1);
      expect((await submitText(a.id, st.token, 1, "قبل بمللي ثانية")).status).toBe(200);
      h.clock.advance(1); // exactly dueAt
      const closed = await submitText(a.id, st.token, 2, "في لحظة الإغلاق");
      expect(closed.status).toBe(409);
      expect(closed.body.error).toMatchObject({ code: "ASSIGNMENT_CLOSED", details: { dueAt: iso(-0) } });
      expect((await stored(a.id))?.text).toBe("قبل بمللي ثانية");
      expect((await h.get(S(`/${a.id}`), st.token)).body.data.assignment.closed).toBe(true);
      const late = await approvedStudent(A.group._id, A.teacher._id, "طالب متأخر");
      expect((await submitText(a.id, late.token, 0, "متأخر")).body.error.code).toBe("ASSIGNMENT_CLOSED");
      expect(await Submission.countDocuments()).toBe(1);
      // the teacher extends the deadline: the student may replace again
      const cur = (await h.get(T(`/assignments/${a.id}`), tokenA)).body.data.assignment;
      await h.post(T(`/assignments/${a.id}/update`), { revision: cur.revision, ...body({ dueAt: iso(HOUR) }) }, tokenA);
      expect((await submitText(a.id, st.token, 2, "بعد التمديد")).status).toBe(200);
      expect((await submitText(a.id, late.token, 0, "الآن في الوقت")).status).toBe(200);
    });

    it("a client timestamp cannot move the deadline: the body is strict and the server clock decides", async () => {
      const a = await published({ dueAt: iso(MINUTE) });
      const st = await approvedStudent();
      h.clock.advance(2 * MINUTE);
      const res = await h.post(S(`/${a.id}/submission`), { revision: 0, text: "x", submittedAt: iso(-10 * MINUTE) }, st.token);
      expect(res.status).toBe(400);
      expect((await submitText(a.id, st.token, 0, "x")).status).toBe(409);
    });

    it("answers 503 on writes without the indexes; reads keep working", async () => {
      const closed = studentHarness({ assignments: { ensureIndexes: createAssignmentIndexGuard(async () => false) } });
      const token = (await createSessionFor(closed.sessions, A.teacher._id)).token;
      const create = await closed.post(T(`/groups/${A.group._id}/assignments`), body(), token);
      expect(create.status).toBe(503);
      expect(create.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(await Assignment.countDocuments()).toBe(0);
      expect((await closed.get(T(`/groups/${A.group._id}/assignments`), token)).status).toBe(200);
      const live = await published();
      const st = await approvedStudent();
      const stToken = (await createSessionFor(closed.sessions, st.student._id)).token;
      expect((await closed.post(S(`/${live.id}/submission`), { revision: 0, text: "x" }, stToken)).status).toBe(503);
      expect((await request(closed.app).post(UPLOAD(live.id, 0)).set("Origin", ORIGIN).set("Cookie", cookieHeader(stToken)).set("Content-Type", "application/pdf").send(pdf())).status).toBe(503);
      expect(await Submission.countDocuments()).toBe(0);
    });

    it("an unexpected database error is a generic 500 that leaks nothing and changes nothing", async () => {
      const a = await published();
      const st = await approvedStudent();
      await submitText(a.id, st.token, 0, "أولى");
      vi.spyOn(Submission, "findOneAndUpdate").mockRejectedValueOnce(new Error("boom: mongodb://secret-host/internal"));
      const res = await submitText(a.id, st.token, 1, "ثانية");
      expect(res.status).toBe(500);
      expect(res.text).not.toMatch(/boom|mongodb|secret-host/);
      expect((await stored(a.id))?.revision).toBe(1);
      expect((await submitText(a.id, st.token, 1, "ثانية")).status).toBe(200);
    });

    it("the 60-per-hour student write budget answers 429 and does not touch the Sprint 3 join/leave budget", async () => {
      const a = await published();
      const st = await approvedStudent();
      let last = 200;
      for (let i = 0; i < 61; i += 1) last = (await submitText(a.id, st.token, 99, "x")).status;
      expect(last).toBe(429);
      expect((await h.get("/api/v1/student/memberships", st.token)).status).toBe(200);
    });
  });

  // ================================================================== grading
  describe("manual grading and feedback (S6-12..S6-14)", () => {
    async function withSubmission(over: Record<string, unknown> = {}, name = "سارة أحمد علي") {
      const a = await published(over);
      const st = await approvedStudent(A.group._id, A.teacher._id, name);
      await submitText(a.id, st.token, 0, "إجابتي");
      const sub = await stored(a.id);
      return { a, st, sid: String(sub?._id) };
    }

    it("the teacher grades; the student sees the grade and the feedback only from then on, with a half-up percentage", async () => {
      const { a, st, sid } = await withSubmission({ maxScore: 8 });
      const before = await h.get(S(`/${a.id}`), st.token);
      expect(before.body.data.assignment.submission.grade).toBeNull();
      expect(before.body.data.assignment.submission).not.toHaveProperty("feedback"); // nothing about a grade exists yet
      const res = await grade(a.id, sid, tokenA, { score: 1, feedback: "  ممتاز\r\nأكمل " });
      expect(res.status).toBe(200);
      expect(res.body.data.submission).toMatchObject({ status: "graded", gradeRevision: 1, grade: { score: 1, maxScore: 8, percent: 13 }, feedback: "ممتاز\nأكمل" });
      const after = await h.get(S(`/${a.id}`), st.token);
      expect(after.body.data.assignment.submission.grade).toMatchObject({ score: 1, maxScore: 8, percent: 13, feedback: "ممتاز\nأكمل" });
      const list = await h.get(S(`?groupId=${A.group._id}`), st.token);
      expect(list.body.data.assignments[0].submission).toMatchObject({ status: "graded", grade: { score: 1, maxScore: 8, percent: 13 } });
      expect(JSON.stringify(after.body)).not.toMatch(PRIVATE);
    });

    it("validates the score against maxScore server-side; the feedback is optional and bounded", async () => {
      const { a, sid } = await withSubmission({ maxScore: 10 });
      for (const score of [11, -1, 7.5, "8", null]) expect((await grade(a.id, sid, tokenA, { score })).status, String(score)).toBe(400);
      expect((await grade(a.id, sid, tokenA, { score: 10 })).status).toBe(200);
      expect((await grade(a.id, sid, tokenA, { gradeRevision: 1, score: 0, feedback: null })).body.data.submission).toMatchObject({ grade: { score: 0, percent: 0 }, feedback: null });
      expect((await grade(a.id, sid, tokenA, { gradeRevision: 2, score: 5, feedback: "س".repeat(2001) })).status).toBe(400);
      expect((await grade(a.id, sid, tokenA, { gradeRevision: 2, score: 5, status: "graded" })).status).toBe(400);
      const nothing = await h.post(T(`/assignments/${a.id}/submissions/${sid}/grade`), { revision: 1, gradeRevision: 2 }, tokenA);
      expect(nothing.status).toBe(400); // the score is mandatory
    });

    it("regrading is guarded by gradeRevision; a stale grade and a replaced submission are conflicts; parallel grades have one winner", async () => {
      const { a, sid } = await withSubmission();
      expect((await grade(a.id, sid, tokenA)).status).toBe(200);
      const stale = await grade(a.id, sid, tokenA, { gradeRevision: 0, score: 10 });
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "GRADE_REVISION_CONFLICT", details: { gradeRevision: 1 } });
      const regrade = await grade(a.id, sid, tokenA, { gradeRevision: 1, score: 95, feedback: "بعد المراجعة" });
      expect(regrade.body.data.submission).toMatchObject({ gradeRevision: 2, grade: { score: 95 }, feedback: "بعد المراجعة" });
      expect((await stored(a.id))?.score).toBe(95);
      const racers = await Promise.all([10, 20, 30].map((score) => grade(a.id, sid, tokenA, { gradeRevision: 2, score })));
      expect(racers.filter((r) => r.status === 200)).toHaveLength(1);
      expect((await stored(a.id))?.gradeRevision).toBe(3);
    });

    it("grading a submission the student replaced meanwhile is a conflict (the teacher graded what they did not see)", async () => {
      const { a, st, sid } = await withSubmission();
      await submitText(a.id, st.token, 1, "نسخة جديدة"); // revision 2
      const res = await grade(a.id, sid, tokenA, { revision: 1 });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({ code: "SUBMISSION_REVISION_CONFLICT", details: { revision: 2 } });
      expect((await stored(a.id))?.status).toBe("submitted");
    });

    it("a graded submission is frozen for the student (text and PDF); an ungraded one is not", async () => {
      const { a, st, sid } = await withSubmission({ submissionMode: "text_or_pdf" });
      await grade(a.id, sid, tokenA);
      const frozen = JSON.stringify(await stored(a.id));
      const text = await submitText(a.id, st.token, 1, "محاولة بعد التصحيح");
      expect(text.status).toBe(409);
      expect(text.body.error.code).toBe("SUBMISSION_GRADED");
      const file = await upload(a.id, st.token, 1);
      expect(file.status).toBe(409);
      expect(file.body.error.code).toBe("SUBMISSION_GRADED");
      expect(JSON.stringify(await stored(a.id))).toBe(frozen);
      expect(filesIn(h.submissionDir, "pdf")).toHaveLength(0);
    });

    it("only the owning teacher grades: another teacher 404, a student and an admin 403", async () => {
      const { a, st, sid } = await withSubmission();
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      expect((await grade(a.id, sid, tokenB)).status).toBe(404);
      expect((await grade(a.id, sid, st.token)).status).toBe(403);
      expect((await grade(a.id, sid, adminToken)).status).toBe(403);
      expect((await h.get(T(`/assignments/${a.id}/submissions/${sid}`), tokenB)).status).toBe(404);
      expect((await stored(a.id))?.status).toBe("submitted");
    });

    it("a submission id of another assignment is 404 even for the owner; malformed ids are 400", async () => {
      const { a, sid } = await withSubmission();
      const other = await published({ title: "واجب آخر" });
      expect((await h.get(T(`/assignments/${other.id}/submissions/${sid}`), tokenA)).status).toBe(404);
      expect((await grade(other.id, sid, tokenA)).status).toBe(404);
      expect((await h.get(T(`/assignments/${a.id}/submissions/not-an-id`), tokenA)).status).toBe(400);
      expect((await h.get(T(`/assignments/%7B%22$ne%22:null%7D`), tokenA)).status).toBe(400);
    });
  });

  // ================================================================== privacy between students and teachers
  describe("privacy (S6-03)", () => {
    it("a student never reaches another student's submission, grade, feedback or file; the teacher list shows names only", async () => {
      const a = await published({ submissionMode: "text_or_pdf" });
      const s1 = await approvedStudent(A.group._id, A.teacher._id, "الطالبة الأولى");
      const s2 = await approvedStudent(A.group._id, A.teacher._id, "الطالب الثاني");
      await submitText(a.id, s1.token, 0, "سرّي الأول");
      await upload(a.id, s1.token, 1, pdf("one"));
      const sid = String((await stored(a.id))?._id);
      await grade(a.id, sid, tokenA, { revision: 2, feedback: "ملاحظة خاصة بالأولى" });
      const view2 = await h.get(S(`/${a.id}`), s2.token);
      expect(view2.status).toBe(200);
      expect(view2.body.data.assignment.submission).toBeNull();
      expect(JSON.stringify(view2.body)).not.toMatch(/سرّي|ملاحظة خاصة/);
      expect((await h.get(S(`/${a.id}/submission/file`), s2.token)).status).toBe(404);
      expect((await h.get(S(`/${a.id}/submission?studentId=${s1.student._id}`), s2.token)).status).toBe(404); // no such route
      expect((await h.get(S(`?groupId=${A.group._id}`), s2.token)).body.data.assignments[0].submission).toBeNull();
      await submitText(a.id, s2.token, 0, "إجابة الثاني");
      const list = await h.get(T(`/assignments/${a.id}/submissions`), tokenA);
      expect(list.body.data.submissions.map((s: Json) => [s.student.fullName, s.status, s.hasText, s.hasFile])).toEqual([["الطالبة الأولى", "graded", true, true], ["الطالب الثاني", "submitted", true, false]]);
      expect(list.body.data.participation).toEqual({ submissions: 2, graded: 1, members: 2 });
      expect(Object.keys(list.body.data.submissions[0].student)).toEqual(["fullName"]);
      expect(JSON.stringify(list.body)).not.toMatch(/@|phone|studentId|teacherId|storageKey|سرّي|ملاحظة خاصة/);
      const detail = await h.get(T(`/assignments/${a.id}/submissions/${sid}`), tokenA);
      expect(detail.body.data.submission).toMatchObject({ text: "سرّي الأول", feedback: "ملاحظة خاصة بالأولى", file: { fileName: "حل.pdf" } });
    });
  });

  // ================================================================== PDF
  describe("PDF submissions and the dedicated storage (S6-20)", () => {
    it("a valid PDF creates the submission (201), is stored in the SUBMISSION root, and is delivered only to its owners", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      const data = pdf("my work");
      const res = await upload(a.id, st.token, 0, data, "حلّي النهائي.pdf");
      expect(res.status).toBe(201);
      expect(res.body.data.submission).toMatchObject({ status: "submitted", revision: 1, text: null, file: { fileName: "حلّي النهائي.pdf", sizeBytes: data.length }, grade: null });
      expect(JSON.stringify(res.body)).not.toMatch(PRIVATE);
      const doc = await stored(a.id);
      expect(doc?.file?.storageKey).toMatch(/^[0-9a-f]{32}$/);
      expect(doc?.file?.sha256).toBe(sha(data));
      expect(filesIn(h.submissionDir, "pdf")).toEqual([doc?.file?.storageKey]);
      expect(filesIn(h.submissionDir, "tmp")).toEqual([]);
      expect(existsSync(join(h.storageDir, "pdf"))).toBe(false); // nothing in the lesson storage
      const inline = await fileGet(S(`/${a.id}/submission/file`), st.token);
      expect(inline.status).toBe(200);
      expect(Buffer.compare(inline.body as Buffer, data)).toBe(0);
      expect(inline.headers["content-type"]).toBe("application/pdf");
      expect(inline.headers["cache-control"]).toBe("private, no-store");
      expect(inline.headers["x-content-type-options"]).toBe("nosniff");
      expect(inline.headers["content-security-policy"]).toMatch(/default-src 'none'/);
      expect(inline.headers["content-disposition"]).toMatch(/^inline; /);
      const dl = await h.get(S(`/${a.id}/submission/file?download=1`), st.token);
      expect(dl.headers["content-disposition"]).toMatch(/^attachment; filename="document\.pdf"; filename\*=UTF-8''/);
      const teacher = await fileGet(T(`/assignments/${a.id}/submissions/${doc?._id}/file`), tokenA);
      expect(teacher.status).toBe(200);
      expect(Buffer.compare(teacher.body as Buffer, data)).toBe(0);
    });

    it("downloads: another student 404, another teacher 404, administrator 403, anonymous 401; a text-only submission has no file", async () => {
      const a = await published({ submissionMode: "text_or_pdf" });
      const owner = await approvedStudent();
      const other = await approvedStudent(A.group._id, A.teacher._id, "طالب آخر");
      await upload(a.id, owner.token, 0, pdf("secret"));
      const sid = String((await stored(a.id))?._id);
      const admin = await createUser({ role: "admin", status: "approved" });
      const adminToken = (await createSessionFor(h.sessions, admin._id)).token;
      const teacherPath = T(`/assignments/${a.id}/submissions/${sid}/file`);
      expect((await h.get(S(`/${a.id}/submission/file`), other.token)).status).toBe(404);
      expect((await h.get(teacherPath, tokenB)).status).toBe(404);
      expect((await h.get(teacherPath, adminToken)).status).toBe(403);
      expect((await h.get(teacherPath, owner.token)).status).toBe(403);
      expect((await h.get(teacherPath)).status).toBe(401);
      expect((await h.get(S(`/${a.id}/submission/file`))).status).toBe(401);
      expect((await h.get(S(`/${a.id}/submission/file`), adminToken)).status).toBe(403);
      await Membership.updateOne({ _id: owner.membership._id }, { $set: { status: "removed" } });
      expect((await h.get(S(`/${a.id}/submission/file`), owner.token)).status).toBe(404);
      const textOnly = await published({ title: "نصي" });
      const t = await approvedStudent(A.group._id, A.teacher._id, "طالب نصي");
      await submitText(textOnly.id, t.token, 0, "نص");
      expect((await h.get(S(`/${textOnly.id}/submission/file`), t.token)).status).toBe(404);
    });

    it("refuses invalid files before anything is committed: not a PDF, truncated, empty, wrong content type", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      const notPdf = await upload(a.id, st.token, 0, Buffer.from("GIF89a....."));
      expect(notPdf.status).toBe(422);
      expect(notPdf.body.error.code).toBe("SUBMISSION_FILE_INVALID");
      expect((await upload(a.id, st.token, 0, Buffer.from("%PDF-1.4\nno end marker"))).body.error.code).toBe("SUBMISSION_FILE_INVALID");
      const empty = await upload(a.id, st.token, 0, Buffer.alloc(0));
      expect([400, 422]).toContain(empty.status);
      const wrongType = await upload(a.id, st.token, 0, "{}", undefined, "application/json");
      expect(wrongType.status).toBe(415);
      expect(wrongType.body.error.code).toBe("SUBMISSION_FILE_INVALID_TYPE");
      expect((await upload(a.id, st.token, 0, pdf(), undefined, "text/plain")).status).toBe(415);
      expect(await Submission.countDocuments()).toBe(0);
      expect(filesIn(h.submissionDir, "pdf")).toEqual([]);
      expect(filesIn(h.submissionDir, "tmp")).toEqual([]);
    });

    it("enforces the size limit (declared and mid-stream) with 413 and leaves no file", async () => {
      const small = studentHarness({ assignments: { maxBytes: 400 } });
      const a = (await small.post(T(`/groups/${A.group._id}/assignments`), body({ submissionMode: "pdf" }), (await createSessionFor(small.sessions, A.teacher._id)).token)).body.data.assignment;
      const tToken = (await createSessionFor(small.sessions, A.teacher._id)).token;
      await small.post(T(`/assignments/${a.id}/publish`), { revision: 1 }, tToken);
      const st = await adultStudent("طالب كبير");
      await Membership.create({ groupId: A.group._id, studentId: st._id, teacherId: A.teacher._id, status: "approved", removedBy: null, requestedAt: new Date(), statusChangedAt: new Date(), statusChangedBy: A.teacher._id, rejectionReason: null, requestCount: 1, history: [] });
      const sToken = (await createSessionFor(small.sessions, st._id)).token;
      const big = pdf("x".repeat(2000));
      const res = await request(small.app).post(UPLOAD(a.id, 0)).set("Origin", ORIGIN).set("Cookie", cookieHeader(sToken)).set("Content-Type", "application/pdf").send(big);
      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe("SUBMISSION_FILE_TOO_LARGE");
      expect(await Submission.countDocuments()).toBe(0);
      expect(filesIn(small.submissionDir, "pdf")).toEqual([]);
      expect(filesIn(small.submissionDir, "tmp")).toEqual([]);
      const ok = await request(small.app).post(UPLOAD(a.id, 0)).set("Origin", ORIGIN).set("Cookie", cookieHeader(sToken)).set("Content-Type", "application/pdf").send(pdf("ok"));
      expect(ok.status).toBe(201);
    });

    it("replacement keeps the superseded file; a stale revision is refused BEFORE the body is read", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      const first = pdf("version one");
      const second = pdf("version two");
      await upload(a.id, st.token, 0, first);
      const keyOne = (await stored(a.id))?.file?.storageKey;
      const stale = await upload(a.id, st.token, 0, pdf("again")); // revision 0 although a submission exists
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: "SUBMISSION_REVISION_CONFLICT", details: { revision: 1 } });
      const replaced = await upload(a.id, st.token, 1, second, "نسخة ثانية.pdf");
      expect(replaced.status).toBe(200);
      expect(replaced.body.data.submission).toMatchObject({ revision: 2, file: { fileName: "نسخة ثانية.pdf" } });
      const doc = await stored(a.id);
      expect(doc?.file?.storageKey).not.toBe(keyOne);
      expect(doc?.file?.sha256).toBe(sha(second));
      expect(filesIn(h.submissionDir, "pdf").sort()).toEqual([keyOne, doc?.file?.storageKey].sort()); // S6-17: nothing committed is deleted
      expect(readFileSync(join(h.submissionDir, "pdf", String(keyOne))).equals(first)).toBe(true);
      expect(await Submission.countDocuments()).toBe(1);
    });

    it("a failed replacement removes only the NEW, never-committed file and keeps the committed one", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      await upload(a.id, st.token, 0, pdf("committed"));
      const committed = (await stored(a.id))?.file?.storageKey;
      vi.spyOn(Submission, "findOneAndUpdate").mockRejectedValueOnce(new Error("commit failed"));
      const res = await upload(a.id, st.token, 1, pdf("never committed"));
      expect(res.status).toBe(500);
      expect(filesIn(h.submissionDir, "pdf")).toEqual([committed]);
      expect(filesIn(h.submissionDir, "tmp")).toEqual([]);
      const doc = await stored(a.id);
      expect(doc?.revision).toBe(1);
      expect(doc?.file?.storageKey).toBe(committed);
      expect((await h.get(S(`/${a.id}/submission/file`), st.token)).status).toBe(200); // still downloadable
    });

    it("text_or_pdf: a PDF can be added to a text submission and the text can then be emptied; the first PDF-only submission needs revision 0", async () => {
      const a = await published({ submissionMode: "text_or_pdf" });
      const st = await approvedStudent();
      await submitText(a.id, st.token, 0, "نصي");
      expect((await upload(a.id, st.token, 1, pdf("attached"))).body.data.submission).toMatchObject({ revision: 2, text: "نصي", file: { fileName: "حل.pdf" } });
      const cleared = await submitText(a.id, st.token, 2, null);
      expect(cleared.status).toBe(200);
      expect(cleared.body.data.submission).toMatchObject({ text: null, file: { fileName: "حل.pdf" } });
      const other = await published({ title: "ثان", submissionMode: "text_or_pdf" });
      expect((await upload(other.id, st.token, 5, pdf("x"))).status).toBe(404); // revision > 0 with no submission
    });

    it("parallel first PDF submissions create ONE submission; losing files are removed", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      const results = await Promise.all([1, 2, 3].map((i) => upload(a.id, st.token, 0, pdf(`parallel ${i}`))));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409 || r.status === 429).length).toBe(2);
      expect(await Submission.countDocuments()).toBe(1);
      const key = (await stored(a.id))?.file?.storageKey;
      expect(filesIn(h.submissionDir, "pdf")).toEqual([key]);
      expect(filesIn(h.submissionDir, "tmp")).toEqual([]);
    });

    it("after the deadline an upload is refused with 409 and writes nothing", async () => {
      const a = await published({ submissionMode: "pdf", dueAt: iso(MINUTE) });
      const st = await approvedStudent();
      expect((await upload(a.id, st.token, 0, pdf("in time"))).status).toBe(201);
      h.clock.advance(MINUTE);
      const late = await upload(a.id, st.token, 1, pdf("too late"));
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe("ASSIGNMENT_CLOSED");
      expect(filesIn(h.submissionDir, "pdf")).toHaveLength(1);
      expect((await stored(a.id))?.revision).toBe(1);
    });

    it("at most two concurrent uploads per student (the third is refused at once)", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      const hang = () => new Readable({ read() {} });
      const bodies = [hang(), hang(), hang()];
      const run = (b: Readable) => h.assignments.uploads.upload({ studentId: st.student._id, assignmentId: a.id, revision: 0, fileName: "x.pdf", declaredLength: null, body: b });
      const first = run(bodies[0] as Readable).catch((e: Json) => e);
      const second = run(bodies[1] as Readable).catch((e: Json) => e);
      await new Promise((r) => setTimeout(r, 150));
      await expect(run(bodies[2] as Readable)).rejects.toMatchObject({ statusCode: 429 });
      for (const b of [bodies[0], bodies[1], bodies[2]]) (b as Readable).push(null);
      await Promise.all([first, second]);
      expect(await Submission.countDocuments()).toBe(0);
      expect(filesIn(h.submissionDir, "tmp")).toEqual([]);
    });

    it("`content:cleanup` can never reach a committed submission (isolated storage), while it still cleans the lesson storage", async () => {
      const a = await published({ submissionMode: "pdf" });
      const st = await approvedStudent();
      await upload(a.id, st.token, 0, pdf("kept forever"));
      const key = String((await stored(a.id))?.file?.storageKey);
      expect(h.submissionDir).not.toBe(h.storageDir);
      // an unreferenced lesson file, old enough to be an orphan, proves the cleanup really runs on the lesson root
      const orphan = h.content.storage.newKey();
      await h.content.storage.writeTemp(orphan, Readable.from([pdf("orphan")]), 4096);
      await h.content.storage.finalize(orphan);
      const farFuture = new Date(Date.now() + 400 * 24 * HOUR);
      const dry = await runContentCleanup({ storage: h.content.storage, now: farFuture, execute: false });
      expect(dry.orphanFiles).toBeGreaterThanOrEqual(1);
      const done = await runContentCleanup({ storage: h.content.storage, now: farFuture, execute: true });
      expect(done.orphanFiles).toBeGreaterThanOrEqual(1);
      expect(existsSync(join(h.storageDir, "pdf", orphan))).toBe(false);
      expect(existsSync(join(h.submissionDir, "pdf", key))).toBe(true);
      expect((await h.get(S(`/${a.id}/submission/file`), st.token)).status).toBe(200);
      // even a cleanup that listed the SUBMISSION root would see its files, so the isolation is the roots, not luck:
      expect((await h.assignments.storage.listFinal()).map((f) => f.key)).toEqual([key]);
      expect((await h.content.storage.listFinal()).map((f) => f.key)).not.toContain(key);
    });

    it("the module refuses to start when the submission root and the lesson root could meet", () => {
      const content = mkdtempSync(join(tmpdir(), "alnajah-iso-mod-"));
      expect(() => createAssignmentModule({ submissionDir: content, contentDir: content })).toThrow(/separate/);
      expect(() => createAssignmentModule({ submissionDir: join(content, "pdf"), contentDir: content })).toThrow(/separate/);
      expect(() => createAssignmentModule({ submissionDir: join(content, "submissions"), contentDir: content })).not.toThrow();
    });
  });

  // ================================================================== end to end
  it("teacher creates → publishes → student views, submits (text then PDF) → teacher reviews and grades → student sees the result", async () => {
    const created = await createAssignment({ title: "واجب شامل", submissionMode: "text_or_pdf", maxScore: 20, dueAt: iso(2 * HOUR) });
    const id = created.body.data.assignment.id;
    const st = await approvedStudent();
    expect((await h.get(S(`/${id}`), st.token)).status).toBe(404); // a draft
    expect((await h.post(T(`/assignments/${id}/publish`), { revision: 1 }, tokenA)).status).toBe(200);
    const seen = await h.get(S(`/${id}`), st.token);
    expect(seen.body.data.assignment).toMatchObject({ title: "واجب شامل", maxScore: 20, closed: false, submission: null });
    expect((await submitText(id, st.token, 0, "إجابتي الأولى")).body.data.submission.revision).toBe(1);
    expect((await upload(id, st.token, 1, pdf("final answer"), "الحل.pdf")).body.data.submission).toMatchObject({ revision: 2, file: { fileName: "الحل.pdf" } });
    const list = await h.get(T(`/assignments/${id}/submissions`), tokenA);
    expect(list.body.data.submissions[0]).toMatchObject({ status: "submitted", hasText: true, hasFile: true, revision: 2, gradeRevision: 0, grade: null });
    const sid = list.body.data.submissions[0].id;
    const detail = await h.get(T(`/assignments/${id}/submissions/${sid}`), tokenA);
    expect(detail.body.data.submission).toMatchObject({ text: "إجابتي الأولى", file: { fileName: "الحل.pdf" } });
    expect((await h.get(T(`/assignments/${id}/submissions/${sid}/file`), tokenA)).status).toBe(200);
    expect((await grade(id, sid, tokenA, { revision: 2, score: 17, feedback: "عمل متقن" })).status).toBe(200);
    const result = await h.get(S(`/${id}`), st.token);
    expect(result.body.data.assignment.submission).toMatchObject({ status: "graded", grade: { score: 17, maxScore: 20, percent: 85, feedback: "عمل متقن" } });
    expect((await submitText(id, st.token, 2, "بعد التصحيح")).body.error.code).toBe("SUBMISSION_GRADED");
  });
});

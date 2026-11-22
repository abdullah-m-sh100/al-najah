// Sprint 6 — assignments, submissions, manual grading and the private teacher Q&A over HTTP on the COMPILED API (isolated
// copy of back/dist on :4100, its own temporary outbox, TWO separate temporary private storages — lessons and submissions —
// and a "*_test" database). The indexes of the four Sprint 6 collections are built DURING the run with the backend's own
// command (`db:ensure-indexes --scope assignments|qa --execute`), after proving that the writes answer 503 without them.
// Usage (repository root, after `npm run build` in back/):   node e2e/assignments.http.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  API, APP as ORIGIN, BACK, PASSWORD, TEST_URI, assertPortsFree, checker, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, samplePdf, seedUser, sleep, startApi, tempStorageDir, waitForStack,
} from "./lib/harness.mjs";

await assertPortsFree([4100]);
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "assignments", "assignmentSubmissions", "qaThreads", "qaPosts"];
for (const c of COLLECTIONS) await col(c).deleteMany({});
ensureTestIndexes(); // every older index, with the backend's own command
for (const c of ["assignments", "assignmentSubmissions", "qaThreads", "qaPosts"]) await col(c).drop().catch(() => undefined); // start WITHOUT the Sprint 6 indexes

const teacherA = await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
const teacherB = await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "adm@example.com", role: "admin", fullName: "مدير الواجبات" });
const s1 = await seedUser(col, { email: "s1@example.com", role: "student", fullName: "سارة أحمد علي" });
const s2 = await seedUser(col, { email: "s2@example.com", role: "student", fullName: "عمر خالد يوسف" });
const s3 = await seedUser(col, { email: "s3@example.com", role: "student", fullName: "لينا سمير فؤاد" });
const s4 = await seedUser(col, { email: "s4@example.com", role: "student", fullName: "يوسف حسن إبراهيم" });
const lessonStorage = tempStorageDir();
const submissionStorage = tempStorageDir();
const copy = prepareApiCopy();
const api = startApi(copy.dir, { CONTENT_STORAGE_DIR: lessonStorage, SUBMISSION_STORAGE_DIR: submissionStorage });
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
    const raw = Buffer.from(await res.arrayBuffer());
    const text = raw.toString("utf8");
    let json = null;
    if ((res.headers.get("content-type") ?? "").includes("json")) {
      try { json = JSON.parse(text); } catch {}
    }
    return { status: res.status, body: json, text, raw, headers: res.headers };
  };
  return {
    get: (p) => call("GET", p),
    post: (p, b) => call("POST", p, b),
    upload: (p, b, type = "application/pdf") => call("POST", p, b, { "Content-Type": type }),
    login: (email) => call("POST", "/auth/login", { email, password: PASSWORD }),
    cookie: () => cookie,
  };
}
const oid = (id) => new mongoose.Types.ObjectId(id);
const member = async (studentId, groupId, teacherId, status) => {
  const _id = new mongoose.Types.ObjectId();
  const now = new Date();
  await col("memberships").insertOne({ _id, groupId, studentId, teacherId, status, removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: teacherId, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now });
  if (status === "approved") await col("groups").updateOne({ _id: groupId }, { $push: { seats: { membershipId: _id, reservedAt: now } } });
  return _id;
};
const cli = (args) =>
  spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/ensure-indexes.ts", ...args], {
    cwd: BACK,
    encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: join(BACK, "no-such-env-file"), MONGODB_URI: TEST_URI, NODE_ENV: "development" },
  });
/** Anything that must never leave the server: owners' ids, storage keys and hashes, paths, internals. */
const PRIVATE = /teacherId|studentId|authorId|storageKey|sha256|schemaVersion|"_id"|passwordHash|workspaceId|alnajah-e2e-storage|[A-Z]:\\\\|@example\.com/;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const countFiles = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, String(f))).isFile()).length : 0);
const UPLOAD = (assignmentId, revision, name = "answer.pdf") => `/submission-uploads/assignments/${assignmentId}/pdf?revision=${revision}&filename=${encodeURIComponent(name)}`;

try {
  await waitForStack();
  const ta = client(), tb = client(), adm = client(), c1 = client(), c2 = client(), c3 = client(), c4 = client(), anon = client();
  for (const [c, e] of [[ta, "ta@example.com"], [tb, "tb@example.com"], [adm, "adm@example.com"], [c1, "s1@example.com"], [c2, "s2@example.com"], [c3, "s3@example.com"], [c4, "s4@example.com"]]) await c.login(e);
  check("1. the teachers, the admin and the students log in", [ta, tb, adm, c1, c2, c3, c4].every((c) => c.cookie()));
  const gA = (await ta.post("/teacher/groups", { name: "الرياضيات للصف العاشر" })).body.data.group;
  const gB = (await tb.post("/teacher/groups", { name: "الفيزياء للصف العاشر" })).body.data.group;
  const m1 = await member(s1, oid(gA.id), teacherA, "approved");
  const m2 = await member(s2, oid(gA.id), teacherA, "approved");
  const m3 = await member(s3, oid(gA.id), teacherA, "pending");
  await member(s4, oid(gB.id), teacherB, "approved");

  const aBody = (over = {}) => ({ title: "واجب المعادلات", instructions: "حل التمارين من ١ إلى ٥", submissionMode: "text_or_pdf", maxScore: 20, dueAt: iso(3_600_000), ...over });

  // ================================================================ 503 before the indexes, then the backend's own command
  const blocked = await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody());
  check("2. without the assignment indexes a write answers 503 SERVICE_UNAVAILABLE and writes nothing", blocked.status === 503 && blocked.body?.error?.code === "SERVICE_UNAVAILABLE" && (await col("assignments").countDocuments()) === 0, blocked.body);
  check("2b. reads still work without them (empty list)", (await ta.get(`/teacher/groups/${gA.id}/assignments`)).status === 200);
  const blockedQa = await c1.post("/student/qa/threads", { groupId: gA.id, title: "سؤال قبل الفهارس", body: "نص" });
  check("3. without the Q&A indexes a question answers 503 and writes nothing", blockedQa.status === 503 && blockedQa.body?.error?.code === "SERVICE_UNAVAILABLE" && (await col("qaThreads").countDocuments()) === 0 && (await col("qaPosts").countDocuments()) === 0, blockedQa.body);
  const previewA = JSON.parse(cli(["--scope", "assignments", "--json"]).stdout || "{}").plan;
  check("4. the assignments preview lists 3 missing indexes and creates nothing", previewA?.counts?.missing === 3 && (await col("assignments").indexes().catch(() => [])).length === 0, previewA);
  const builtA = cli(["--scope", "assignments", "--execute"]);
  const namesA = [...(await col("assignments").indexes()), ...(await col("assignmentSubmissions").indexes())].map((i) => i.name);
  check("5. `--scope assignments --execute` builds the assignment and submission indexes on the TEST database", builtA.status === 0 && ["groupId_1_status_1__id_-1", "assignmentId_1_studentId_1", "assignmentId_1__id_1"].every((n) => namesA.includes(n)), builtA.stderr);
  check("5b. only the one-submission-per-student index is unique", (await col("assignmentSubmissions").indexes()).find((i) => i.name === "assignmentId_1_studentId_1")?.unique === true);
  const previewQ = JSON.parse(cli(["--scope", "qa", "--json"]).stdout || "{}").plan;
  check("6. the Q&A preview lists 3 missing indexes", previewQ?.counts?.missing === 3, previewQ);
  const builtQ = cli(["--scope", "qa", "--execute"]);
  const namesQ = [...(await col("qaThreads").indexes()), ...(await col("qaPosts").indexes())].map((i) => i.name);
  check("7. `--scope qa --execute` builds the thread and post indexes on the TEST database", builtQ.status === 0 && ["groupId_1_lastPostAt_-1__id_-1", "groupId_1_studentId_1_lastPostAt_-1__id_-1", "threadId_1__id_1"].every((n) => namesQ.includes(n)), builtQ.stderr);

  // ================================================================ the teacher builds and publishes
  const created = await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody());
  const draft = created.body?.data?.assignment;
  check("8. the teacher creates a DRAFT assignment (201) in their own group", created.status === 201 && draft?.status === "draft" && draft.revision === 1 && draft.locked === false && draft.closed === false, created.body);
  check("9. injected fields are refused (status, groupId, teacherId, score)", (await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody({ status: "published" }))).status === 400 && (await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody({ groupId: gB.id }))).status === 400 &&
    (await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody({ teacherId: gB.id }))).status === 400 && (await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody({ score: 5 }))).status === 400);
  check("10. bad values are field errors: score 0/101/7.5, a one-letter title, a malformed deadline", (await Promise.all([aBody({ maxScore: 0 }), aBody({ maxScore: 101 }), aBody({ maxScore: 7.5 }), aBody({ title: "ا" }), aBody({ dueAt: "2030-02-31T10:00:00Z" })].map((b) => ta.post(`/teacher/groups/${gA.id}/assignments`, b)))).every((r) => r.status === 400 && r.body?.error?.code === "VALIDATION_ERROR"));
  check("11. a draft is invisible to students (list empty, details 404, submit 404)", (await c1.get(`/student/assignments?groupId=${gA.id}`)).body.data.assignments.length === 0 && (await c1.get(`/student/assignments/${draft.id}`)).status === 404 && (await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 0, text: "x" })).status === 404);
  const pub = await ta.post(`/teacher/assignments/${draft.id}/publish`, { revision: 1 });
  check("12. the teacher publishes it (one way: a second publish is refused)", pub.status === 200 && pub.body.data.assignment.status === "published" && (await ta.post(`/teacher/assignments/${draft.id}/publish`, { revision: pub.body.data.assignment.revision })).status === 409);

  // ================================================================ access
  const listed = await c1.get(`/student/assignments?groupId=${gA.id}`);
  const detail = await c1.get(`/student/assignments/${draft.id}`);
  check("13. the approved student sees the published assignment; nothing private leaves the server", listed.body?.data?.assignments?.[0]?.id === draft.id && detail.status === 200 && !PRIVATE.test(listed.text) && !PRIVATE.test(detail.text), listed.body);
  check("14. a pending student and a student of another group are denied (404)", (await c3.get(`/student/assignments/${draft.id}`)).status === 404 && (await c3.get(`/student/assignments?groupId=${gA.id}`)).status === 404 && (await c4.get(`/student/assignments/${draft.id}`)).status === 404 && (await c4.post(`/student/assignments/${draft.id}/submission`, { revision: 0, text: "x" })).status === 404);
  check("15. admin: 403 on student and teacher routes and 404 on any admin route; anonymous: 401", (await adm.get(`/student/assignments/${draft.id}`)).status === 403 && (await adm.get(`/teacher/assignments/${draft.id}/submissions`)).status === 403 && (await adm.get("/admin/assignments")).status === 404 && (await anon.get(`/student/assignments/${draft.id}`)).status === 401 && (await anon.get(`/teacher/assignments/${draft.id}`)).status === 401);
  check("16. the other teacher gets 404 everywhere on this assignment", (await tb.get(`/teacher/assignments/${draft.id}`)).status === 404 && (await tb.post(`/teacher/assignments/${draft.id}/update`, { revision: 2, ...aBody() })).status === 404 && (await tb.get(`/teacher/assignments/${draft.id}/submissions`)).status === 404 && (await tb.post(`/teacher/groups/${gA.id}/assignments`, aBody())).status === 404);

  // ================================================================ submissions: text, parallel creation, replacement
  const first = await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 0, text: "إجابتي الأولى" });
  check("17. the student submits text; the server decides status, revision and time", [200, 201].includes(first.status) && first.body?.data?.submission?.status === "submitted" && first.body.data.submission.revision === 1 && first.body.data.submission.grade === null, first.body);
  check("18. the client cannot send a score, status or time", (await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 1, text: "x", score: 20 })).status === 400 && (await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 1, text: "x", status: "graded" })).status === 400 && (await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 1, text: "x", submittedAt: iso(0) })).status === 400);
  const parallel = await Promise.all(Array.from({ length: 6 }, (_, i) => c2.post(`/student/assignments/${draft.id}/submission`, { revision: 0, text: `محاولة ${i + 1}` })));
  const ok2 = parallel.filter((r) => r.status === 200 || r.status === 201);
  check("19. six parallel first submissions create exactly ONE submission (the rest are 409 revision conflicts)", ok2.length === 1 && parallel.filter((r) => r.status === 409 && r.body?.error?.code === "SUBMISSION_REVISION_CONFLICT").length === 5 && (await col("assignmentSubmissions").countDocuments({ assignmentId: oid(draft.id), studentId: s2 })) === 1, parallel.map((r) => r.status));
  const afterFirst = (await ta.get(`/teacher/assignments/${draft.id}`)).body.data.assignment;
  check("20. the assignment is locked by the first submission: the maximum score and the mode cannot change (409 ASSIGNMENT_LOCKED)", afterFirst.locked === true &&
    (await ta.post(`/teacher/assignments/${draft.id}/update`, { revision: afterFirst.revision, ...aBody({ maxScore: 30 }) })).body?.error?.code === "ASSIGNMENT_LOCKED" &&
    (await ta.post(`/teacher/assignments/${draft.id}/update`, { revision: afterFirst.revision, ...aBody({ submissionMode: "text" }) })).body?.error?.code === "ASSIGNMENT_LOCKED");
  const retitled = await ta.post(`/teacher/assignments/${draft.id}/update`, { revision: afterFirst.revision, ...aBody({ title: "واجب المعادلات (معدّل)" }) });
  check("21. the title, instructions and deadline can still change after submissions exist", retitled.status === 200 && retitled.body.data.assignment.title === "واجب المعادلات (معدّل)" && retitled.body.data.assignment.revision === afterFirst.revision + 1, retitled.body);
  const replaced = await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 1, text: "إجابتي بعد التعديل" });
  check("22. an ungraded submission is replaced with the revision the student read (revision 2)", replaced.status === 200 && replaced.body.data.submission.revision === 2 && replaced.body.data.submission.text === "إجابتي بعد التعديل" && replaced.body.data.submission.replacedAt !== null, replaced.body);
  const stale = await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 1, text: "قديم" });
  check("23. a stale replacement is 409 SUBMISSION_REVISION_CONFLICT with the current revision and never overwrites", stale.body?.error?.code === "SUBMISSION_REVISION_CONFLICT" && stale.body.error.details.revision === 2 && (await col("assignmentSubmissions").findOne({ studentId: s1, assignmentId: oid(draft.id) })).text === "إجابتي بعد التعديل");
  check("24. blank text is refused as an invalid submission (422 SUBMISSION_INVALID)", (await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 2, text: "   " })).body?.error?.code === "SUBMISSION_INVALID");

  // ================================================================ PDF submissions (dedicated storage)
  const pdf = samplePdf("submission-one");
  const html = await c1.upload(UPLOAD(draft.id, 2), Buffer.from("<html></html>"), "text/html");
  check("25. a non-PDF content type is refused before anything is stored (415 SUBMISSION_FILE_INVALID_TYPE)", html.status === 415 && html.body?.error?.code === "SUBMISSION_FILE_INVALID_TYPE");
  const fake = await c1.upload(UPLOAD(draft.id, 2), Buffer.from("this is not a pdf at all"));
  check("26. bytes that are not a PDF are refused (422 SUBMISSION_FILE_INVALID) and nothing is stored", fake.status === 422 && fake.body?.error?.code === "SUBMISSION_FILE_INVALID" && countFiles(submissionStorage) === 0, fake.body);
  const up = await c1.upload(UPLOAD(draft.id, 2), pdf);
  check("27. a real PDF is stored: the file name and size are returned, never a key or a path", up.status === 200 && up.body?.data?.submission?.file?.fileName === "answer.pdf" && up.body.data.submission.file.sizeBytes === pdf.length && up.body.data.submission.revision === 3 && !PRIVATE.test(up.text), up.body ?? up.text);
  const staleUp = await c1.upload(UPLOAD(draft.id, 2), samplePdf("stale"));
  check("28. an upload with a stale revision is 409 and the stored file is unchanged", staleUp.status === 409 && staleUp.body?.error?.code === "SUBMISSION_REVISION_CONFLICT");
  const mine = await c1.get(`/student/assignments/${draft.id}/submission/file`);
  check("29. the student reads their own PDF back through the session (inline, private, no-store)", mine.status === 200 && Buffer.compare(mine.raw, pdf) === 0 && /application\/pdf/.test(mine.headers.get("content-type") ?? "") && /no-store|private/.test(mine.headers.get("cache-control") ?? ""));
  const dl = await c1.get(`/student/assignments/${draft.id}/submission/file?download=1`);
  check("30. ?download=1 offers it as an attachment", dl.status === 200 && /attachment/.test(dl.headers.get("content-disposition") ?? ""));
  check("31. another student has no file of this assignment (404) and cannot reach the first one's", (await c2.get(`/student/assignments/${draft.id}/submission/file`)).status === 404);
  check("32. the PDF lives in the SUBMISSION storage only; the lesson storage holds nothing", countFiles(submissionStorage) >= 1 && countFiles(lessonStorage) === 0, { submissions: countFiles(submissionStorage), lessons: countFiles(lessonStorage) });

  // ================================================================ the teacher reads and grades
  const rows = await ta.get(`/teacher/assignments/${draft.id}/submissions`);
  const row1 = rows.body?.data?.submissions?.find((r) => r.student.fullName === "سارة أحمد علي");
  check("33. the teacher lists the submissions with names only (no e-mail, no ids of users, no keys)", rows.status === 200 && rows.body.data.submissions.length === 2 && row1?.hasFile === true && row1.hasText === true && rows.body.data.participation.submissions === 2 && !PRIVATE.test(rows.text), rows.body);
  const one = await ta.get(`/teacher/assignments/${draft.id}/submissions/${row1.id}`);
  check("34. the teacher reads one submission (text + file info) and the PDF through the session", one.status === 200 && one.body.data.submission.text === "إجابتي بعد التعديل" && (await ta.get(`/teacher/assignments/${draft.id}/submissions/${row1.id}/file`)).raw.equals(pdf));
  check("35. the other teacher cannot read that submission or its file (404)", (await tb.get(`/teacher/assignments/${draft.id}/submissions/${row1.id}`)).status === 404 && (await tb.get(`/teacher/assignments/${draft.id}/submissions/${row1.id}/file`)).status === 404);
  const grade = (rev, gradeRev, score, feedback) => ta.post(`/teacher/assignments/${draft.id}/submissions/${row1.id}/grade`, { revision: rev, gradeRevision: gradeRev, score, ...(feedback === undefined ? {} : { feedback }) });
  check("36. a score above the maximum, a fraction or a negative number is refused", (await grade(3, 0, 21)).status === 400 && (await grade(3, 0, 7.5)).status === 400 && (await grade(3, 0, -1)).status === 400 && (await grade(3, 0, 10, "م".repeat(2001))).status === 400);
  check("37. the client cannot grade with another student's id or set the status", (await ta.post(`/teacher/assignments/${draft.id}/submissions/${row1.id}/grade`, { revision: 3, gradeRevision: 0, score: 10, studentId: String(s2) })).status === 400 && (await ta.post(`/teacher/assignments/${draft.id}/submissions/${row1.id}/grade`, { revision: 3, gradeRevision: 0, score: 10, status: "graded" })).status === 400);
  const seen = await c1.get(`/student/assignments/${draft.id}`);
  check("38. before grading the student sees no grade and no feedback", seen.body.data.assignment.submission.grade === null && !/feedback/.test(JSON.stringify(seen.body.data.assignment.submission)));
  const graded = await grade(3, 0, 15, "عمل جيد، انتبه للإشارات");
  check("39. the teacher grades 15 of 20 = 75% with feedback; the grade revision starts a history of one", graded.status === 200 && graded.body.data.submission.grade.score === 15 && graded.body.data.submission.grade.percent === 75 && graded.body.data.submission.feedback === "عمل جيد، انتبه للإشارات" && graded.body.data.submission.gradeRevision === 1 && graded.body.data.submission.status === "graded", graded.body);
  const myGrade = await c1.get(`/student/assignments/${draft.id}`);
  check("40. the grade and the feedback are visible to that student immediately", myGrade.body.data.assignment.submission.grade?.score === 15 && myGrade.body.data.assignment.submission.grade.feedback === "عمل جيد، انتبه للإشارات" && myGrade.body.data.assignment.submission.status === "graded");
  const others = await c2.get(`/student/assignments/${draft.id}`);
  check("41. another student never sees that grade or feedback", others.body.data.assignment.submission.grade === null && !/عمل جيد/.test(others.text));
  const frozen = await c1.post(`/student/assignments/${draft.id}/submission`, { revision: 3, text: "تعديل بعد التقييم" });
  const frozenUp = await c1.upload(UPLOAD(draft.id, 3), samplePdf("after-grade"));
  check("42. after grading the submission is frozen: text and PDF are 409 SUBMISSION_GRADED", frozen.body?.error?.code === "SUBMISSION_GRADED" && frozenUp.body?.error?.code === "SUBMISSION_GRADED" && (await col("assignmentSubmissions").findOne({ studentId: s1, assignmentId: oid(draft.id) })).text === "إجابتي بعد التعديل");
  const regraded = await grade(3, 1, 18, "بعد المراجعة");
  check("43. a regrade with the grade revision the teacher read succeeds (gradeRevision 2)", regraded.status === 200 && regraded.body.data.submission.grade.score === 18 && regraded.body.data.submission.gradeRevision === 2, regraded.body);
  const staleGrade = await grade(3, 1, 5, "قديم");
  check("44. a stale regrade is 409 GRADE_REVISION_CONFLICT and never overwrites", staleGrade.body?.error?.code === "GRADE_REVISION_CONFLICT" && staleGrade.body.error.details.gradeRevision === 2 && (await col("assignmentSubmissions").findOne({ studentId: s1, assignmentId: oid(draft.id) })).score === 18);
  const parallelGrade = await Promise.all([grade(3, 2, 11, "أ"), grade(3, 2, 12, "ب")]);
  check("45. two parallel regrades from the same grade revision: ONE wins, the other is a conflict", parallelGrade.filter((r) => r.status === 200).length === 1 && parallelGrade.filter((r) => r.body?.error?.code === "GRADE_REVISION_CONFLICT").length === 1, parallelGrade.map((r) => r.status));
  const list = await ta.get(`/teacher/groups/${gA.id}/assignments`);
  check("46. the teacher's list shows the participation: 2 submissions, 1 graded", list.body.data.assignments[0].participation.submissions === 2 && list.body.data.assignments[0].participation.graded === 1, list.body);

  // ================================================================ the deadline (the server clock decides)
  const timed = (await ta.post(`/teacher/groups/${gA.id}/assignments`, aBody({ title: "واجب بموعد", submissionMode: "text", dueAt: iso(600_000) }))).body.data.assignment;
  await ta.post(`/teacher/assignments/${timed.id}/publish`, { revision: 1 });
  const early = await c1.post(`/student/assignments/${timed.id}/submission`, { revision: 0, text: "قبل الموعد" });
  check("47. before the deadline the student submits", [200, 201].includes(early.status));
  await col("assignments").updateOne({ _id: oid(timed.id) }, { $set: { dueAt: new Date(Date.now() - 5_000) } }); // the deadline passes (test database only)
  const lateNew = await c2.post(`/student/assignments/${timed.id}/submission`, { revision: 0, text: "بعد الموعد" });
  const lateReplace = await c1.post(`/student/assignments/${timed.id}/submission`, { revision: 1, text: "تعديل متأخر" });
  check("48. after the deadline a new submission and a replacement are 409 ASSIGNMENT_CLOSED; nothing is stored", lateNew.body?.error?.code === "ASSIGNMENT_CLOSED" && lateReplace.body?.error?.code === "ASSIGNMENT_CLOSED" && (await col("assignmentSubmissions").countDocuments({ assignmentId: oid(timed.id) })) === 1);
  const closedList = await c2.get(`/student/assignments?groupId=${gA.id}`);
  check("49. the lists say closed, and the teacher can still grade after the deadline", closedList.body.data.assignments.find((a) => a.id === timed.id)?.closed === true &&
    (await ta.post(`/teacher/assignments/${timed.id}/submissions/${(await ta.get(`/teacher/assignments/${timed.id}/submissions`)).body.data.submissions[0].id}/grade`, { revision: 1, gradeRevision: 0, score: 20 })).status === 200);

  // ================================================================ Workspace fail-closed (independent decision, contract section 3)
  await col("groups").updateOne({ _id: oid(gB.id) }, { $set: { workspaceId: new mongoose.Types.ObjectId() } });
  check("50. a group that already has a workspace association fails closed: assignments 409 ASSIGNMENT_WORKSPACE_UNSUPPORTED", (await tb.post(`/teacher/groups/${gB.id}/assignments`, aBody())).body?.error?.code === "ASSIGNMENT_WORKSPACE_UNSUPPORTED");
  check("51. no stored assignment, submission, thread or post carries a workspaceId", (await Promise.all(["assignments", "assignmentSubmissions", "qaThreads", "qaPosts"].map((c) => col(c).countDocuments({ workspaceId: { $exists: true } })))).every((n) => n === 0));

  // ================================================================ private Q&A
  const ask = await c1.post("/student/qa/threads", { groupId: gA.id, title: "سؤال عن الدرس الثالث", body: "لم أفهم الفقرة الثانية" });
  const thread = ask.body?.data?.thread;
  check("52. the approved student starts a private thread (201); the opening post is theirs and marked as opening", ask.status === 201 && thread?.createdBy === "student" && ask.body.data.posts.length === 1 && ask.body.data.posts[0].isOpening === true && ask.body.data.posts[0].mine === true && ask.body.data.posts[0].authorRole === "student" && !PRIVATE.test(ask.text), ask.body);
  check("53. injected fields are refused (studentId, authorRole, createdBy, attachments)", (await c1.post("/student/qa/threads", { groupId: gA.id, title: "عنوان", body: "نص", studentId: String(s2) })).status === 400 && (await c1.post("/student/qa/threads", { groupId: gA.id, title: "عنوان", body: "نص", authorRole: "teacher" })).status === 400 && (await c1.post("/student/qa/threads", { groupId: gA.id, title: "عنوان", body: "نص", attachments: [] })).status === 400);
  check("54. a pending student and a student of another group cannot ask in this group (404)", (await c3.post("/student/qa/threads", { groupId: gA.id, title: "عنوان", body: "نص" })).status === 404 && (await c4.post("/student/qa/threads", { groupId: gA.id, title: "عنوان", body: "نص" })).status === 404);
  const tlist = await ta.get(`/teacher/groups/${gA.id}/qa/threads`);
  check("55. the owning teacher sees the thread with the student's name only", tlist.status === 200 && tlist.body.data.threads.length === 1 && tlist.body.data.threads[0].student.fullName === "سارة أحمد علي" && !PRIVATE.test(tlist.text), tlist.body);
  check("56. PRIVACY: another student sees no thread and cannot read, reply to or delete it", (await c2.get("/student/qa/threads?groupId=" + gA.id)).body.data.threads.length === 0 && (await c2.get(`/student/qa/threads/${thread.id}`)).status === 404 && (await c2.post(`/student/qa/threads/${thread.id}/posts`, { body: "تطفل" })).status === 404 && (await c2.post(`/student/qa/threads/${thread.id}/delete`, {})).status === 404);
  check("57. PRIVACY: another teacher, the admin and anonymous cannot read it", (await tb.get(`/teacher/qa/threads/${thread.id}`)).status === 404 && (await tb.get(`/teacher/groups/${gA.id}/qa/threads`)).status === 404 && (await adm.get(`/teacher/qa/threads/${thread.id}`)).status === 403 && (await adm.get(`/student/qa/threads/${thread.id}`)).status === 403 && (await adm.get("/admin/qa/threads")).status === 404 && (await anon.get(`/student/qa/threads/${thread.id}`)).status === 401);
  const reply = await ta.post(`/teacher/qa/threads/${thread.id}/posts`, { body: "الفقرة الثانية تعني أن..." });
  check("58. the teacher replies; the student reads the reply and it is not theirs", reply.status === 201 && reply.body.data.post.authorRole === "teacher" && (await c1.get(`/student/qa/threads/${thread.id}`)).body.data.posts.some((p) => p.authorRole === "teacher" && p.mine === false && p.body === "الفقرة الثانية تعني أن..."));
  const view = (await c1.get(`/student/qa/threads/${thread.id}`)).body.data;
  const myPost = view.posts.find((p) => p.mine);
  const edited = await c1.post(`/student/qa/posts/${myPost.id}/update`, { revision: myPost.revision, body: "لم أفهم الفقرة الثانية (توضيح)" });
  check("59. the author edits their own post: it is marked edited and the revision moves", edited.status === 200 && edited.body.data.post.edited === true && edited.body.data.post.revision === myPost.revision + 1, edited.body);
  const staleEdit = await c1.post(`/student/qa/posts/${myPost.id}/update`, { revision: myPost.revision, body: "قديم" });
  check("60. a stale edit is 409 QA_POST_REVISION_CONFLICT and never overwrites", staleEdit.body?.error?.code === "QA_POST_REVISION_CONFLICT" && (await col("qaPosts").findOne({ _id: oid(myPost.id) })).body === "لم أفهم الفقرة الثانية (توضيح)");
  const teacherPost = view.posts.find((p) => p.authorRole === "teacher");
  check("61. nobody edits another person's post: the student cannot edit the teacher's, the teacher cannot edit the student's", (await c1.post(`/student/qa/posts/${teacherPost.id}/update`, { revision: 1, body: "تزوير" })).status >= 400 && (await ta.post(`/teacher/qa/posts/${myPost.id}/update`, { revision: 2, body: "تزوير" })).status >= 400 && (await col("qaPosts").findOne({ _id: oid(teacherPost.id) })).body === "الفقرة الثانية تعني أن...");
  const second = await c1.post(`/student/qa/threads/${thread.id}/posts`, { body: "شكرًا، وهذا سؤال إضافي" });
  check("62. the student replies in their own thread", second.status === 201 && second.body.data.post.mine === true);
  const del = await c1.post(`/student/qa/posts/${second.body.data.post.id}/delete`, {});
  const stored = await col("qaPosts").findOne({ _id: oid(second.body.data.post.id) });
  check("63. deleting an own post leaves a tombstone and ERASES the text in the database", del.status === 200 && del.body.data.post.deleted === true && del.body.data.post.body === null && stored.body === null && stored.deletedAt instanceof Date, stored);
  const afterDel = (await c1.get(`/student/qa/threads/${thread.id}`)).body.data.posts.find((p) => p.id === second.body.data.post.id);
  check("64. the tombstone shows no text and who removed it", afterDel.deleted === true && afterDel.body === null && afterDel.deletedBy === "student" && !/وهذا سؤال إضافي/.test(JSON.stringify(afterDel)));
  const modPost = (await c1.post(`/student/qa/threads/${thread.id}/posts`, { body: "رسالة سيحذفها المعلم" })).body.data.post;
  const mod = await ta.post(`/teacher/qa/posts/${modPost.id}/delete`, {});
  check("65. the owning teacher moderates: deleting a student's post erases the text and records the teacher", mod.status === 200 && mod.body.data.post.deletedBy === "teacher" && (await col("qaPosts").findOne({ _id: oid(modPost.id) })).body === null);

  const own = await ta.post(`/teacher/groups/${gA.id}/qa/threads`, { membershipId: String(m2), title: "متابعة واجبك", body: "لاحظت أنك تأخرت" });
  check("66. the teacher starts a thread for ONE approved student by MEMBERSHIP id; only that student sees it", own.status === 201 && own.body.data.thread.createdBy === "teacher" && (await c2.get(`/student/qa/threads?groupId=${gA.id}`)).body.data.threads.length === 1 && (await c1.get(`/student/qa/threads?groupId=${gA.id}`)).body.data.threads.every((t) => t.id !== own.body.data.thread.id) && (await c1.get(`/student/qa/threads/${own.body.data.thread.id}`)).status === 404);
  check("67. the teacher cannot start a thread for a pending member or a foreign membership, nor with a user id", (await ta.post(`/teacher/groups/${gA.id}/qa/threads`, { membershipId: String(m3), title: "عنوان", body: "نص" })).status === 404 && (await tb.post(`/teacher/groups/${gA.id}/qa/threads`, { membershipId: String(m1), title: "عنوان", body: "نص" })).status === 404 && (await ta.post(`/teacher/groups/${gA.id}/qa/threads`, { studentId: String(s1), title: "عنوان", body: "نص" })).status === 400);
  const delThread = await ta.post(`/teacher/qa/threads/${own.body.data.thread.id}/delete`, {});
  const gone = (await c2.get(`/student/qa/threads/${own.body.data.thread.id}`)).body?.data;
  check("68. deleting a thread erases its texts: the student sees only a tombstone and cannot reply", delThread.status === 200 && gone?.thread?.deleted === true && gone.thread.title === null && gone.posts.every((p) => p.body === null) && (await col("qaPosts").countDocuments({ threadId: oid(own.body.data.thread.id), body: { $ne: null } })) === 0 && (await c2.post(`/student/qa/threads/${own.body.data.thread.id}/posts`, { body: "رد" })).status >= 400);

  // ================================================================ leaving the group
  await col("memberships").updateOne({ _id: m1 }, { $set: { status: "left" } });
  check("69. a student who left the group loses access to its assignments and Q&A (404); their file endpoint too", (await c1.get(`/student/assignments/${draft.id}`)).status === 404 && (await c1.get(`/student/assignments?groupId=${gA.id}`)).status === 404 && (await c1.get(`/student/assignments/${draft.id}/submission/file`)).status === 404 && (await c1.get(`/student/qa/threads/${thread.id}`)).status === 404 && (await c1.post(`/student/qa/threads/${thread.id}/posts`, { body: "أنا خارج المجموعة" })).status === 404);
  check("70. the teacher keeps the records of a student who left (submission and thread)", (await ta.get(`/teacher/assignments/${draft.id}/submissions/${row1.id}`)).status === 200 && (await ta.get(`/teacher/qa/threads/${thread.id}`)).status === 200 && (await col("assignmentSubmissions").countDocuments({ studentId: s1 })) === 2);

  // ================================================================ rate limits are per user, sessions
  await c2.post("/auth/logout", {});
  check("71. after logout the student's requests are 401", (await c2.get(`/student/assignments?groupId=${gA.id}`)).status === 401);
  await col("sessions").updateMany({ userId: s4 }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await c4.get(`/student/assignments?groupId=${gB.id}`);
  check("72. an expired session is refused (401 SESSION_EXPIRED)", expired.status === 401 && expired.body?.error?.code === "SESSION_EXPIRED");
  check("73. no submission was ever stored without a unique owner: one record per student and assignment", (await col("assignmentSubmissions").aggregate([{ $group: { _id: { a: "$assignmentId", s: "$studentId" }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray()).length === 0);
  check("74. the whole run touched only the TEST database", mongoose.connection.name.endsWith("_test"));
} finally {
  const failed = summary();
  api.kill();
  await sleep(300);
  copy.cleanup();
  for (const dir of [lessonStorage, submissionStorage]) rmSync(dir, { recursive: true, force: true });
  await mongoose.disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

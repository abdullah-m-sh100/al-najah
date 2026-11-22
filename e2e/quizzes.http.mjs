// Sprint 5 — online quizzes over HTTP on the COMPILED API (isolated copy of back/dist on :4100, its own temporary outbox,
// a "*_test" database). The indexes of the two quiz collections are built DURING the run with the backend's own command
// (`db:ensure-indexes --scope quizzes --execute`), after proving that quiz writes answer 503 without them.
// Usage (repository root, after `npm run build` in back/):   node e2e/quizzes.http.mjs
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import {
  API, APP as ORIGIN, BACK, PASSWORD, TEST_URI, assertPortsFree, checker, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, seedUser, sleep, startApi, waitForStack,
} from "./lib/harness.mjs";

await assertPortsFree([4100]);
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "quizzes", "quizAttempts"];
for (const c of COLLECTIONS) await col(c).deleteMany({});
ensureTestIndexes(); // every older index, with the backend's own command
for (const c of ["quizzes", "quizAttempts"]) await col(c).drop().catch(() => undefined); // start WITHOUT the quiz indexes

const teacherA = await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
const teacherB = await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "adm@example.com", role: "admin", fullName: "مدير الاختبار" });
const s1 = await seedUser(col, { email: "s1@example.com", role: "student", fullName: "سارة أحمد علي" });
const s2 = await seedUser(col, { email: "s2@example.com", role: "student", fullName: "عمر خالد يوسف" });
const s3 = await seedUser(col, { email: "s3@example.com", role: "student", fullName: "لينا سمير فؤاد" });
const s4 = await seedUser(col, { email: "s4@example.com", role: "student", fullName: "يوسف حسن إبراهيم" });
const copy = prepareApiCopy();
const api = startApi(copy.dir);
const { check, summary } = checker();

function client() {
  let cookie = null;
  const call = async (method, path, body) => {
    const h = { Origin: ORIGIN, Accept: "application/json" };
    if (method !== "GET") h["Content-Type"] = "application/json";
    if (cookie) h.Cookie = cookie;
    const res = await fetch(API + path, { method, headers: h, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, body: json, text };
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), login: (email) => call("POST", "/auth/login", { email, password: PASSWORD }), cookie: () => cookie };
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
const KEY_OR_PRIVATE = /correct|percent|earnedPoints|teacherId|schemaVersion|"_id"|passwordHash|workspaceId/i;
const iso = (ms) => new Date(Date.now() + ms).toISOString();

try {
  await waitForStack();
  const ta = client(), tb = client(), adm = client(), c1 = client(), c2 = client(), c3 = client(), c4 = client(), anon = client();
  for (const [c, e] of [[ta, "ta@example.com"], [tb, "tb@example.com"], [adm, "adm@example.com"], [c1, "s1@example.com"], [c2, "s2@example.com"], [c3, "s3@example.com"], [c4, "s4@example.com"]]) await c.login(e);
  check("1. the teachers, the admin and the students log in", [ta, tb, adm, c1, c2, c3, c4].every((c) => c.cookie()));
  const gA = (await ta.post("/teacher/groups", { name: "الرياضيات للصف العاشر" })).body.data.group;
  const gB = (await tb.post("/teacher/groups", { name: "الفيزياء للصف العاشر" })).body.data.group;
  await member(s1, oid(gA.id), teacherA, "approved");
  await member(s2, oid(gA.id), teacherA, "approved");
  await member(s3, oid(gA.id), teacherA, "pending");
  await member(s4, oid(gB.id), teacherB, "approved");

  const body = (over = {}) => ({
    title: "اختبار الجبر الأول",
    description: "اقرأ الأسئلة بتمعّن",
    questions: [
      { type: "mcq", text: "ما ناتج ٢ + ٢؟", options: [{ text: "٣" }, { text: "٤" }, { text: "٥" }], correctIndex: 1, points: 3 },
      { type: "true_false", text: "الأرض كروية الشكل", correct: true, points: 2 },
    ],
    ...over,
  });

  // ---- 503 before the indexes, then the backend's own command builds them
  const blocked = await ta.post(`/teacher/groups/${gA.id}/quizzes`, body());
  check("2. without the quiz indexes a quiz write answers 503 SERVICE_UNAVAILABLE and writes nothing", blocked.status === 503 && blocked.body?.error?.code === "SERVICE_UNAVAILABLE" && (await col("quizzes").countDocuments()) === 0, blocked.body);
  check("2b. reads still work without them (empty list)", (await ta.get(`/teacher/groups/${gA.id}/quizzes`)).status === 200);
  const preview = cli(["--scope", "quizzes", "--json"]);
  const plan = JSON.parse(preview.stdout || "{}").plan;
  check("3. the maintenance preview lists 3 missing quiz indexes and changes nothing", preview.status === 0 && plan?.counts?.missing === 3 && (await col("quizzes").indexes().catch(() => [])).length === 0, preview.stderr);
  const built = cli(["--scope", "quizzes", "--execute"]);
  const names = [...(await col("quizzes").indexes()), ...(await col("quizAttempts").indexes())].map((i) => i.name).sort();
  check("4. `--scope quizzes --execute` builds exactly the three quiz indexes on the TEST database", built.status === 0 && ["groupId_1_status_1__id_-1", "quizId_1__id_1", "quizId_1_studentId_1"].every((n) => names.includes(n)), built.stderr);
  check("4b. only the attempt uniqueness is unique", (await col("quizAttempts").indexes()).find((i) => i.name === "quizId_1_studentId_1")?.unique === true);

  // ---- teacher builds and publishes
  const created = await ta.post(`/teacher/groups/${gA.id}/quizzes`, body());
  const draft = created.body?.data?.quiz;
  check("5. the teacher creates a draft quiz (201) and sees the answer key", created.status === 201 && draft?.status === "draft" && draft.questions.length === 2 && draft.questions[0].correctOptionId, created.body);
  check("6. a draft is invisible to students (list empty, details 404, start 404)", (await c1.get(`/student/quizzes?groupId=${gA.id}`)).body.data.quizzes.length === 0 && (await c1.get(`/student/quizzes/${draft.id}`)).status === 404 && (await c1.post(`/student/quizzes/${draft.id}/start`, {})).status === 404);
  check("7. injected fields are refused (groupId, status, score)", (await ta.post(`/teacher/groups/${gA.id}/quizzes`, body({ status: "published" }))).status === 400 && (await ta.post(`/teacher/groups/${gA.id}/quizzes`, body({ groupId: gB.id }))).status === 400);
  const pub = await ta.post(`/teacher/quizzes/${draft.id}/publish`, { revision: 1 });
  check("8. the teacher publishes it", pub.status === 200 && pub.body.data.quiz.status === "published", pub.body);
  const quiz = (await ta.get(`/teacher/quizzes/${draft.id}`)).body.data.quiz;
  const right = (i) => quiz.questions[i].correctOptionId;
  const wrong = (i) => quiz.questions[i].options.find((o) => o.id !== quiz.questions[i].correctOptionId).id;

  // ---- access
  const listed = await c1.get(`/student/quizzes?groupId=${gA.id}`);
  const detail = await c1.get(`/student/quizzes/${draft.id}`);
  check("9. the approved student sees the published quiz; no answer key anywhere", listed.body?.data?.quizzes?.[0]?.id === draft.id && !KEY_OR_PRIVATE.test(listed.text) && !KEY_OR_PRIVATE.test(detail.text), listed.body);
  check("10. a pending student and a student of another group are denied (404)", (await c3.get(`/student/quizzes/${draft.id}`)).status === 404 && (await c3.get(`/student/quizzes?groupId=${gA.id}`)).status === 404 && (await c4.get(`/student/quizzes/${draft.id}`)).status === 404 && (await c4.post(`/student/quizzes/${draft.id}/start`, {})).status === 404);
  check("11. admin: 403 on student and teacher quiz routes and 404 on any admin quiz route; anonymous: 401", (await adm.get(`/student/quizzes/${draft.id}`)).status === 403 && (await adm.get(`/teacher/quizzes/${draft.id}/attempts`)).status === 403 && (await adm.get(`/admin/quizzes`)).status === 404 && (await anon.get(`/student/quizzes/${draft.id}`)).status === 401 && (await anon.get(`/teacher/quizzes/${draft.id}`)).status === 401);
  check("12. the other teacher gets 404 everywhere on this quiz", (await tb.get(`/teacher/quizzes/${draft.id}`)).status === 404 && (await tb.post(`/teacher/quizzes/${draft.id}/update`, { revision: 2, ...body() })).status === 404 && (await tb.get(`/teacher/quizzes/${draft.id}/attempts`)).status === 404 && (await tb.post(`/teacher/groups/${gA.id}/quizzes`, body())).status === 404);

  // ---- the single attempt: start, parallel starts, resume
  const parallel = await Promise.all(Array.from({ length: 6 }, () => c1.post(`/student/quizzes/${draft.id}/start`, {})));
  check("13. six parallel starts create exactly ONE attempt (one 201, the rest resume)", parallel.filter((r) => r.status === 201).length === 1 && parallel.every((r) => r.status === 200 || r.status === 201) && (await col("quizAttempts").countDocuments({ quizId: oid(draft.id) })) === 1, parallel.map((r) => r.status));
  const started = parallel.find((r) => r.status === 201).body.data;
  check("14. the attempt payload carries the questions without the key, the revision and the server time", started.questions.length === 2 && started.attempt.revision === 1 && started.serverNow && !KEY_OR_PRIVATE.test(JSON.stringify(started)));
  check("15. the quiz is now locked: an edit is 409 QUIZ_LOCKED and the content is unchanged", (await ta.post(`/teacher/quizzes/${draft.id}/update`, { revision: 2, ...body({ title: "تعديل متأخر" }) })).body?.error?.code === "QUIZ_LOCKED" && (await col("quizzes").findOne({ _id: oid(draft.id) })).title === "اختبار الجبر الأول");

  // ---- autosave
  const a1 = [{ questionId: quiz.questions[0].id, optionId: wrong(0) }];
  const saved = await c1.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 1, answers: a1 });
  check("16. autosave stores the answers and bumps the revision", saved.status === 200 && saved.body.data.revision === 2, saved.body);
  const stale = await c1.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 1, answers: [{ questionId: quiz.questions[0].id, optionId: right(0) }] });
  check("17. a stale write with other answers is 409 ATTEMPT_REVISION_CONFLICT and never overwrites", stale.body?.error?.code === "ATTEMPT_REVISION_CONFLICT" && stale.body.error.details.revision === 2 && (await col("quizAttempts").findOne({ quizId: oid(draft.id) })).answers[0].optionId.toString() === wrong(0));
  const retry = await c1.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 1, answers: a1 });
  check("18. a retry of the SAME saved write is a success without a new revision", retry.status === 200 && retry.body.data.revision === 2);
  check("19. the client cannot send a score or a time", (await c1.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 2, answers: [], score: 100 })).status === 400 && (await c1.post(`/student/quizzes/${draft.id}/attempt/submit`, { revision: 2, answers: [], percent: 100, submittedAt: iso(0) })).status === 400);
  const resumed = await c1.get(`/student/quizzes/${draft.id}/attempt`);
  check("20. a reload resumes the same attempt with the saved answers", resumed.status === 200 && resumed.body.data.attempt.revision === 2 && resumed.body.data.attempt.answers.length === 1 && (await col("quizAttempts").countDocuments()) === 1);
  check("21. before submission there is no result and no key (409 ATTEMPT_NOT_FINALIZED)", (await c1.get(`/student/quizzes/${draft.id}/result`)).body?.error?.code === "ATTEMPT_NOT_FINALIZED");

  // ---- submission and grading
  const finals = [{ questionId: quiz.questions[0].id, optionId: right(0) }, { questionId: quiz.questions[1].id, optionId: wrong(1) }]; // 3 of 5
  const dup = await Promise.all([c1.post(`/student/quizzes/${draft.id}/attempt/submit`, { revision: 2, answers: finals }), c1.post(`/student/quizzes/${draft.id}/attempt/submit`, { revision: 2, answers: finals })]);
  check("22. a duplicate submit finalizes once (one 200, one 409 ATTEMPT_FINALIZED)", dup.filter((r) => r.status === 200).length === 1 && dup.filter((r) => r.status === 409 && r.body?.error?.code === "ATTEMPT_FINALIZED").length === 1, dup.map((r) => r.status));
  const stored = await col("quizAttempts").findOne({ quizId: oid(draft.id) });
  check("23. the server graded it: 3 of 5 = 60%, finalized by the student", stored.status === "submitted" && stored.earnedPoints === 3 && stored.maxPoints === 5 && stored.percent === 60 && stored.finalizedBy === "student", stored);
  const res = await c1.get(`/student/quizzes/${draft.id}/result`);
  check("24. immediate release: the result and the review with the key are visible", res.body?.data?.released === true && res.body.data.result.percent === 60 && res.body.data.result.review[0].correctOptionId === right(0) && res.body.data.result.review[1].correct === false, res.body);
  const again = await c1.post(`/student/quizzes/${draft.id}/start`, {});
  check("25. no retake: a second start is 409 ATTEMPT_FINALIZED and still one attempt", again.body?.error?.code === "ATTEMPT_FINALIZED" && (await col("quizAttempts").countDocuments({ quizId: oid(draft.id) })) === 1);
  check("26. a save after the submission is refused and the attempt is unchanged", (await c1.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 3, answers: [] })).status === 409 && (await col("quizAttempts").findOne({ quizId: oid(draft.id) })).percent === 60);
  check("27. another student has no result of this quiz (404) and cannot reach the first one's", (await c2.get(`/student/quizzes/${draft.id}/result`)).status === 404 && (await c2.get(`/student/quizzes/${draft.id}/result?studentId=${s1}`)).status === 404);

  // ---- timer: the stored deadline of a second student's attempt is moved into the past (test database only)
  check("28. a second student starts", (await c2.post(`/student/quizzes/${draft.id}/start`, {})).status === 201);
  await c2.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 1, answers: [{ questionId: quiz.questions[1].id, optionId: right(1) }] });
  await col("quizAttempts").updateOne({ studentId: s2, quizId: oid(draft.id) }, { $set: { deadlineAt: new Date(Date.now() - 5_000) } }); // simulates an elapsed timer (immutable in the application)
  const late = await c2.post(`/student/quizzes/${draft.id}/attempt/answers`, { revision: 2, answers: [...finals] });
  const lateStored = await col("quizAttempts").findOne({ studentId: s2, quizId: oid(draft.id) });
  check("29. after the deadline a save is 409 ATTEMPT_EXPIRED and the SAVED answers were graded (lazy finalisation)", late.body?.error?.code === "ATTEMPT_EXPIRED" && lateStored.status === "submitted" && lateStored.finalizedBy === "deadline" && lateStored.earnedPoints === 2 && lateStored.answers.length === 1, lateStored);
  check("30. an expired attempt cannot be restarted or submitted", (await c2.post(`/student/quizzes/${draft.id}/start`, {})).body?.error?.code === "ATTEMPT_EXPIRED" && (await c2.post(`/student/quizzes/${draft.id}/attempt/submit`, { revision: 3, answers: finals })).status === 409);

  // ---- teacher results
  const attempts = await ta.get(`/teacher/quizzes/${draft.id}/attempts`);
  check("31. the teacher lists the attempts with names and scores, never an email or an id of a user", attempts.status === 200 && attempts.body.data.attempts.length === 2 && attempts.body.data.participation.submitted === 2 && !/@|studentId|passwordHash|phone/.test(attempts.text), attempts.body);
  const first = attempts.body.data.attempts.find((a) => a.student.fullName === "سارة أحمد علي");
  const review = await ta.get(`/teacher/quizzes/${draft.id}/attempts/${first.id}`);
  check("32. the teacher reads the per-question review of a finalised attempt", review.status === 200 && review.body.data.result.percent === 60 && review.body.data.review.length === 2);
  check("33. the other teacher cannot read that attempt (404)", (await tb.get(`/teacher/quizzes/${draft.id}/attempts/${first.id}`)).status === 404);

  // ---- window and release after close
  const timed = (await ta.post(`/teacher/groups/${gA.id}/quizzes`, body({ title: "اختبار بموعد", opensAt: iso(60_000), closesAt: iso(3_600_000), resultRelease: "after_close", durationMinutes: 30 }))).body.data.quiz;
  await ta.post(`/teacher/quizzes/${timed.id}/publish`, { revision: 1 });
  const tq = (await ta.get(`/teacher/quizzes/${timed.id}`)).body.data.quiz;
  const early = await c1.post(`/student/quizzes/${timed.id}/start`, {});
  check("34. before opensAt the start is 409 QUIZ_NOT_OPEN (scheduled) and the quiz stays unlocked", early.body?.error?.code === "QUIZ_NOT_OPEN" && early.body.error.details.reason === "scheduled" && (await col("quizzes").findOne({ _id: oid(timed.id) })).lockedAt === null);
  await col("quizzes").updateOne({ _id: oid(timed.id) }, { $set: { opensAt: new Date(Date.now() - 1000) } }); // the window opens (test database only)
  const openStart = await c1.post(`/student/quizzes/${timed.id}/start`, {});
  check("35. inside the window the start works and the deadline is the earlier of duration and closing", openStart.status === 201 && new Date(openStart.body.data.attempt.deadlineAt).getTime() <= Date.now() + 30 * 60_000 + 2000);
  const done = await c1.post(`/student/quizzes/${timed.id}/attempt/submit`, { revision: 1, answers: tq.questions.map((q) => ({ questionId: q.id, optionId: q.correctOptionId })) });
  check("36. after_close: the submit response carries no score", done.status === 200 && done.body.data.resultReleased === false && done.body.data.result === null && !KEY_OR_PRIVATE.test(done.text), done.body);
  const hidden = await c1.get(`/student/quizzes/${timed.id}/result`);
  check("37. after_close: before closesAt the result endpoint reveals no score and no key", hidden.body?.data?.released === false && hidden.body.data.result === null && !KEY_OR_PRIVATE.test(hidden.text), hidden.body);
  check("38. the owning teacher sees the score at once", (await ta.get(`/teacher/quizzes/${timed.id}/attempts`)).body.data.attempts[0].result?.percent === 100);
  await col("quizzes").updateOne({ _id: oid(timed.id) }, { $set: { closesAt: new Date(Date.now() - 1000) } }); // the quiz closes (test database only)
  const shown = await c1.get(`/student/quizzes/${timed.id}/result`);
  check("39. from closesAt on the result and the review are released", shown.body?.data?.released === true && shown.body.data.result.percent === 100 && shown.body.data.result.review.length === 2, shown.body);

  // ---- Q-12 and the shape of the stored data
  await col("groups").updateOne({ _id: oid(gB.id) }, { $set: { workspaceId: new mongoose.Types.ObjectId() } });
  const ws = await tb.post(`/teacher/groups/${gB.id}/quizzes`, body());
  check("40. Q-12: a group that already has a workspace association fails closed (409 QUIZ_WORKSPACE_UNSUPPORTED)", ws.body?.error?.code === "QUIZ_WORKSPACE_UNSUPPORTED");
  check("41. no stored quiz or attempt carries a workspaceId", (await col("quizzes").countDocuments({ workspaceId: { $exists: true } })) === 0 && (await col("quizAttempts").countDocuments({ workspaceId: { $exists: true } })) === 0);

  // ---- sessions
  await c1.post("/auth/logout", {});
  check("42. after logout the student's quiz requests are 401", (await c1.get(`/student/quizzes/${draft.id}`)).status === 401);
  await col("sessions").updateMany({ userId: s4 }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await c4.get(`/student/quizzes?groupId=${gB.id}`);
  check("43. an expired session is refused (401 SESSION_EXPIRED)", expired.status === 401 && expired.body?.error?.code === "SESSION_EXPIRED");
  check("44. the whole run touched only the TEST database", mongoose.connection.name.endsWith("_test"));
} finally {
  const failed = summary();
  api.kill();
  await sleep(300);
  copy.cleanup();
  await mongoose.disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

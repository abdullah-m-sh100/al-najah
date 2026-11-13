// Sprint 3 — student registration & memberships over HTTP on the COMPILED API (isolated copy of back/dist on :4100,
// its own temporary outbox, a "*_test" database). Usage (from the repository root, after `npm run build` in back/):
//   node e2e/student-membership.http.mjs
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import {
  API, APP as ORIGIN, BACK, PASSWORD, TEST_URI, assertPortsFree, connectTestDatabase, latestToken as tokenIn, mongoose, prepareApiCopy, readOutbox, seedUser, sleep, startApi, waitForStack,
} from "./lib/harness.mjs";

await assertPortsFree([4100]);
const col = await connectTestDatabase();
for (const c of ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups"]) await col(c).deleteMany({});
for (const c of ["memberships", "studentProfiles"]) await col(c).drop().catch(() => undefined); // start WITHOUT the student indexes
await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "adm@example.com", role: "admin", fullName: "مدير الاختبار" });
const copy = prepareApiCopy();
const OUTBOX = copy.outbox;
const api = startApi(copy.dir, { STUDENT_REGISTRATION_ENABLED: "true" });

const results = [];
const check = (name, pass, detail) => {
  results.push(Boolean(pass));
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 400)}`);
};
function client() {
  let cookie = null;
  const call = async (method, path, body) => {
    const headers = { Origin: ORIGIN, Accept: "application/json" };
    if (method !== "GET") headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(API + path, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, body: json, headers: res.headers };
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), login: (email) => call("POST", "/auth/login", { email, password: PASSWORD }) };
}
const outbox = () => readOutbox(OUTBOX);
const latestToken = (to) => tokenIn(OUTBOX, to);
const SECRET = /passwordHash|tokenHash|teacherId|studentId|schemaVersion|"_id"|\$argon2|statusChangedBy|history|\+2010/;

try {
  await waitForStack();
  const anon = client();
  const ta = client(), tb = client(), adm = client();
  check("teachers and admin log in", (await ta.login("ta@example.com")).status === 200 && (await tb.login("tb@example.com")).status === 200 && (await adm.login("adm@example.com")).status === 200);
  const g1 = (await ta.post("/teacher/groups", { name: "الرياضيات للصف العاشر" })).body?.data?.group;
  const g2 = (await ta.post("/teacher/groups", { name: "الفيزياء للصف العاشر" })).body?.data?.group;
  check("teacher A creates two groups (201)", g1?.code && g2?.code);

  // ---- gate and age policy
  const st = await anon.get("/auth/student/registration-status");
  check("registration-status: enabled, adult only", st.status === 200 && st.body.data.enabled === true && JSON.stringify(st.body.data.allowedAgeCategories) === '["adult"]');
  for (const ageCategory of ["minor_13_17", "under_13"]) {
    const r = await anon.post("/auth/student/register", { email: `${ageCategory}@example.com`, ageCategory });
    check(`register ${ageCategory} → 403 age_not_supported`, r.status === 403 && r.body.error.details.reason === "age_not_supported", r.body);
  }
  check("minor attempts wrote nothing and sent nothing", (await col("pendingRegistrations").countDocuments()) === 0 && outbox().length === 0);
  const inj = await anon.post("/auth/student/register", { email: "x@example.com", ageCategory: "adult", guardianConsent: true });
  check("guardian consent field → 400 unrecognized_key", inj.status === 400 && inj.body.error.details[0].code === "unrecognized_key");

  // ---- adult registration
  const reg = await anon.post("/auth/student/register", { email: "sara@example.com", ageCategory: "adult" });
  check("adult register → 202 generic", reg.status === 202 && reg.body.data.accepted === true);
  await sleep(300);
  const token = latestToken("sara@example.com");
  const vmail = outbox().find((m) => m.kind === "verification");
  check("verification email in the ISOLATED outbox, student wording", token && /حساب طالب/.test(vmail?.text ?? ""), vmail?.subject);
  const ver = await anon.post("/auth/verify-email", { token });
  check("verify-email → role student", ver.status === 200 && ver.body.data.role === "student", ver.body);
  const body = { token, ageCategory: "adult", fullName: "سارة أحمد علي", password: PASSWORD, groupCode: g1.code };
  const unavailable = await anon.post("/auth/student/complete-registration", body);
  check("completion before the student indexes exist → 503, nothing written", unavailable.status === 503 && (await col("users").countDocuments({ role: "student" })) === 0, unavailable.body);

  const cli = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/ensure-indexes.ts", "--scope", "memberships", "--execute"], {
    cwd: BACK,
    encoding: "utf8",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: join(copy.dir, "no-such-env-file"), MONGODB_URI: TEST_URI, NODE_ENV: "development" },
  });
  check("db:ensure-indexes --scope memberships --execute on alnajah_test creates the 4 indexes", cli.status === 0 && /Created: .*memberships\.groupId_1_studentId_1/.test(cli.stdout) && /studentProfiles\.userId_1/.test(cli.stdout), cli.stdout + cli.stderr);

  const bad = await anon.post("/auth/student/complete-registration", { ...body, groupCode: "ZZZZZZZZ" });
  const bad2 = await anon.post("/auth/student/complete-registration", { ...body, groupCode: "abc" });
  check("invalid group codes → identical 400 INVALID_GROUP_CODE", bad.status === 400 && JSON.stringify(bad.body) === JSON.stringify(bad2.body) && bad.body.error.code === "INVALID_GROUP_CODE");
  const done = await anon.post("/auth/student/complete-registration", { ...body, groupCode: g1.code.slice(0, 4).toLowerCase() + "-" + g1.code.slice(4) });
  check("completion → 201, approved student account, ONE pending membership, no cookie", done.status === 201 && done.body.data.membershipStatus === "pending" && done.body.data.user.role === "student" && !done.headers.get("set-cookie"), done.body);
  check("no secret in the completion response", !SECRET.test(JSON.stringify(done.body)) && !JSON.stringify(done.body).includes(g1.code));
  check("replayed link → 400 VERIFICATION_TOKEN_INVALID", (await anon.post("/auth/student/complete-registration", body)).body.error.code === "VERIFICATION_TOKEN_INVALID");

  // ---- student and teacher views
  const sara = client();
  check("student logs in", (await sara.login("sara@example.com")).status === 200);
  const mine = await sara.get("/student/memberships");
  check("student sees one pending membership with the group name only", mine.status === 200 && mine.body.data.memberships.length === 1 && mine.body.data.memberships[0].status === "pending" && mine.body.data.memberships[0].group.name === g1.name && !SECRET.test(JSON.stringify(mine.body)));
  const mid = mine.body.data.memberships[0].id;
  const q = await ta.get(`/teacher/groups/${g1.id}/memberships`);
  check("teacher queue: name + masked email only", q.status === 200 && q.body.data.memberships[0].student.maskedEmail === "s***@example.com" && !JSON.stringify(q.body).includes("sara@example.com") && !SECRET.test(JSON.stringify(q.body)));
  const qb = await tb.get(`/teacher/groups/${g1.id}/memberships`);
  check("another teacher → 404 for the queue and for a decision", qb.status === 404 && (await tb.post(`/teacher/memberships/${mid}/approve`)).status === 404);
  check("admin → 403 on teacher and student APIs", (await adm.get(`/teacher/groups/${g1.id}/memberships`)).status === 403 && (await adm.get("/student/memberships")).status === 403);
  check("student → 403 on the teacher API", (await sara.post(`/teacher/memberships/${mid}/approve`)).status === 403);
  check("anonymous → 401", (await anon.get("/student/memberships")).status === 401);

  // ---- approve (+ email), double approve, join a second group
  const [a1, a2] = await Promise.all([ta.post(`/teacher/memberships/${mid}/approve`), ta.post(`/teacher/memberships/${mid}/approve`)]);
  check("concurrent approvals → one 200 and one 409", [a1.status, a2.status].sort().join() === "200,409");
  await sleep(300);
  const decisions = () => outbox().filter((m) => m.kind === "membership_decision");
  check("exactly one approval email, to the stored address, Arabic, no secret", decisions().length === 1 && decisions()[0].to === "sara@example.com" && decisions()[0].decision === "approved" && /وافق/.test(decisions()[0].text) && !/token|\+20|[0-9a-f]{24}/i.test(decisions()[0].text));
  check("teacher queue reports capacity { approved: 1, max: 200 }", JSON.stringify((await ta.get(`/teacher/groups/${g1.id}/memberships`)).body.data.capacity) === '{"approved":1,"max":200}');
  check("student now approved in group 1", (await sara.get("/student/memberships?status=approved")).body.data.memberships[0]?.id === mid);
  const j2 = await sara.post("/student/memberships", { groupCode: g2.code });
  check("join group 2 → 201 pending; group 1 unchanged", j2.status === 201 && j2.body.data.membership.status === "pending");
  const j2again = await sara.post("/student/memberships", { groupCode: g2.code });
  check("repeat join → 200 existing, still one document", j2again.status === 200 && j2again.body.data.outcome === "existing" && (await col("memberships").countDocuments({ groupId: new mongoose.Types.ObjectId(g2.id) })) === 1);

  // ---- reject with reason (+ email), too-early re-request
  const m2 = j2.body.data.membership.id;
  const rj = await ta.post(`/teacher/memberships/${m2}/reject`, { reason: "المجموعة مكتملة حاليًا" });
  check("reject with an Arabic reason → 200", rj.status === 200 && rj.body.data.membership.rejectionReason === "المجموعة مكتملة حاليًا");
  await sleep(300);
  check("one rejection email carrying the stored reason", decisions().length === 2 && decisions()[1].decision === "rejected" && decisions()[1].text.includes("المجموعة مكتملة حاليًا"));
  const early = await sara.post("/student/memberships", { groupCode: g2.code });
  check("re-request before 24 h → 409 MEMBERSHIP_REAPPLICATION_TOO_EARLY", early.status === 409 && early.body.error.code === "MEMBERSHIP_REAPPLICATION_TOO_EARLY" && early.body.error.details.retryAfterSeconds > 86_000);
  check("no email for the rejected re-request or the 409s", decisions().length === 2);

  // ---- leave, teacher removal
  const lv = await sara.post(`/student/memberships/${mid}/leave`);
  check("student leaves group 1 → removed by student", lv.status === 200 && lv.body.data.membership.removedBy === "student");
  check("leaving again → 409", (await sara.post(`/student/memberships/${mid}/leave`)).status === 409);
  // A second adult student, approved then removed by the teacher.
  await anon.post("/auth/student/register", { email: "omar@example.com", ageCategory: "adult" });
  await sleep(300);
  const t2 = latestToken("omar@example.com");
  const c2 = await anon.post("/auth/student/complete-registration", { token: t2, ageCategory: "adult", fullName: "عمر خالد يوسف", password: PASSWORD, phone: "+201112223334", groupCode: g1.code });
  check("second student registers with an optional phone", c2.status === 201 && c2.body.data.user.phone === "+201112223334");
  const omar = client();
  await omar.login("omar@example.com");
  const om = c2.body.data.membership.id;
  await ta.post(`/teacher/memberships/${om}/approve`);
  const queueApproved = await ta.get(`/teacher/groups/${g1.id}/memberships?status=approved`);
  check("the teacher never sees the student's phone", !JSON.stringify(queueApproved.body).includes("+20111"));
  check("teacher removes the approved student → removed by teacher", (await ta.post(`/teacher/memberships/${om}/remove`)).body.data.membership.removedBy === "teacher");
  check("rejoin after teacher removal → 409 MEMBERSHIP_REJOIN_NOT_ALLOWED", (await omar.post("/student/memberships", { groupCode: g1.code })).body.error.code === "MEMBERSHIP_REJOIN_NOT_ALLOWED");
  check("student isolation: omar cannot leave sara's membership (404)", (await omar.post(`/student/memberships/${m2}/leave`)).status === 404);

  // ---- code-attempt budget per account
  let last;
  for (let i = 0; i < 11; i++) last = await omar.post("/student/memberships", { groupCode: "ZZZZZZZZ" });
  check("11th failed code within the hour → 429 RATE_LIMITED", last.status === 429 && last.headers.get("retry-after"));

  // ---- regressions
  check("Sprint 1 /auth/me for a teacher unchanged (teacherProfile present)", (await ta.get("/auth/me")).body.data.user.teacherProfile?.subjects?.length === 1);
  check("Sprint 2 admin API still answers", (await adm.get("/admin/teachers")).status === 200);
  check("teacher groups list still answers", (await ta.get("/teacher/groups")).body.data.pagination.total === 2);
  check("outbox is the isolated copy's own temporary folder (never back/.local-mail)", outbox().length >= 4 && !OUTBOX.startsWith(BACK));
} finally {
  api.kill();
  await sleep(300);
  for (const c of ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles"]) await col(c).deleteMany({});
  await mongoose.disconnect();
  copy.cleanup();
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);

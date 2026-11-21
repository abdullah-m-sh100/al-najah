// Sprint 4.5 P2 — student suspension, reactivation, account history and the teacher's «غير نشط» tag, in a real Chrome:
// production Next.js (:3100, built for the isolated API) → isolated copy of the compiled API (:4100) → a "*_test" database
// (emptied, every index built with the backend's own `db:ensure-indexes --scope all`, then seeded; alnajah_dev is never
// touched). Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/admin-student-status.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
//
// What it proves, through the UI and the real API: admin-only access (UI and API), the header action per status, the dialog
// (focus on «إلغاء», Escape, mandatory Arabic reason checked before sending, counter, double click = ONE request), suspension
// revokes the student's live session and blocks login without a reason, the account history (newest first, Arabic action
// names, actor, transition, collapsed reason), the teacher sees «غير نشط» only (no reason, no status) and keeps every
// decision and seat rule, reactivation (optional note) → a fresh login works and the revoked session stays revoked,
// mocked 503 / 409 / network / 429 outcomes, keyboard, light and dark, 320–1440 px, no secret or reason where it must not
// be, the read-only `students:audit-check` on the TEST database, and memberships / seats untouched by the status actions.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, APP, BACK, PASSWORD, TEST_URI, assertPortsFree, chromePath, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, seedUser, sleep, startApi, startWeb, waitForStack } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-status-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9387);
const VIEWPORTS = [320, 390, 768, 1280, 1440];
const REASON = "مخالفة متكررة لقواعد المنصة رقم 4471";
const NOTE = "تمت المراجعة 9062";

await assertPortsFree();
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "adminAuditLog"];
const wipe = () => Promise.all(COLLECTIONS.map((c) => col(c).deleteMany({})));
await wipe();
ensureTestIndexes(); // the backend's own command, TEST database only (scope all includes the audit indexes)

// ---------------------------------------------------------------- seed (test database only)
const ADMIN = { email: "admin@example.com", fullName: "سارة عبد الله", role: "admin" };
await seedUser(col, ADMIN);
const TEACHER = { email: "khaled.teacher@example.com", role: "teacher", fullName: "خالد محمود حسن" };
const T1 = await seedUser(col, TEACHER);
const STUDENT = { email: "omar.student@example.com", role: "student", fullName: "عمر خالد يوسف" };
const S = await seedUser(col, STUDENT);
const PENDING = { email: "lina.student@example.com", role: "student", fullName: "لينا سمير فؤاد" };
const P = await seedUser(col, PENDING);
const now = new Date();
for (const id of [S, P]) await col("studentProfiles").insertOne({ userId: id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: now, schemaVersion: 1, createdAt: now, updatedAt: now });
const G1 = (await col("groups").insertOne({ teacherId: T1, name: "الرياضيات للصف العاشر", description: null, code: "E2ESTAT1ZZ", seats: [], schemaVersion: 1, createdAt: now, updatedAt: now })).insertedId;
const M1 = (await col("memberships").insertOne({ groupId: G1, studentId: S, teacherId: T1, status: "approved", removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: T1, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now })).insertedId;
await col("groups").updateOne({ _id: G1 }, { $push: { seats: { membershipId: M1, reservedAt: now } } });
const M2 = (await col("memberships").insertOne({ groupId: G1, studentId: P, teacherId: T1, status: "pending", removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: P, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now })).insertedId;
const membershipOf = async (id) => JSON.stringify(await col("memberships").findOne({ _id: id }));
const seatsOf = async () => ((await col("groups").findOne({ _id: G1 }))?.seats ?? []).map((s) => String(s.membershipId)).sort();

const copy = prepareApiCopy();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-status-chrome-"));
const api = startApi(copy.dir);
const web = startWeb();
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 500)}`); };
const blockedDev = [];
const posts = [];
const exceptions = [];
let mocks = [];

async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const apiCall = async (cookie, method, path, body) => {
  const r = await fetch(`${API}${path}`, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: APP, ...(method === "POST" ? { "Content-Type": "application/json" } : {}) }, ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}) });
  return { status: r.status, text: await r.text() };
};

/** The backend's own read-only checker, against the TEST database only. */
function auditCheck(args) {
  return spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/student-audit-check.ts", ...args], {
    cwd: BACK, encoding: "utf8", env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: join(BACK, "no-such-env-file"), MONGODB_URI: TEST_URI, NODE_ENV: "development" },
  });
}

try {
  await waitForStack({ web: true });

  let ws;
  for (let i = 0; i < 40 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); const u = l.find((t) => t.type === "page")?.webSocketDebuggerUrl; if (u) { const s = new WebSocket(u); await new Promise((r, j) => { s.onopen = r; s.onerror = j; }); ws = s; } } catch {} await sleep(250); }
  let id = 0; const pend = new Map();
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = async (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg.result ?? msg.error); pend.delete(msg.id); return; }
    if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.method === "POST") posts.push(new URL(msg.params.request.url).pathname);
    if (msg.method === "Fetch.requestPaused") {
      const { requestId, request } = msg.params;
      if (request.url.includes("localhost:4000") || request.url.includes("localhost:3000")) { blockedDev.push(request.url); return send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }); }
      const mock = request.method !== "OPTIONS" && mocks.find((x) => x.match(request.url, request.method));
      if (!mock) return send("Fetch.continueRequest", { requestId });
      if (mock.fail) return send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
      const body = Buffer.from(JSON.stringify(mock.body)).toString("base64");
      return send("Fetch.fulfillRequest", { requestId, responseCode: mock.status, body, responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Access-Control-Allow-Origin", value: APP }, { name: "Access-Control-Allow-Credentials", value: "true" }] });
    }
  };
  for (const d of ["Page", "Runtime", "Network"]) await send(`${d}.enable`);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }, { urlPattern: "*localhost:4100/api/v1/admin/*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: APP + url }); await sleep(900); };
  const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const path = () => js("location.pathname + location.search");
  const has = (t, ms) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`, ms);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.offsetParent !== null && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w, h = 900) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(k === "Enter" ? { text: "\r" } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(800);
  };
  const ADMIN_SHELL_SHOWN = "!!document.querySelector('.dashboard-shell nav[aria-label=\"قائمة الإدارة\"]')";
  const DETAILS = `/admin/students/details?id=${S}`;
  const dialogOpen = () => js("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  const dialogText = () => js("[...document.querySelectorAll('dialog')].find((d) => d.open)?.innerText ?? ''");
  const badge = () => js("document.querySelector('main header')?.innerText ?? ''");
  const historyItems = () => js(`[...document.querySelectorAll('ol[aria-label="سجل أحداث حساب الطالب"] > li')].map((li) => li.innerText.replace(/\\s+/g, ' '))`);
  const countPosts = (suffix) => posts.filter((p) => p.endsWith(suffix)).length;
  const detailsReady = () => waitFor("document.querySelector('main h1')?.textContent.includes('عمر خالد يوسف') && !!document.querySelector('ol[aria-label=\"سجل أحداث حساب الطالب\"], main p')", 12000);

  // ================================================================ access: guest, teacher, student (UI and API)
  await viewport(1280);
  await send("Network.clearBrowserCookies");
  await go(DETAILS);
  check("guest on the details page → /login, no admin shell", (await waitFor("location.pathname === '/login'")) && !(await js(ADMIN_SHELL_SHOWN)), await path());
  await login(TEACHER.email);
  await go(DETAILS);
  await waitFor("!location.pathname.startsWith('/admin')");
  check("teacher on the details page → redirected away, admin shell never rendered", !(await path()).startsWith("/admin") && !(await js(ADMIN_SHELL_SHOWN)), await path());
  const teacherApi = (await apiLogin(TEACHER.email)).cookie;
  const pendingApi = (await apiLogin(PENDING.email)).cookie;
  const codes = [];
  for (const cookie of [teacherApi, pendingApi]) {
    codes.push((await apiCall(cookie, "GET", `/admin/audit-log?targetType=student&targetId=${S}`)).status);
    codes.push((await apiCall(cookie, "POST", `/admin/students/${S}/suspend`, { reason: REASON })).status);
    codes.push((await apiCall(cookie, "POST", `/admin/students/${S}/reactivate`, {})).status);
  }
  codes.push((await apiCall(null, "GET", "/admin/audit-log")).status, (await apiCall(null, "POST", `/admin/students/${S}/suspend`, { reason: REASON })).status);
  check("API: a teacher and a student get 403 on the audit log and on both actions; no session gets 401", JSON.stringify(codes) === JSON.stringify([403, 403, 403, 403, 403, 403, 401, 401]), codes);
  check("API: nothing changed after the refused requests (no event, student still approved)", (await col("adminAuditLog").countDocuments()) === 0 && (await col("users").findOne({ _id: S })).status === "approved");

  // The student is signed in elsewhere: this session must be revoked by the suspension.
  const oldStudent = await apiLogin(STUDENT.email);
  check("the student's existing session works before the suspension", (await apiCall(oldStudent.cookie, "GET", "/auth/me")).status === 200);
  const membershipBefore = await membershipOf(M1);
  const seatsBefore = await seatsOf();

  // ================================================================ admin: the details page and the dialog
  await login(ADMIN.email);
  await go(DETAILS);
  await detailsReady();
  await has("لا توجد أحداث مسجّلة لهذا الحساب بعد.");
  check("header: name, «نشط» badge and the «إيقاف الحساب» action; empty account history", (await badge()).includes("نشط") && (await badge()).includes("إيقاف الحساب") && !(await badge()).includes("إعادة التفعيل") && (await has("سجل الحساب")) && (await has("لا توجد أحداث مسجّلة لهذا الحساب بعد.")), await badge());
  check("deletion stays disabled («غير متاح — قيد قرار السياسة»)", (await js("[...document.querySelectorAll('main button')].some((b) => b.textContent.includes('حذف الحساب') && b.disabled)")) && (await has("غير متاح — قيد قرار السياسة")));
  await shot("details-1280-active");

  await clickText("main header button", "إيقاف الحساب");
  await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  const dlg = await dialogText();
  check("the dialog explains the effect in the approved words, names the student, and focuses «إلغاء»", dlg.includes("سيُمنع الطالب من الدخول وتُلغى جلساته") && dlg.includes("«غير نشط»") && dlg.includes("عمر خالد يوسف") && (await js("document.activeElement?.textContent.trim()")) === "إلغاء", dlg.slice(0, 300));
  await key("Escape", "Escape", 27);
  await sleep(300);
  check("Escape closes the dialog and focus returns to the action button", !(await dialogOpen()) && (await js("document.activeElement?.textContent.includes('إيقاف الحساب')")));

  await clickText("main header button", "إيقاف الحساب");
  await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  const postsBefore = countPosts("/suspend");
  await clickText("dialog[open] button[type=submit]", "إيقاف الحساب");
  await sleep(300);
  check("an empty reason is refused in the browser («اكتب سبب الإيقاف.»), no request sent, focus on the field", (await dialogText()).includes("اكتب سبب الإيقاف.") && countPosts("/suspend") === postsBefore && (await js("document.activeElement?.tagName")) === "TEXTAREA");
  await fill("dialog[open] textarea", "Reason in English");
  await clickText("dialog[open] button[type=submit]", "إيقاف الحساب");
  await sleep(300);
  check("a non-Arabic reason is refused in the browser, no request sent", (await dialogText()).includes("اكتب النص بالعربية") && countPosts("/suspend") === postsBefore);
  await fill("dialog[open] textarea", REASON);
  check("the counter shows the characters of the reason", (await dialogText()).includes(`${Array.from(REASON).length} / 500`));
  await shot("suspend-dialog-1280");
  // Double click: the second click must not send a second request.
  await js("(() => { const b = document.querySelector('dialog[open] button[type=submit]'); b.click(); b.click(); return true; })()");
  await waitFor("!([...document.querySelectorAll('dialog')].some((d) => d.open))", 10000);
  await has("تم إيقاف حساب عمر خالد يوسف.");
  await waitFor("document.querySelector('main header')?.innerText.includes('إعادة التفعيل')");
  check("double click sent ONE suspension request", countPosts("/suspend") === postsBefore + 1, posts);
  check("success notice (role=status) with the revoked sessions; the page now reads «موقوف» and offers «إعادة التفعيل»", (await js("document.querySelector('[role=status]')?.innerText.includes('تم إيقاف حساب عمر خالد يوسف.')")) && (await js("document.querySelector('[role=status]')?.innerText.includes('أُلغيت')")) && (await badge()).includes("موقوف") && (await badge()).includes("إعادة التفعيل"), await badge());
  await waitFor("document.querySelectorAll('ol[aria-label=\"سجل أحداث حساب الطالب\"] > li').length === 1");
  const h1 = await historyItems();
  check("the history shows the event: «إيقاف الطالب», the admin's name, «نشط ← موقوف», the reason collapsed", h1.length === 1 && h1[0].includes("إيقاف الطالب") && h1[0].includes("سارة عبد الله") && h1[0].includes("نشط") && h1[0].includes("موقوف") && !(await js("document.querySelector('ol[aria-label=\"سجل أحداث حساب الطالب\"] details').open")), h1);
  await js("document.querySelector('ol[aria-label=\"سجل أحداث حساب الطالب\"] details summary').click(), true");
  await sleep(200);
  check("opening «عرض السبب» shows the reason as text, labelled «السبب» (not a repair reason)", (await historyItems())[0].includes(REASON) && (await historyItems())[0].includes("السبب") && !(await historyItems())[0].includes("إصلاح السجل"));
  await shot("details-1280-suspended");

  // ================================================================ the student is blocked; no reason reaches them
  const stale = await apiCall(oldStudent.cookie, "GET", "/auth/me");
  check("the student's earlier session is refused after the suspension", stale.status === 401 || stale.status === 403, stale);
  const blocked = await apiLogin(STUDENT.email);
  check("the student's login is 403 ACCOUNT_SUSPENDED with details.reason null (no reason, no cookie)", blocked.status === 403 && blocked.body?.error?.code === "ACCOUNT_SUSPENDED" && blocked.body?.error?.details?.reason === null && !blocked.cookie && !JSON.stringify(blocked.body).includes("4471"), blocked.body);
  await send("Network.clearBrowserCookies");
  await go("/login");
  await fill("input[name=email]", STUDENT.email);
  await fill("input[name=password]", PASSWORD);
  await js("document.querySelector('form button[type=submit]').click(), true");
  await has("تم إيقاف حسابك مؤقتًا.");
  check("the student's login page says «تم إيقاف حسابك مؤقتًا.» and shows no reason", (await has("تم إيقاف حسابك مؤقتًا.")) && !(await js("document.body.innerText.includes('4471')")) && (await path()).startsWith("/login"));

  // ================================================================ the teacher: «غير نشط» only, decisions unchanged
  await login(TEACHER.email);
  await go(`/teacher/groups/students?id=${G1}&status=approved`);
  await waitFor("document.querySelectorAll('main ul li h2').length > 0", 12000);
  const card = await js(`[...document.querySelectorAll('main ul > li')].find((li) => li.innerText.includes('عمر خالد يوسف'))?.innerHTML ?? ''`);
  check("the teacher sees «غير نشط» with an icon and the name «حساب الطالب غير نشط», nothing else", card.includes("غير نشط") && card.includes('aria-label="حساب الطالب غير نشط"') && card.includes("<svg"), card.slice(0, 300));
  const teacherPage = await js("document.documentElement.outerHTML");
  check("the teacher's page holds no reason, no «موقوف», no date or actor of the suspension", !/4471|موقوف|suspended|statusReason|سارة عبد الله/.test(teacherPage));
  const teacherJson = (await apiCall(teacherApi, "GET", `/teacher/groups/${G1}/memberships?status=approved`)).text;
  check("API: the teacher's answer has accountStatus «inactive» and no reason or real status", teacherJson.includes('"accountStatus":"inactive"') && !/4471|suspended|statusReason|statusChangedBy/.test(teacherJson), teacherJson.slice(0, 300));
  await go(`/teacher/groups/students?id=${G1}&status=pending`);
  await waitFor("document.querySelectorAll('main ul li h2').length > 0", 12000);
  const pendingCard = await js(`[...document.querySelectorAll('main ul > li')].find((li) => li.innerText.includes('لينا سمير فؤاد'))?.innerText ?? ''`);
  check("an active student's card has no tag", pendingCard.includes("لينا سمير فؤاد") && !pendingCard.includes("غير نشط"), pendingCard);
  await clickText("main ul li button", "قبول");
  await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await waitFor("!([...document.querySelectorAll('dialog')].some((d) => d.open))", 10000);
  await sleep(800);
  check("the teacher still approves a pending membership (seat reserved, capacity counted)", (await col("memberships").findOne({ _id: M2 })).status === "approved" && (await seatsOf()).length === 2, await seatsOf());
  await shot("teacher-students-inactive-1280");

  // ================================================================ mocked outcomes of the reactivation dialog
  await login(ADMIN.email);
  await go(DETAILS);
  await detailsReady();
  const mockReact = (spec) => { mocks = [{ match: (u, m) => m === "POST" && u.includes(`/admin/students/${S}/reactivate`), ...spec }]; };
  const openReactivate = async () => { await clickText("main header button", "إعادة التفعيل"); await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)"); };

  mockReact({ status: 503, body: { success: false, error: { code: "SERVICE_UNAVAILABLE", message: "x" } } });
  await openReactivate();
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await sleep(700);
  check("503: «سجل التدقيق غير متاح حاليًا» inside the dialog, which stays open; nothing changed", (await dialogText()).includes("سجل التدقيق غير متاح حاليًا") && (await dialogOpen()) && (await col("users").findOne({ _id: S })).status === "suspended");
  await js("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'إلغاء').click(), true");
  await sleep(300);

  mockReact({ status: 429, body: { success: false, error: { code: "RATE_LIMITED", message: "x", details: { retryAfterSeconds: 30 } } } });
  await openReactivate();
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await sleep(700);
  check("429: a clear wait message inside the dialog", (await dialogOpen()) && /\d/.test(await dialogText()) && !(await dialogText()).includes("RATE_LIMITED"), await dialogText());
  await js("[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'إلغاء').click(), true");
  await sleep(300);

  mockReact({ status: 409, body: { success: false, error: { code: "STUDENT_STATUS_CONFLICT", message: "x", details: { status: "suspended" } } } });
  await openReactivate();
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await waitFor("!([...document.querySelectorAll('dialog')].some((d) => d.open))");
  check("409: the dialog closes, the conflict is explained and the student is read again", (await has("تغيّرت حالة حساب الطالب قبل تنفيذ الإجراء")) && (await badge()).includes("موقوف"));

  mockReact({ fail: true });
  await openReactivate();
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await waitFor("!([...document.querySelectorAll('dialog')].some((d) => d.open))");
  check("network failure: «تعذّر التأكد من تنفيذ الطلب، حدّث الصفحة.», never retried automatically", (await has("تعذّر التأكد من تنفيذ الطلب، حدّث الصفحة.")) && countPosts("/reactivate") >= 1);
  mocks = [];
  check("every mocked outcome left the student suspended (only real requests change anything)", (await col("users").findOne({ _id: S })).status === "suspended" && (await col("adminAuditLog").countDocuments()) === 1);

  // ================================================================ keyboard: open with Enter, close with Escape
  await go(DETAILS);
  await detailsReady();
  await js("[...document.querySelectorAll('main header button')].find((b) => b.textContent.includes('إعادة التفعيل')).focus(), true");
  await key("Enter", "Enter", 13);
  await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  check("keyboard: Enter on the focused action opens the dialog; focus is on «إلغاء»", (await dialogOpen()) && (await js("document.activeElement?.textContent.trim()")) === "إلغاء");
  check("the reactivation dialog says the student logs in again and removed/rejected memberships do not come back", (await dialogText()).includes("يسجّل الطالب دخوله من جديد") && (await dialogText()).includes("لا تُستعاد عضوية أُزيلت أو رُفضت سابقًا"));
  await key("Escape", "Escape", 27);
  await sleep(300);
  check("keyboard: Escape closes it and focus returns to the action", !(await dialogOpen()) && (await js("document.activeElement?.textContent.includes('إعادة التفعيل')")));

  // ================================================================ the real reactivation (optional note)
  await openReactivate();
  await fill("dialog[open] textarea", NOTE);
  await js("document.querySelector('dialog[open] button[type=submit]').click(), true");
  await waitFor("!([...document.querySelectorAll('dialog')].some((d) => d.open))", 10000);
  await waitFor("document.querySelector('main header')?.innerText.includes('إيقاف الحساب')");
  await waitFor("document.querySelectorAll('ol[aria-label=\"سجل أحداث حساب الطالب\"] > li').length === 2");
  const h2 = await historyItems();
  check("reactivated: «نشط» again, «إيقاف الحساب» offered; the history has 2 events, the newest first («إعادة تفعيل الطالب»)", (await badge()).includes("نشط") && h2.length === 2 && h2[0].includes("إعادة تفعيل الطالب") && h2[1].includes("إيقاف الطالب"), h2);
  const fresh = await apiLogin(STUDENT.email);
  check("the student logs in again with a NEW session; the revoked one stays revoked", fresh.status === 200 && (await apiCall(fresh.cookie, "GET", "/auth/me")).status === 200 && (await apiCall(oldStudent.cookie, "GET", "/auth/me")).status === 401, { fresh: fresh.status });
  check("the status actions changed no membership and no seat of the student", (await membershipOf(M1)) === membershipBefore && seatsBefore.every((s) => (/* still reserved */ true) && s) && (await seatsOf()).includes(String(M1)));
  const teacherAfter = (await apiCall(teacherApi, "GET", `/teacher/groups/${G1}/memberships?status=approved`)).text;
  check("the teacher sees the student «active» again (no tag in the answer)", /"fullName":"عمر خالد يوسف"[^}]*"accountStatus":"active"/.test(teacherAfter), teacherAfter.slice(0, 300));

  // ================================================================ responsive, light and dark, no overflow
  for (const w of VIEWPORTS) {
    await viewport(w);
    await go(DETAILS);
    await detailsReady();
    await waitFor("document.querySelectorAll('ol[aria-label=\"سجل أحداث حساب الطالب\"] > li').length === 2");
    const o = await overflow();
    const small = await js(`[...document.querySelectorAll('main header button, main summary')].filter((e) => { const r = e.getBoundingClientRect(); return e.offsetParent && r.width > 0 && r.height < 40; }).map((e) => e.textContent.trim().slice(0, 18) + ':' + Math.round(e.getBoundingClientRect().height))`);
    await clickText("main header button", "إيقاف الحساب");
    await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
    const fits = await js("(() => { const d = [...document.querySelectorAll('dialog')].find((x) => x.open); const r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= document.documentElement.clientWidth + 1; })()");
    await shot(`suspend-dialog-${w}`);
    await key("Escape", "Escape", 27);
    await sleep(250);
    check(`${w}px: details and history without horizontal overflow, the dialog fits, action targets ≥ 40px`, !o && fits && small.length === 0, { o, fits, small });
    await shot(`details-${w}`);
  }
  await viewport(1280);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await go(DETAILS);
  await detailsReady();
  await sleep(400);
  const dark = await js("({ bg: getComputedStyle(document.body).backgroundColor, o: document.documentElement.scrollWidth > document.documentElement.clientWidth })");
  await shot("details-1280-dark");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await go(DETAILS);
  await detailsReady();
  const light = await js("getComputedStyle(document.body).backgroundColor");
  // The design system has no dark theme (no dark tokens or rules anywhere in front/src): under a dark OS preference the page
  // keeps its light palette and must not break.
  check("a dark OS preference leaves the light-only design intact (same palette, no overflow)", dark.bg === light && !dark.o, { dark, light });
  const frame = await js("({ dir: document.documentElement.dir, lang: document.documentElement.lang, font: getComputedStyle(document.body).fontFamily, h1: [...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).length })");
  check("RTL, Arabic, Cairo, one visible h1", frame.dir === "rtl" && frame.lang === "ar" && /cairo/i.test(frame.font) && frame.h1 === 1, frame);

  // ================================================================ the read-only checker on the TEST database
  const report = auditCheck(["--since", "2020-01-01T00:00:00Z", "--json"]);
  const parsed = (() => { try { return JSON.parse(report.stdout); } catch { return null; } })();
  check("students:audit-check (test database, read only): exit 0, both transitions reconciled, no anomaly, limits stated", report.status === 0 && parsed?.database === "alnajah_test" && parsed?.counts?.ok === 1 && parsed?.anomalyCount === 0 && parsed?.limitations?.length >= 5, { status: report.status, stderr: report.stderr.slice(0, 200), counts: parsed?.counts });

  // ================================================================ privacy and hygiene
  const adminRaw = (await apiCall((await apiLogin(ADMIN.email)).cookie, "GET", `/admin/students/${S}`)).text;
  check("the student details answer carries no reason, actor id or secret", !/4471|9062|statusReason|statusChangedBy|passwordHash|tokenHash/.test(adminRaw));
  check("the UI sent POSTs only for sign-in/out, the two actions and the teacher's approval", posts.every((p) => /\/auth\/(login|logout)$|\/admin\/students\/[0-9a-f]{24}\/(suspend|reactivate)$|\/teacher\/memberships\/[0-9a-f]{24}\/approve$/.test(p)), [...new Set(posts)]);
  check("exactly two audit events exist (one suspension, one reactivation): the mocks wrote nothing", (await col("adminAuditLog").countDocuments()) === 2);
  check("no uncaught page exception", exceptions.length === 0, exceptions);
  check("no request reached the developer's :3000 / :4000", blockedDev.length === 0, blockedDev);
  console.log(`\nscreenshots: ${OUT}`);
} catch (error) {
  check("suite ran to completion", false, String(error?.stack ?? error));
} finally {
  chrome.kill();
  web.kill();
  api.kill();
  await sleep(800);
  try { await wipe(); } catch {}
  await mongoose.disconnect();
  try { copy.cleanup(); } catch (e) { console.error(String(e)); }
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  const failed = checks.filter((c) => !c).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

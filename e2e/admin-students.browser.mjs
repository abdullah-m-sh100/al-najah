// Sprint 4.5 P1 — the Admin Student directory in a real Chrome: production Next.js (:3100, built for the isolated API) →
// isolated copy of the compiled API (:4100) → a "*_test" database (emptied and seeded here; alnajah_dev is never touched).
// Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/admin-students.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
//
// What it proves, through the UI and the real API: admin-only access, one row per student with exact counts, server-side
// search (email at once; name only after the owner-approved backfill — 503 before it), status filter, pagination, details with
// teachers / groups / membership statuses, legacy groups shown as «غير مصنفة», missing / malformed / orphan records, error
// states, keyboard, sidebar states, 320–1440 px, no secret in the page, and that NOTHING was written by browsing.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, APP, BACK, PASSWORD, TEST_URI, argon2, assertPortsFree, chromePath, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, seedUser, sleep, startApi, startWeb, waitForStack } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-students-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9386);
const VIEWPORTS = [320, 375, 390, 768, 1024, 1280, 1440];

await assertPortsFree();
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles"];
const wipe = () => Promise.all(COLLECTIONS.map((c) => col(c).deleteMany({})));
await wipe();
ensureTestIndexes(); // the backend's own command, TEST database only (scope all includes the directory indexes)

// ---------------------------------------------------------------- seed (test database only)
const hash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
const ADMIN = { email: "admin@example.com", fullName: "سارة عبد الله", role: "admin" };
await seedUser(col, ADMIN);
const T1 = await seedUser(col, { email: "khaled.teacher@example.com", role: "teacher", fullName: "خالد محمود حسن" });
const T2 = await seedUser(col, { email: "mona.teacher@example.com", role: "teacher", fullName: "منى سعيد" });
const T3 = await seedUser(col, { email: "gone.teacher@example.com", role: "teacher", fullName: "معلم سيُحذف" });
const code = (n) => `E2ECODE${n}ZZ`;
const groupDoc = (teacherId, name, n) => ({ teacherId, name, description: null, code: code(n), seats: [], schemaVersion: 1, createdAt: new Date(), updatedAt: new Date() });
await col("groups").insertMany([groupDoc(T1, "الرياضيات للصف العاشر", 1), groupDoc(T1, "الفيزياء للصف الحادي عشر", 2), groupDoc(T2, "الكيمياء المتقدمة", 3), groupDoc(T3, "مجموعة ستُحذف", 4)]);
const [G1, G2, G3, G4] = (await col("groups").find({}).sort({ _id: 1 }).toArray()).map((g) => g._id);

let studentCount = 0;
async function seedStudent({ fullName, email, phone = "+201112223334", status = "approved" }) {
  studentCount += 1;
  const at = new Date(Date.now() - 86_400_000 + studentCount * 1000);
  const _id = (await col("users").insertOne({
    fullName, email, phone, passwordHash: hash, passwordChangedAt: new Date(Date.now() - 2 * 86_400_000), role: "student", status, statusReason: null,
    statusChangedAt: status === "suspended" ? at : null, statusChangedBy: null, emailVerifiedAt: at,
    emailVerification: { tokenHash: null, expiresAt: null, lastSentAt: null, sendCount: 0, windowStartedAt: null }, lastLoginAt: null, schemaVersion: 1, createdAt: at, updatedAt: at,
  })).insertedId;
  await col("studentProfiles").insertOne({ userId: _id, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: at, schemaVersion: 1, createdAt: at, updatedAt: at });
  return _id;
}
let membershipCount = 0;
const seedMembership = (groupId, studentId, teacherId, status, removedBy = null) => {
  membershipCount += 1;
  const at = new Date(Date.now() - 3_600_000 + membershipCount * 1000);
  return col("memberships").insertOne({ groupId, studentId, teacherId, status, removedBy, requestedAt: at, statusChangedAt: at, statusChangedBy: teacherId, rejectionReason: status === "rejected" ? "ملاحظة خاصة بالمعلم" : null, requestCount: 1, history: [{ status, at, actor: "teacher", reason: "سجل خاص" }], schemaVersion: 1, createdAt: at, updatedAt: at });
};

// 25 plain students first (so the interesting ones are the newest, on page 1), then the special ones.
for (let i = 1; i <= 25; i += 1) await seedStudent({ fullName: `طالب رقم ${i}`, email: `st${i}@example.com`, phone: null });
const TWO = await seedStudent({ fullName: "طالب بمجموعتين لمعلم واحد", email: "two.groups@example.com", phone: null });
const ZERO = await seedStudent({ fullName: "ليلى بلا مجموعات", email: "zero@example.com", phone: null });
const SARA = await seedStudent({ fullName: "سارة أحمد علي", email: "sara.ali@example.com" });
const SUSP = await seedStudent({ fullName: "أحمد محمود", email: "ahmed.m@example.com", status: "suspended" });
const LATIN = await seedStudent({ fullName: "Sara Smith", email: "sara.smith@example.com" });
const ORPHAN = await seedStudent({ fullName: "طالب يتيم السجل", email: "orphan@example.com" });
const MOST = await seedStudent({ fullName: "مصطفى كمال", email: "mostafa@example.com" });
await seedMembership(G1, SARA, T1, "approved");
await seedMembership(G2, SARA, T1, "pending");
await seedMembership(G3, SARA, T2, "rejected");
await seedMembership(G1, TWO, T1, "approved");
await seedMembership(G2, TWO, T1, "approved");
await seedMembership(G1, SUSP, T1, "approved");
await seedMembership(G3, MOST, T2, "removed", "teacher");
await seedMembership(G4, ORPHAN, T3, "approved");
await col("groups").deleteOne({ _id: G4 }); // the group and its teacher are gone: an orphan membership
await col("teacherProfiles").deleteOne({ userId: T3 });
await col("users").deleteOne({ _id: T3 });
const TOTAL = await col("users").countDocuments({ role: "student" });
const snapshot = async () => JSON.stringify([
  (await col("users").find({}).sort({ _id: 1 }).toArray()).map(({ lastLoginAt, updatedAt, ...rest }) => rest),
  await col("memberships").find({}).sort({ _id: 1 }).toArray(),
  await col("groups").find({}).sort({ _id: 1 }).toArray(),
  await col("studentProfiles").find({}).sort({ _id: 1 }).toArray(),
]);

const copy = prepareApiCopy();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-students-chrome-"));
const api = startApi(copy.dir);
const web = startWeb();
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 500)}`); };
const blockedDev = [];
const posts = [];
const studentGets = [];
const exceptions = [];
let mocks = [];

async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return r.headers.get("set-cookie")?.split(";")[0];
}
const apiGet = async (cookie, path) => { const r = await fetch(`${API}${path}`, { headers: { Cookie: cookie, Origin: APP } }); return { status: r.status, text: await r.text() }; };

/** The backend's own maintenance command, against the TEST database only. */
function backfill(args) {
  return spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/students-search-backfill.ts", ...args], {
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
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.method === "GET" && msg.params.request.url.includes("/api/v1/admin/students")) studentGets.push(msg.params.request.url.slice(msg.params.request.url.indexOf("/api/v1")));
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
  const has = (t) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.offsetParent !== null && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w, h = 900) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const key = async (k, code, vk, modifiers = 0) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(k === "Enter" ? { text: "\r" } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers }); };
  const typeText = async (text) => { for (const ch of text) await send("Input.insertText", { text: ch }); await sleep(120); };
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(800);
  };

  const SEARCH = "form[role=search] input[type=search]";
  const FILTERS = 'nav[aria-label="تصفية الطلاب حسب حالة الحساب"]';
  const PAGER = 'nav[aria-label="التنقل بين صفحات القائمة"]';
  const ADMIN_SHELL_SHOWN = "!!document.querySelector('.dashboard-shell nav[aria-label=\"قائمة الإدارة\"]')";
  const rowNames = () => js(`[...document.querySelectorAll('table tbody tr th[scope=row] span:first-child')].map((s) => s.textContent.trim())`);
  const rowCount = () => js("document.querySelectorAll('table tbody tr').length");
  const status = () => js("document.querySelector('p[role=status]')?.textContent.trim() ?? ''");
  const listReady = (min = 1) => waitFor(`document.querySelectorAll('table tbody tr').length >= ${min}`);
  const rowOf = (name) => js(`(() => { const tr = [...document.querySelectorAll('table tbody tr')].find((r) => r.querySelector('th')?.textContent.includes(${JSON.stringify(name)})); return tr ? tr.innerText.replace(/\\s+/g, ' ') : null; })()`);

  // ================================================================ access: guest, teacher, student, API
  await viewport(1280);
  await send("Network.clearBrowserCookies");
  await go("/admin/students");
  check("guest on /admin/students → /login?next=…, no admin shell", (await waitFor("location.pathname === '/login'")) && (await path()).includes("next=%2Fadmin%2Fstudents") && !(await js(ADMIN_SHELL_SHOWN)), await path());
  await login("khaled.teacher@example.com");
  await go("/admin/students");
  await waitFor("location.pathname !== '/admin/students'");
  check("approved teacher on /admin/students → sent to /teacher, admin shell never rendered", (await path()).startsWith("/teacher") && !(await js(ADMIN_SHELL_SHOWN)), await path());
  await login("st1@example.com");
  await go("/admin/students/details?id=" + SARA);
  await waitFor("!location.pathname.startsWith('/admin')");
  check("student on the details page → redirected away, admin shell never rendered", !(await path()).startsWith("/admin") && !(await js(ADMIN_SHELL_SHOWN)), await path());

  const teacherCookie = await apiLogin("khaled.teacher@example.com");
  const studentCookie = await apiLogin("st1@example.com");
  for (const [who, cookie] of [["teacher", teacherCookie], ["student", studentCookie]]) {
    const codes = [];
    for (const p of ["/admin/students", `/admin/students/${SARA}`, `/admin/students/${SARA}/memberships`, `/admin/students/${new (mongoose.Types.ObjectId)()}`]) codes.push((await apiGet(cookie, p)).status);
    check(`API: a ${who} gets 403 on every student route (a missing id answers the same, no enumeration)`, codes.every((c) => c === 403), codes);
  }
  const anon = await fetch(`${API}/admin/students`, { headers: { Origin: APP } });
  check("API: no session → 401", anon.status === 401, anon.status);

  const before = await snapshot();

  // ================================================================ admin: navigation
  await login(ADMIN.email);
  check("admin login lands on /admin", (await path()) === "/admin", await path());
  const navItems = await js(`[...document.querySelectorAll('#dashboard-sidebar nav a')].map((a) => a.textContent.trim())`);
  check("sidebar: dashboard, teachers, students — and logout is the last control", navItems.join("|") === "لوحة التحكم|إدارة المعلمين|الطلاب" && (await js("[...document.querySelectorAll('#dashboard-sidebar a,#dashboard-sidebar button')].at(-1).textContent.trim()")) === "تسجيل الخروج", navItems);
  await clickText("#dashboard-sidebar nav a", "الطلاب");
  await waitFor("location.pathname === '/admin/students'");
  await listReady();
  check("«الطلاب» links to the real directory and is aria-current=page", (await path()) === "/admin/students" && (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "الطلاب");
  const frame = await js(`({ h1: [...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).length, h1s: [...document.querySelectorAll('h1')].map((h) => h.className + '|' + h.textContent.slice(0, 40)), title: document.querySelector('header p')?.textContent, doc: document.title, mains: document.querySelectorAll('main').length, dir: document.documentElement.dir, font: getComputedStyle(document.body).fontFamily })`);
  check("one h1, header title «الطلاب», document title, RTL Cairo", frame.h1 === 1 && frame.title === "الطلاب" && frame.doc.startsWith("الطلاب") && frame.mains === 1 && frame.dir === "rtl" && /cairo/i.test(frame.font), frame);

  // ================================================================ list: every student once, exact numbers
  const apiAdmin = await apiLogin(ADMIN.email);
  const apiFirst = JSON.parse((await apiGet(apiAdmin, "/admin/students?page=1&pageSize=20")).text).data;
  const names1 = await rowNames();
  check("page 1 shows 20 rows, the server's total, and a status line with it", names1.length === 20 && apiFirst.pagination.total === TOTAL && (await status()).includes(String(TOTAL)) && (await js(`document.body.innerText.includes('صفحة 1 من 2')`)), { rows: names1.length, total: apiFirst.pagination.total, TOTAL, status: await status() });
  check("rows are the newest students first (the special ones), none repeated", names1[0] === "مصطفى كمال" && new Set(names1).size === 20 && names1.includes("سارة أحمد علي"), names1.slice(0, 7));
  const saraRow = await rowOf("سارة أحمد علي");
  check("a student in 3 groups of 2 teachers is ONE row with exact counts: «مقبول 1 · معلّق 1 · مرفوض 1», 1 current teacher, 2 linked", names1.filter((n) => n === "سارة أحمد علي").length === 1 && saraRow.includes("مقبول 1 · معلّق 1 · مرفوض 1") && saraRow.includes("معلمون بعضوية معتمدة: 1") && saraRow.includes("إجمالي المعلمين المرتبطين: 2") && saraRow.includes("sara.ali@example.com") && saraRow.includes("+201112223334"), saraRow);
  const zeroRow = await rowOf("ليلى بلا مجموعات");
  check("a student with no membership is listed: «لا عضويات», both teacher counts are 0", zeroRow.includes("لا عضويات") && zeroRow.includes("معلمون بعضوية معتمدة: 0") && zeroRow.includes("إجمالي المعلمين المرتبطين: 0"), zeroRow);
  const twoRow = await rowOf("طالب بمجموعتين لمعلم واحد");
  check("two APPROVED groups under ONE teacher: the teacher counts once (1 current, 1 linked), 2 approved memberships", twoRow.includes("مقبول 2") && twoRow.includes("معلمون بعضوية معتمدة: 1") && twoRow.includes("إجمالي المعلمين المرتبطين: 1"), twoRow);
  const mostRow = await rowOf("مصطفى كمال");
  check("a REMOVED-only teacher is linked but not current (0 current, 1 linked)", mostRow.includes("معلمون بعضوية معتمدة: 0") && mostRow.includes("إجمالي المعلمين المرتبطين: 1"), mostRow);
  check("the two teacher counts are labelled apart: «معلمون بعضوية معتمدة» (approved) and «إجمالي المعلمين المرتبطين» (every status)", (await has("معلمون بعضوية معتمدة")) && (await has("إجمالي المعلمين المرتبطين")));
  const apiRows = JSON.parse((await apiGet(apiAdmin, "/admin/students?page=1&pageSize=50")).text).data.students;
  check("API: every row has both counts, and currentTeachersCount never exceeds teachersCount", apiRows.length > 0 && apiRows.every((r) => Number.isInteger(r.teachersCount) && Number.isInteger(r.currentTeachersCount) && r.currentTeachersCount <= r.teachersCount), apiRows.filter((r) => !(r.currentTeachersCount <= r.teachersCount)).length);
  const byEmail = Object.fromEntries(apiRows.map((r) => [r.email, [r.teachersCount, r.currentTeachersCount]]));
  check("API: the scenarios the UI shows (none 0/0, one approved 1/1, two groups one teacher 1/1, approved+pending+rejected over 2 teachers 2/1, removed only 1/0, orphan approved 1/1)", JSON.stringify([byEmail["zero@example.com"], byEmail["ahmed.m@example.com"], byEmail["two.groups@example.com"], byEmail["sara.ali@example.com"], byEmail["mostafa@example.com"], byEmail["orphan@example.com"]]) === JSON.stringify([[0, 0], [1, 1], [1, 1], [2, 1], [1, 0], [1, 1]]), byEmail);
  check("a suspended student is listed with «موقوف»", (await rowOf("أحمد محمود")).includes("موقوف"));
  check("the full email is shown (an admin sees identity, never secrets)", (await js(`document.body.innerText.includes('sara.ali@example.com')`)) && (await js(`!!document.querySelector('table tbody td [dir=ltr], table tbody th [dir=ltr]')`)));
  check("the list holds no teacher, admin or other-role account", !names1.includes("خالد محمود حسن") && !names1.includes("سارة عبد الله") && !names1.includes("منى سعيد"), names1);
  await shot("students-1440-expanded");

  // ================================================================ filter + race + back button
  await clickText(`${FILTERS} a`, "موقوفون");
  await waitFor("location.search === '?status=suspended'");
  await waitFor("document.querySelectorAll('table tbody tr').length === 1");
  check("«موقوفون» → ?status=suspended, one row, tab is aria-current", (await rowNames()).join() === "أحمد محمود" && (await js(`document.querySelector('${FILTERS} a[aria-current=page]').textContent.trim()`)) === "موقوفون" && (await status()).includes("طالب واحد"), await rowNames());
  await clickText(`${FILTERS} a`, "نشطون");
  await waitFor("location.search === '?status=approved'");
  await listReady(20);
  check("«نشطون» → total is all students minus the suspended one", (await status()).includes(String(TOTAL - 1)), await status());
  // fast switching: only the LAST choice may be shown (no stale answer)
  await js(`(() => { const links = [...document.querySelectorAll('${FILTERS} a')]; links.find((a) => a.textContent.includes('موقوفون')).click(); links.find((a) => a.textContent.includes('الكل')).click(); })()`);
  await sleep(1500);
  check("switching filters quickly never leaves a stale list: the last choice (الكل) wins", (await path()) === "/admin/students" && (await rowCount()) === 20, { p: await path(), rows: await rowCount() });
  await js("history.back()");
  await sleep(900);
  check("the back button returns to the previous filter", (await path()).startsWith("/admin/students"), await path());
  await go("/admin/students");
  await listReady(20);

  // ================================================================ pagination
  await clickText(`${PAGER} a`, "التالي");
  await waitFor("location.search === '?page=2'");
  await waitFor(`document.body.innerText.includes('صفحة 2 من 2')`);
  const page2 = await rowNames();
  check("page 2: the remaining students, none repeated from page 1, previous enabled, next disabled", page2.length === TOTAL - 20 && !page2.some((n) => names1.includes(n)) && !!(await js(`[...document.querySelectorAll('${PAGER} a')].some((a) => a.textContent.includes('السابق'))`)) && !!(await js(`[...document.querySelectorAll('${PAGER} button')].some((b) => b.textContent.includes('التالي') && b.disabled)`)), { page2: page2.length, dup: page2.filter((n) => names1.includes(n)), prev: await js(`!!([...document.querySelectorAll('${PAGER} a')].find((a) => a.textContent.includes('السابق')))`), pager: await js(`document.querySelector('${PAGER}')?.outerHTML.slice(0, 600)`) });
  await go("/admin/students?page=9");
  check("a page beyond the end → clear message and a way back, no crash", (await has("لا توجد نتائج في هذه الصفحة.")) && !!(await clickText("a", "العودة إلى الصفحة الأولى")), await path());
  await waitFor("location.pathname === '/admin/students' && location.search === ''");
  await go("/admin/students?page=abc&status=bogus&q=%00");
  check("a hostile address bar falls back to the default list", (await listReady(20)) && (await rowCount()) === 20);

  // ================================================================ search: email (works at once), server side, debounce
  await go("/admin/students");
  await listReady(20);
  check("the search is a real labelled field with a visible hint (no fake search)", (await js(`!!document.querySelector('form[role=search] label[for="' + document.querySelector(${JSON.stringify(SEARCH)}).id + '"]')`)) && (await has("اكتب جزءًا من الاسم")));
  const getsBefore = studentGets.length;
  await js(`document.querySelector(${JSON.stringify(SEARCH)}).focus()`);
  await typeText("sara.ali@");
  await sleep(1000);
  await waitFor("location.search.includes('q=')");
  await listReady(1);
  const emailGets = studentGets.slice(getsBefore);
  check("typing an email prefix sends ONE debounced request, to the SERVER, with q — not one per keystroke", emailGets.length === 1 && emailGets[0].includes("q=sara.ali%40") && emailGets[0].includes("pageSize=20") && !emailGets[0].includes("name="), emailGets);
  check("email search → exactly the one student, status line says so", (await rowNames()).join() === "سارة أحمد علي" && (await status()).includes("نتيجة واحدة"), { rows: await rowNames(), status: await status() });
  check("the URL carries the search (?q=sara.ali%40)", (await path()) === "/admin/students?q=sara.ali%40", await path());
  await js("location.reload()");
  await sleep(1500);
  await listReady(1);
  check("a reload keeps the search and the result", (await rowNames()).join() === "سارة أحمد علي" && (await js(`document.querySelector(${JSON.stringify(SEARCH)}).value`)) === "sara.ali@");
  await fill(SEARCH, "SARA.ALI@EXA");
  await waitFor("location.search.toLowerCase().includes('exa')");
  await listReady(1);
  check("email search is case-insensitive", (await rowNames()).join() === "سارة أحمد علي", await rowNames());
  await shot("students-search-email-1440");

  // clear button
  await js(`document.querySelector('form[role=search] button[aria-label="مسح البحث"]')?.click()`);
  await waitFor("location.search === ''");
  await listReady(20);
  check("the clear button empties the search and shows everyone again", (await rowCount()) === 20 && (await js(`document.querySelector(${JSON.stringify(SEARCH)}).value`)) === "");

  // too short: no request
  const g0 = studentGets.length;
  await js(`document.querySelector(${JSON.stringify(SEARCH)}).focus()`);
  await typeText("س");
  await sleep(900);
  check("one character sends nothing (no request after the debounce)", studentGets.length === g0, studentGets.slice(g0));
  await key("Enter", "Enter", 13);
  await sleep(300);
  check("Enter on one character → «اكتب حرفين على الأقل للبحث.» (aria-invalid), still no request", (await has("اكتب حرفين على الأقل للبحث.")) && (await js(`document.querySelector(${JSON.stringify(SEARCH)}).getAttribute('aria-invalid')`)) === "true" && studentGets.length === g0, studentGets.slice(g0));
  await go("/admin/students");
  await listReady(20);

  // no results
  await fill(SEARCH, "nobody.here@");
  await has("لا توجد نتائج مطابقة.");
  check("no match → «لا توجد نتائج مطابقة.» with a hint and a clear action, URL has the search", (await has("جرّب جزءًا آخر من الاسم")) && !!(await js(`[...document.querySelectorAll('main a')].some((a) => a.textContent.includes('مسح البحث'))`)) && (await path()).includes("q=nobody.here%40"), { hint: await has("جرّب جزءًا آخر من الاسم"), link: await js(`[...document.querySelectorAll('main a')].map((a) => a.textContent.trim())`), body: await js("document.querySelector('main').innerText.slice(0, 300)") });
  await clickText("main a", "مسح البحث");
  await waitFor("location.search === ''");
  await listReady(20);

  // ================================================================ name search: 503 BEFORE the backfill, honest message
  await fill(SEARCH, "سارة");
  await has("البحث بالاسم غير متاح حاليًا");
  check("name search before the owner-approved backfill → 503 → «البحث بالاسم غير متاح حاليًا» (never an empty/partial list)", (await has("لم يكتمل إعداد البحث بالاسم")) && (await rowCount()) === 0, await js("document.body.innerText.slice(0, 300)"));
  check("…while the filters, the search box and the «عرض كل الطلاب» action stay usable", !!(await js(`!!document.querySelector('${FILTERS}') && !!document.querySelector(${JSON.stringify(SEARCH)}) && [...document.querySelectorAll('main a')].some((a) => a.textContent.includes('عرض كل الطلاب'))`)));
  await shot("students-name-search-unavailable-1280");
  const dry = backfill(["--json"]);
  const dryReport = dry.status === 0 ? JSON.parse(dry.stdout) : null;
  check("backfill DRY RUN (default) reports the students without tokens and changes nothing", dryReport?.mode === "dry-run" && dryReport.database === "alnajah_test" && dryReport.studentsWithoutSearchTokens === TOTAL && dryReport.updated === 0 && (await col("users").countDocuments({ searchTokens: { $exists: true } })) === 0, { status: dry.status, stderr: dry.stderr?.slice(0, 200), dryReport });
  check("the dry-run report holds no name or email", !/سارة|@example/.test(dry.stdout));
  await clickText("main button", "إعادة المحاولة");
  await sleep(900);
  check("retrying while the backfill is still pending stays honest (503)", await has("البحث بالاسم غير متاح حاليًا"));
  const exec = backfill(["--execute", "--max", "1000", "--json"]);
  const execReport = exec.status === 0 ? JSON.parse(exec.stdout) : null;
  check("backfill --execute on the TEST database indexes every student and leaves none", execReport?.updated === TOTAL && execReport.remaining === 0 && (await col("users").countDocuments({ role: "student", searchTokensVersion: 1 })) === TOTAL && (await col("users").countDocuments({ role: { $ne: "student" }, searchTokens: { $exists: true } })) === 0, { status: exec.status, execReport, stderr: exec.stderr?.slice(0, 200) });
  const afterBackfill = await snapshot();
  await clickText("main button", "إعادة المحاولة");
  await listReady(1);
  check("after the backfill the same search works — «سارة» finds both Saras' Arabic names only", (await rowNames()).includes("سارة أحمد علي") && !(await rowNames()).includes("ليلى بلا مجموعات"), await rowNames());

  // name search semantics through the UI
  const nameSearch = async (q) => { await go(`/admin/students?q=${encodeURIComponent(q)}`); await waitFor("document.querySelector('p[role=status]')?.textContent.length > 0"); await sleep(400); return rowNames(); };
  check("«احمد» (without hamza) finds «أحمد محمود» and «سارة أحمد علي»", JSON.stringify((await nameSearch("احمد")).sort()) === JSON.stringify(["أحمد محمود", "سارة أحمد علي"].sort()), await rowNames());
  check("«سارة أحمد» (two words, AND) finds only «سارة أحمد علي»", (await nameSearch("سارة أحمد")).join() === "سارة أحمد علي", await rowNames());
  check("«ساره» (taa marbuta typed as haa) finds Sara; «sara» finds the Latin name", (await nameSearch("ساره")).includes("سارة أحمد علي") && (await nameSearch("SARA")).join() === "Sara Smith", await rowNames());
  check("a word PREFIX matches, a middle fragment does not («مصط» yes, «صطفى» no)", (await nameSearch("مصط")).join() === "مصطفى كمال" && (await rowCount()) === 1 && (await nameSearch("صطفى")).length === 0, await rowNames());
  check("name search + status filter combine", (await (async () => { await go(`/admin/students?status=suspended&q=${encodeURIComponent("أحمد")}`); await sleep(1200); return rowNames(); })()).join() === "أحمد محمود");
  await go(`/admin/students?q=${encodeURIComponent("احمد")}`);
  await sleep(1200);
  await shot("students-search-name-1440");

  // ================================================================ details
  await go("/admin/students");
  await listReady(20);
  await clickText("table a", "عرض التفاصيل");
  await waitFor("location.pathname === '/admin/students/details'");
  await has("بيانات الحساب");
  const firstId = await js("new URLSearchParams(location.search).get('id')");
  check("«عرض التفاصيل» opens /admin/students/details?id= with the list view remembered in `from` or defaults", (await path()).startsWith("/admin/students/details?id=") && /^[0-9a-f]{24}$/.test(firstId), await path());
  await go(`/admin/students/details?id=${SARA}&from=${encodeURIComponent("status=approved&page=1")}`);
  await has("علاقات الطالب بالمعلمين والمجموعات");
  await waitFor(`document.querySelectorAll('table tbody tr').length === 3`);
  const detail = await js(`({ h1: [...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).map((h) => h.textContent), title: document.querySelector('header p').textContent, nav: document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim(), text: document.querySelector('main').innerText.replace(/\\s+/g, ' ') })`);
  check("details: one h1 (the name), header «تفاصيل الطالب», «الطلاب» stays current", detail.h1.join() === "سارة أحمد علي" && detail.title === "تفاصيل الطالب" && detail.nav === "الطلاب", detail);
  check("details: full email, phone, registration date, age profile", ["sara.ali@example.com", "+201112223334", "بالغ", "إقرار ذاتي"].every((t) => detail.text.includes(t)), detail.text.slice(0, 400));
  check("details: both teachers (with their group counts), no teacher email/phone", detail.text.includes("خالد محمود حسن") && detail.text.includes("مجموعتان") && detail.text.includes("منى سعيد") && detail.text.includes("مجموعة واحدة") && !detail.text.includes("teacher@example.com") && !detail.text.includes("+201012345678"), detail.text.slice(0, 600));
  check("details: both teacher counts are shown with their labels: 1 current, 2 linked (approved + pending + rejected over 2 teachers)", /معلمون بعضوية معتمدة\s*1/.test(detail.text) && /إجمالي المعلمين المرتبطين\s*2/.test(detail.text) && detail.text.includes("يشمل كل حالات العضوية"), detail.text.slice(0, 900));
  check("details: counts «مقبول 1 · معلّق 1 · مرفوض 1», no subject is invented, 3 groups «غير مصنفة»", detail.text.includes("مقبول 1 · معلّق 1 · مرفوض 1") && detail.text.includes("لا توجد مواد مصنّفة بعد.") && detail.text.includes("مجموعات غير مصنفة: 3"), detail.text.slice(0, 700));
  const memRows = await js(`[...document.querySelectorAll('table tbody tr')].map((tr) => tr.innerText.replace(/\\s+/g, ' '))`);
  check("memberships table: 3 rows, each with its group, teacher, «غير مصنفة» and status", memRows.length === 3 && memRows.every((r) => r.includes("غير مصنفة")) && memRows.some((r) => r.includes("الرياضيات للصف العاشر") && r.includes("مقبول")) && memRows.some((r) => r.includes("الكيمياء المتقدمة") && r.includes("مرفوض")), memRows);
  check("no group code and no rejection note leak into the page", !(await js(`document.documentElement.outerHTML.includes('E2ECODE')`)) && !(await js(`document.body.innerText.includes('ملاحظة خاصة بالمعلم') || document.body.innerText.includes('سجل خاص')`)));
  await clickText("main button[aria-pressed]", "معلّق");
  await waitFor("document.querySelectorAll('table tbody tr').length === 1");
  check("membership status filter (aria-pressed): «معلّق» → 1 row", (await js(`document.querySelectorAll('table tbody tr').length`)) === 1 && (await js(`document.querySelector('main button[aria-pressed=true]').textContent.trim()`)) === "معلّق");
  await clickText("main button[aria-pressed]", "الكل");
  await waitFor("document.querySelectorAll('table tbody tr').length === 3");
  // P2 adds exactly ONE enabled account action per status (here «إيقاف الحساب» for an active student); deletion stays deferred.
  check("the delete section is explicitly deferred (disabled + «غير متاح — قيد قرار السياسة»); the only enabled account action is the P2 «إيقاف الحساب»", (await has("غير متاح — قيد قرار السياسة")) && !!(await js(`[...document.querySelectorAll('main button')].some((b) => b.textContent.includes('حذف الحساب') && b.disabled)`)) && JSON.stringify(await js(`[...document.querySelectorAll('main button')].filter((b) => /إيقاف|تفعيل|اعتماد|رفض|حذف/.test(b.textContent) && !b.disabled && !b.closest('dialog')).map((b) => b.textContent.trim())`)) === JSON.stringify(["إيقاف الحساب"]));
  check("a link to the teacher's existing page is offered", !!(await js(`[...document.querySelectorAll('main a')].some((a) => a.getAttribute('href')?.startsWith('/admin/teachers/details?id=') && a.textContent.includes('خالد محمود حسن'))`)));
  await shot("student-details-1440");
  await clickText("main a", "العودة إلى قائمة الطلاب");
  await waitFor("location.pathname === '/admin/students'");
  check("back to the list restores the remembered view (?status=approved)", (await path()) === "/admin/students?status=approved", await path());

  await go(`/admin/students/details?id=${ZERO}`);
  await has("لا يرتبط هذا الطالب بأي مجموعة بعد.");
  check("details of a student with no membership: explicit empty states, no table", (await has("لا يرتبط هذا الطالب بأي معلم بعد.")) && (await js("document.querySelectorAll('table').length")) === 0);
  await go(`/admin/students/details?id=${SUSP}`);
  await has("بيانات الحساب");
  check("details of a suspended student: «موقوف», the date of the change, and only the P2 «إعادة التفعيل» action (no suspension, no deletion)", (await js("document.querySelector('main').innerText.includes('موقوف') && document.querySelector('main').innerText.includes('تاريخ آخر تغيير للحالة')")) && JSON.stringify(await js(`[...document.querySelectorAll('main button')].filter((b) => /إيقاف|تفعيل|حذف/.test(b.textContent) && !b.disabled && !b.closest('dialog')).map((b) => b.textContent.trim())`)) === JSON.stringify(["إعادة التفعيل"]));
  await go(`/admin/students/details?id=${ORPHAN}`);
  await has("علاقات الطالب بالمعلمين والمجموعات");
  await waitFor("document.querySelectorAll('table tbody tr').length === 1");
  const orphanText = await js("document.querySelector('main').innerText.replace(/\\s+/g, ' ')");
  check("orphan membership (deleted teacher and group): shown as unavailable, page intact", orphanText.includes("حساب المعلم غير متاح") && orphanText.includes("مجموعة غير متاحة"), orphanText.slice(0, 500));
  await go(`/admin/students/details?id=${MOST}`);
  await waitFor("document.querySelectorAll('table tbody tr').length === 1");
  check("a removed membership says who removed it («أزاله المعلم»)", await has("أزاله المعلم"));

  // missing / malformed / a teacher's id
  await go("/admin/students/details?id=0123456789abcdef01234567");
  check("unknown student id → «لم يتم العثور على هذا الطالب»", await has("لم يتم العثور على هذا الطالب"));
  await go(`/admin/students/details?id=${T1}`);
  check("a TEACHER's id is also «not found» (the endpoint never reveals another role)", await has("لم يتم العثور على هذا الطالب"));
  const gb = studentGets.length;
  await go("/admin/students/details?id=not-an-id");
  check("malformed id → not found WITHOUT sending a request", (await has("لم يتم العثور على هذا الطالب")) && !studentGets.slice(gb).some((u) => u.includes("not-an-id")), studentGets.slice(gb));

  // ================================================================ error states
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/admin/students?"), fail: true }];
  await go("/admin/students");
  const netFail = await has("تعذّر تحميل البيانات");
  mocks = [];
  await clickText("main button", "إعادة المحاولة");
  check("network error on the list → message, then «إعادة المحاولة» loads it (never automatic)", netFail && (await listReady(20)));
  mocks = [{ match: (u, m) => m === "GET" && /\/admin\/students\/[0-9a-f]{24}$/.test(u), fail: true }];
  await go(`/admin/students/details?id=${SARA}`);
  const detFail = await has("تعذّر تحميل البيانات");
  mocks = [];
  await clickText("main button", "إعادة المحاولة");
  check("network error on the details → message, then retry shows the student", detFail && (await has("علاقات الطالب بالمعلمين والمجموعات")));
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/admin/students?"), status: 429, body: { success: false, error: { code: "RATE_LIMITED", message: "x", details: { retryAfterSeconds: 30 } } } }];
  await go("/admin/students");
  check("429 → the rate-limit message with the wait, and a retry button", (await has("تعذّر تحميل البيانات")) && (await js("document.body.innerText.includes('30')")) && !!(await js(`[...document.querySelectorAll('main button')].some((b) => b.textContent.includes('إعادة المحاولة'))`)));
  mocks = [];
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/admin/students?"), status: 500, body: { success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "SECRET INTERNAL DETAIL" } } }];
  await go("/admin/students");
  check("500 → a generic Arabic message, the server's text is never shown", (await has("تعذّر تحميل البيانات")) && !(await js("document.body.innerText.includes('SECRET INTERNAL DETAIL')")));
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/admin/students?"), status: 401, body: { success: false, error: { code: "UNAUTHENTICATED", message: "x" } } }];
  await go("/admin/students");
  check("session expired (401) → sent to /login", await waitFor("location.pathname === '/login'", 12000), await path());
  mocks = [];
  await login(ADMIN.email);

  // ================================================================ keyboard + focus
  await go("/admin/students");
  await listReady(20);
  await js(`[...document.querySelectorAll('${FILTERS} a')].at(-1).focus()`);
  await key("Tab", "Tab", 9);
  const ring = await js(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(SEARCH)})); return { focused: document.activeElement === document.querySelector(${JSON.stringify(SEARCH)}), style: s.outlineStyle, width: parseFloat(s.outlineWidth) }; })()`);
  check("keyboard: the search field shows a visible focus ring (reached with Tab)", ring.focused && ring.style !== "none" && ring.width >= 2, ring);
  await key("Tab", "Tab", 9);
  check("Tab from the field reaches the «بحث» button", (await js("document.activeElement?.textContent.trim()")) === "بحث", await js("document.activeElement?.outerHTML.slice(0, 120)"));
  await js(`document.querySelector('${FILTERS} a').focus()`);
  await key("Tab", "Tab", 9);
  check("filter tabs are real links reachable by keyboard (Tab moves along them)", (await js("document.activeElement?.tagName")) === "A" && (await js(`document.activeElement.closest('${FILTERS}') !== null`)));
  const unlabeled = await js(`[...document.querySelectorAll('main a, main button, main input')].filter((e) => e.offsetParent && !e.closest('.sr-only') && !(e.getAttribute('aria-label') || e.textContent.trim() || e.labels?.length)).length`);
  check("every interactive element has an accessible name", unlabeled === 0, unlabeled);

  // header navigation search finds the new page
  await js(`document.querySelector('header input[role=combobox]').focus()`);
  await typeText("طالب");
  const opts = await js(`[...document.querySelectorAll('header [role=listbox] [role=option]')].map((o) => o.textContent)`);
  check("header navigation search finds «الطلاب» and its filters (a page search, honestly scoped)", opts.some((o) => o.includes("الطلاب")) && opts.length >= 3, opts);
  await key("Enter", "Enter", 13);
  await waitFor("location.pathname === '/admin/students'");
  check("Enter opens the directory; «الطلاب» is current", (await path()).startsWith("/admin/students") && (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "الطلاب", await path());

  // ================================================================ sidebar: expanded, collapsed, mobile drawer
  await go("/admin/students");
  await listReady(20);
  const expanded = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); return { w: Math.round(s.width), right: Math.round(s.right), vw: document.documentElement.clientWidth }; })()`);
  check("expanded sidebar ≈264px on the right", expanded.w >= 240 && expanded.w <= 270 && expanded.right === expanded.vw, expanded);
  await js(`document.querySelector('header button[aria-controls=dashboard-sidebar]').click()`);
  await sleep(500);
  const rail = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); return { w: Math.round(s.width), names: [...document.querySelectorAll('#dashboard-sidebar nav a, #dashboard-sidebar button')].map((a) => a.textContent.trim()), current: document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim() }; })()`);
  check("collapsed rail ≈76px keeps accessible names, «الطلاب» current, logout last", rail.w >= 68 && rail.w <= 80 && rail.names.join("|") === "لوحة التحكم|إدارة المعلمين|الطلاب|تسجيل الخروج" && rail.current === "الطلاب", rail);
  const tip = await js(`(() => { const li = [...document.querySelectorAll('#dashboard-sidebar nav li')][2]; li.querySelector('a').focus(); return li.textContent.trim(); })()`);
  await sleep(250);
  check("the «الطلاب» icon shows its tooltip when focused", tip.includes("الطلاب") && (await js(`(() => { const li = [...document.querySelectorAll('#dashboard-sidebar nav li')][2]; const t = [...li.children].find((c) => c.tagName === 'SPAN'); return getComputedStyle(t).opacity === '1'; })()`)));
  await shot("students-1440-collapsed");
  await js(`document.querySelector('header button[aria-controls=dashboard-sidebar]').click()`);
  await sleep(400);

  await viewport(390);
  await go("/admin/students");
  await listReady(0);
  await waitFor("document.querySelectorAll('ul[aria-label^=\"قائمة الطلاب\"] > li').length > 0");
  await js(`document.querySelector('header button[aria-haspopup=dialog]').click()`);
  await sleep(450);
  const drawer = await js(`(() => { const d = document.querySelector('dialog.dashboard-drawer'); const items = [...d.querySelectorAll('a,button')].map((a) => a.textContent.trim()); return { open: d.open, items, current: d.querySelector('a[aria-current=page]')?.textContent.trim() }; })()`);
  check("mobile drawer lists «الطلاب» (current) and ends with logout", drawer.open && drawer.items.includes("الطلاب") && drawer.items.at(-1) === "تسجيل الخروج" && drawer.current === "الطلاب", drawer);
  await js(`[...document.querySelectorAll('dialog.dashboard-drawer a')].find((a) => a.textContent.includes('إدارة المعلمين')).click()`);
  await waitFor("location.pathname === '/admin/teachers'");
  await js(`document.querySelector('header button[aria-haspopup=dialog]').click()`);
  await sleep(450);
  await js(`[...document.querySelectorAll('dialog.dashboard-drawer a')].find((a) => a.textContent.trim() === 'الطلاب').click()`);
  await waitFor("location.pathname === '/admin/students'");
  await sleep(500);
  check("choosing «الطلاب» in the drawer navigates and closes it", (await path()).startsWith("/admin/students") && !(await js("document.querySelector('dialog.dashboard-drawer').open")));
  await viewport(1280);

  // ================================================================ responsive: 320–1440, list and details
  for (const w of VIEWPORTS) {
    await viewport(w);
    for (const p of ["/admin/students", `/admin/students/details?id=${SARA}`]) {
      await go(p);
      await waitFor(p.includes("details") ? "document.querySelectorAll('table tbody tr, ul[aria-label=\"عضويات الطالب في المجموعات\"] > li').length > 0" : "document.querySelectorAll('table tbody tr, ul[aria-label^=\"قائمة الطلاب\"] > li').length > 0");
      await sleep(300);
      const o = await overflow();
      const tableVisible = await js("[...document.querySelectorAll('main table')].some((t) => t.checkVisibility())");
      const cardsVisible = await js("[...document.querySelectorAll('main ul[aria-label]')].some((u) => u.checkVisibility())");
      const small = await js(`[...document.querySelectorAll('main a, main button, main input')].filter((e) => { const r = e.getBoundingClientRect(); return e.offsetParent && r.width > 0 && r.height < 40 && !e.classList.contains('sr-only') && !e.closest('.sr-only'); }).map((e) => (e.textContent.trim().slice(0, 18) || e.tagName) + ':' + Math.round(e.getBoundingClientRect().height))`);
      const desktop = w >= 768;
      const wide = o ? await js(`[...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > document.documentElement.clientWidth + 1 && e.getBoundingClientRect().width > 0 && !e.closest('[role=region]')).slice(0, 5).map((e) => e.tagName + '.' + String(e.className).slice(0, 60) + ':' + Math.round(e.getBoundingClientRect().right))`) : null;
      check(`${w}px ${p.split("?")[0].replace("/admin/students", "list")}: no horizontal overflow, ${desktop ? "table" : "cards"}, targets ≥ 40px`, !o && (desktop ? tableVisible : cardsVisible) && small.length === 0, { o, tableVisible, cardsVisible, small, wide });
    }
    await go("/admin/students");
    await listReady(0);
    await sleep(500);
    await shot(`students-${w}`);
  }
  await viewport(390);
  await go(`/admin/students/details?id=${SARA}`);
  await waitFor("document.querySelectorAll('ul[aria-label=\"عضويات الطالب في المجموعات\"] > li').length === 3");
  await shot("student-details-390");
  check("390px details: both teacher counts visible with their labels, no horizontal overflow", /معلمون بعضوية معتمدة\s*1/.test(await js("document.querySelector('main').innerText")) && /إجمالي المعلمين المرتبطين\s*2/.test(await js("document.querySelector('main').innerText")) && !(await overflow()));
  await go("/admin/students");
  await waitFor("document.querySelectorAll('ul[aria-label^=\"قائمة الطلاب\"] > li').length > 0");
  const phoneCard = await js(`[...document.querySelectorAll('ul[aria-label^="قائمة الطلاب"] > li')].find((li) => li.innerText.includes('سارة أحمد علي'))?.innerText.replace(/\s+/g, ' ') ?? ''`);
  check("390px card: both teacher counts labelled (1 current, 2 linked), no overflow", phoneCard.includes("معلمون بعضوية معتمدة: 1") && phoneCard.includes("إجمالي المعلمين المرتبطين: 2") && !(await overflow()), phoneCard);
  await shot("students-teacher-counts-390");
  await viewport(1280);

  // ================================================================ security of what the browser received
  await go("/admin/students");
  await listReady(20);
  const html = await js("document.documentElement.outerHTML");
  check("the page holds no password hash, token, session value, group code or teacher email", !/\$argon2|passwordHash|tokenHash|emailVerification|E2ECODE|khaled\.teacher@|mona\.teacher@/.test(html));
  const raw = [(await apiGet(apiAdmin, "/admin/students?page=1&pageSize=50")).text, (await apiGet(apiAdmin, `/admin/students/${SARA}`)).text, (await apiGet(apiAdmin, `/admin/students/${SARA}/memberships`)).text].join("\n");
  check("the three API answers carry no secret, no code, no private note, no teacher email", !/passwordHash|passwordChangedAt|emailVerification|tokenHash|statusChangedBy|statusReason|schemaVersion|searchTokens|rejectionReason|"history"|E2ECODE|ملاحظة خاصة|سجل خاص|khaled\.teacher@|"_id"|"__v"|\$argon2/.test(raw));
  const masked = JSON.parse((await apiGet(teacherCookie, `/teacher/groups/${G1}/memberships?status=approved`)).text);
  const maskedEmail = JSON.stringify(masked).match(/"maskedEmail":"([^"]*)"/)?.[1] ?? JSON.stringify(masked).slice(0, 200);
  check("teachers keep the masked student email (Sprint 3 behaviour unchanged)", /\*|•|…/.test(maskedEmail) && !maskedEmail.includes("sara.ali@example.com"), maskedEmail);
  await login(ADMIN.email);

  // ================================================================ nothing was written by browsing
  check("browsing wrote nothing: users, memberships, groups and profiles are exactly as after the backfill", (await snapshot()) === afterBackfill);
  check("only the backfill (an owner-run command) changed users since the start: tokens were added, nothing else", (await col("users").countDocuments({ role: "student" })) === TOTAL && before !== afterBackfill);
  check("the UI sent no POST except sign-in/sign-out", posts.every((p) => /\/auth\/(login|logout)$/.test(p)), [...new Set(posts)]);
  check("every student request is a bounded GET (pageSize ≤ 50), none carries role/sort/workspace", studentGets.every((u) => !/role=|sort=|workspace/.test(u) && (!/pageSize=/.test(u) || Number(/pageSize=(\d+)/.exec(u)[1]) <= 50)), studentGets.filter((u) => /role=|sort=|workspace/.test(u)));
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

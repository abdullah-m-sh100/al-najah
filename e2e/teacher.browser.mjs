// UI-REDESIGN-03 — the teacher dashboard in a real Chrome: production Next.js (:3100, built for the isolated API) →
// isolated copy of the compiled API (:4100) → a "*_test" database (emptied and seeded here; never alnajah_dev).
// Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/teacher.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, APP, BACK, PASSWORD, TEST_URI, assertPortsFree, chromePath, connectTestDatabase, mongoose, prepareApiCopy, readOutbox, seedUser, sleep, startApi, startWeb, waitForStack } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-teacher-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9386);
const VIEWPORTS = [320, 375, 390, 768, 1024, 1280, 1440];
const { ObjectId } = mongoose.Types;

await assertPortsFree();
const col = await connectTestDatabase();
const wipe = () => Promise.all(["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles"].map((c) => col(c).deleteMany({})));
await wipe();
const copy = prepareApiCopy();

// The membership service answers 503 until its indexes exist: create them on the TEST database (idempotent).
const indexes = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "src/maintenance/ensure-indexes.ts", "--scope", "memberships", "--execute"], {
  cwd: BACK,
  encoding: "utf8",
  env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DOTENV_CONFIG_PATH: join(copy.dir, "no-such-env-file"), MONGODB_URI: TEST_URI, NODE_ENV: "development" },
});
if (indexes.status !== 0) {
  console.error("refusing: could not ensure the membership indexes on the test database", indexes.stderr);
  process.exit(2);
}

// ---- seed accounts (test database only)
const TEACHER = { email: "teacher@example.com", fullName: "منى سعيد علي", role: "teacher" };
const teacherId = await seedUser(col, TEACHER);
const otherTeacherId = await seedUser(col, { email: "other@example.com", role: "teacher", fullName: "خالد محمود حسن" });
await seedUser(col, { email: "empty@example.com", role: "teacher", fullName: "معلم بلا مجموعات" });
await seedUser(col, { email: "admin@example.com", role: "admin", fullName: "سارة عبد الله" });
await seedUser(col, { email: "student@example.com", role: "student", fullName: "ليلى أحمد" });
const pendingTeacher = await seedUser(col, { email: "pending@example.com", role: "teacher", fullName: "معلم قيد المراجعة" });
await col("users").updateOne({ _id: pendingTeacher }, { $set: { status: "pending_approval" } });
const rejectedTeacher = await seedUser(col, { email: "rejected@example.com", role: "teacher", fullName: "معلم مرفوض" });
await col("users").updateOne({ _id: rejectedTeacher }, { $set: { status: "rejected", statusReason: "بيانات غير مكتملة" } });

/** Approved student accounts, inserted in one batch (they never log in here). */
async function seedStudents(prefix, count) {
  const at = new Date(Date.now() - 86_400_000);
  const docs = Array.from({ length: count }, (_, i) => ({
    _id: new ObjectId(), fullName: `${prefix} ${i + 1}`, email: `${prefix.replace(/\s/g, "")}${i}@example.com`.replace(/[^\x00-\x7F]/g, "s"), phone: null,
    passwordHash: "not-used-by-this-suite", passwordChangedAt: at, role: "student", status: "approved", statusReason: null, statusChangedAt: null, statusChangedBy: null,
    emailVerifiedAt: at, emailVerification: { tokenHash: null, expiresAt: null, lastSentAt: null, sendCount: 0, windowStartedAt: null }, lastLoginAt: null, schemaVersion: 1, createdAt: at, updatedAt: at,
  }));
  docs.forEach((d, i) => { d.email = `st-${prefix.length}-${count}-${i}-${d._id.toString().slice(-6)}@example.com`; });
  await col("users").insertMany(docs);
  return docs.map((d) => d._id);
}
/** Memberships consistent with the service: history, timestamps, and a SEAT in the group for every approved one. */
async function seedMemberships(groupId, owner, studentIds, status, minutesAgo = 60) {
  const docs = studentIds.map((studentId, i) => {
    const at = new Date(Date.now() - (minutesAgo + i) * 60_000);
    const history = [{ status: "pending", at, actor: "student", reason: null }];
    if (status === "approved") history.push({ status: "approved", at, actor: "teacher", reason: null });
    return {
      _id: new ObjectId(), groupId, studentId, teacherId: owner, status, removedBy: null, requestedAt: at, statusChangedAt: at,
      statusChangedBy: status === "pending" ? studentId : owner, rejectionReason: null, requestCount: 1, history, schemaVersion: 1, createdAt: at, updatedAt: at,
    };
  });
  if (docs.length) await col("memberships").insertMany(docs);
  if (status === "approved" && docs.length) await col("groups").updateOne({ _id: groupId }, { $push: { seats: { $each: docs.map((d) => ({ membershipId: d._id, reservedAt: d.requestedAt })) } } });
  return docs.map((d) => d._id);
}

const api = startApi(copy.dir);
const web = startWeb();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-teacher-chrome-"));
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 400)}`); };
const blockedDev = [];
const posts = [];
const gets = [];
const exceptions = [];
let mocks = [];

async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], body: await r.json() };
}
const apiPost = async (cookie, path, body = {}) => (await fetch(API + path, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) })).json();

try {
  await waitForStack({ web: true });

  // Groups through the real API (real codes, real ownership).
  const { cookie: tCookie } = await apiLogin(TEACHER.email);
  const g1 = (await apiPost(tCookie, "/teacher/groups", { name: "الرياضيات للصف العاشر", description: "شرح منظم للجبر والهندسة مع تمارين أسبوعية." })).data.group;
  const g2 = (await apiPost(tCookie, "/teacher/groups", { name: "الفيزياء للصف الحادي عشر" })).data.group;
  const g3 = (await apiPost(tCookie, "/teacher/groups", { name: "الكيمياء العامة" })).data.group;
  const { cookie: oCookie } = await apiLogin("other@example.com");
  const foreign = (await apiPost(oCookie, "/teacher/groups", { name: "مجموعة معلم آخر" })).data.group;

  // G1: 3 pending + 2 approved. G2 (capacity): 199 approved + 3 pending. G3: empty. Foreign group: 2 pending.
  const g1Id = new ObjectId(g1.id), g2Id = new ObjectId(g2.id), foreignId = new ObjectId(foreign.id);
  const g1Pending = await seedMemberships(g1Id, teacherId, await seedStudents("طالب منتظر", 3), "pending", 10);
  await seedMemberships(g1Id, teacherId, await seedStudents("طالب مقبول", 2), "approved", 500);
  await seedMemberships(g2Id, teacherId, await seedStudents("طالب سعة", 199), "approved", 1000);
  const g2Pending = await seedMemberships(g2Id, teacherId, await seedStudents("طالب جديد", 3), "pending", 20);
  await seedMemberships(foreignId, otherTeacherId, await seedStudents("طالب آخر", 2), "pending", 30);
  const countBy = (groupId, status) => col("memberships").countDocuments({ groupId, status });

  let ws;
  for (let i = 0; i < 40 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); const u = l.find((t) => t.type === "page")?.webSocketDebuggerUrl; if (u) { const s = new WebSocket(u); await new Promise((r, j) => { s.onopen = r; s.onerror = j; }); ws = s; } } catch {} await sleep(250); }
  let id = 0; const pend = new Map();
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = async (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg.result ?? msg.error); pend.delete(msg.id); return; }
    if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.url.includes("/api/v1/")) (msg.params.request.method === "POST" ? posts : gets).push(new URL(msg.params.request.url).pathname + new URL(msg.params.request.url).search);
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
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }, { urlPattern: "*localhost:4100/api/v1/teacher/*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: APP + url }); await sleep(900); };
  const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const path = () => js("location.pathname + location.search");
  const has = (t) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.checkVisibility() && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  // Deterministic synchronisation for dialogs: wait for the element itself (visible and enabled) instead of sleeping a fixed time.
  const clickWhenReady = async (sel, t, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await clickText(sel, t)) return true; await sleep(100); } return false; };
  const dialogOpen = (inner = "") => waitFor(`!!document.querySelector(${JSON.stringify(`dialog:modal ${inner}`.trim())})`);
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w, h = 900) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(k === "Enter" ? { text: "\r" } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  const typeText = async (text) => { for (const ch of text) await send("Input.insertText", { text: ch }); await sleep(150); };
  const mouseClick = async (x, y) => { await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }); await sleep(250); };
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(900);
  };
  const settle = async () => { await waitFor("!document.querySelector('[aria-busy=true]') && ![...document.querySelectorAll('[role=status] svg.animate-spin')].some((s) => s.checkVisibility())", 10000); await sleep(500); };
  // The teacher shell specifically (an admin shell would carry «قائمة الإدارة»).
  const TEACHER_SHELL = "!!document.querySelector('.dashboard-shell nav[aria-label=\"قائمة المعلم\"]')";
  const ANY_SHELL = "!!document.querySelector('.dashboard-shell')";
  const toggleSel = "header button[aria-controls=dashboard-sidebar]";
  const menuSel = "header button[aria-haspopup=dialog]";
  const accountSel = "header [data-dashboard-account]";
  const comboSel = "header input[role=combobox]";
  const visibleH1 = () => js("[...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).map((h) => h.textContent.trim())");

  // ================================================================ access: who gets the teacher dashboard
  await viewport(1280);
  await send("Network.clearBrowserCookies");
  await go("/teacher/groups");
  check("guest on /teacher/groups → /login?next=…, no teacher shell", (await waitFor("location.pathname === '/login'")) && (await path()).includes("next=%2Fteacher%2Fgroups") && !(await js(TEACHER_SHELL)));
  await login("admin@example.com");
  await go("/teacher");
  await waitFor("location.pathname !== '/teacher'");
  check("admin on /teacher → /admin, teacher shell never rendered (not even hidden)", (await path()).startsWith("/admin") && !(await js(TEACHER_SHELL)), await path());
  await login("student@example.com");
  await go("/teacher/groups");
  await waitFor("!location.pathname.startsWith('/teacher')");
  check("student on /teacher/groups → away, teacher shell never rendered", !(await path()).startsWith("/teacher") && !(await js(TEACHER_SHELL)), await path());
  await login("pending@example.com");
  await go("/teacher/groups");
  await waitFor("location.pathname === '/teacher/pending-approval'");
  check("pending teacher → pending screen with the public frame, no dashboard shell", (await path()) === "/teacher/pending-approval" && !(await js(ANY_SHELL)) && (await js("!!document.querySelector('header.site-header') && document.querySelectorAll('main').length === 1")));
  const rejected = await apiLogin("rejected@example.com");
  check("rejected teacher cannot sign in (403 ACCOUNT_REJECTED)", rejected.status === 403 && rejected.body.error?.code === "ACCOUNT_REJECTED", rejected.body.error);
  const pendingApi = await fetch(`${API}/teacher/groups`, { headers: { Cookie: (await apiLogin("pending@example.com")).cookie, Origin: APP } });
  check("API refuses groups to a pending teacher (403)", pendingApi.status === 403, pendingApi.status);

  // ================================================================ teacher: shell + home
  await login(TEACHER.email);
  check("teacher login lands on /teacher", (await path()) === "/teacher", await path());
  await has("مرحبًا بك في لوحة المعلم");
  await settle();
  const frame = await js(`({ shell: ${TEACHER_SHELL}, siteHeader: !!document.querySelector('header.site-header'), footer: !!document.querySelector('footer'), mains: document.querySelectorAll('main').length,
    dir: document.documentElement.dir, font: getComputedStyle(document.body).fontFamily, title: document.title, subtitle: document.querySelector('#dashboard-sidebar').innerText.includes('لوحة المعلم') })`);
  check("teacher shell replaces the public frame; one <main>; RTL; Cairo; «لوحة المعلم»", frame.shell && !frame.siteHeader && !frame.footer && frame.mains === 1 && frame.dir === "rtl" && /cairo/i.test(frame.font) && frame.subtitle, frame);
  check("home: one rendered h1 — the welcome", JSON.stringify(await visibleH1()) === JSON.stringify(["مرحبًا بك في لوحة المعلم"]), await visibleH1());
  const geo = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); return { right: Math.round(s.right), width: Math.round(s.width), vw: document.documentElement.clientWidth }; })()`);
  check("sidebar on the RIGHT, ≈264px (same as the admin)", geo.right === geo.vw && geo.width >= 240 && geo.width <= 270, geo);
  const order = await js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { toggle: Math.round(r(${JSON.stringify(toggleSel)}).left), search: Math.round(r(${JSON.stringify(comboSel)}).left), account: Math.round(r(${JSON.stringify(accountSel)}).left), title: document.querySelector('header p').textContent }; })()`);
  check("header RTL order: toggle+title, search, identity; title «لوحة التحكم»", order.toggle > order.search && order.search > order.account && order.title === "لوحة التحكم", order);
  const nav = await js("[...document.querySelectorAll('#dashboard-sidebar nav a')].map((a) => [a.textContent.trim(), a.getAttribute('href'), a.getAttribute('aria-current')])");
  check("sidebar: exactly «لوحة التحكم» and «مجموعاتي», home is current", JSON.stringify(nav) === JSON.stringify([["لوحة التحكم", "/teacher", "page"], ["مجموعاتي", "/teacher/groups", null]]), nav);
  const identity = await js(`(() => { const a = document.querySelector(${JSON.stringify(accountSel)}); return { text: a.innerText, controls: a.querySelectorAll('button,a,[tabindex]').length }; })()`);
  check("identity: the session's name and «معلم», not a control", identity.text.includes(TEACHER.fullName) && identity.text.includes("معلم") && identity.controls === 0, identity);

  const stat = await js(`[...document.querySelectorAll('[aria-labelledby=teacher-overview-title] li')].map((li) => li.querySelector('.tabular-nums')?.textContent.trim())`);
  const dbPending = await col("memberships").countDocuments({ teacherId, status: "pending" });
  const dbApproved = await col("memberships").countDocuments({ teacherId, status: "approved" });
  check("overview: groups / pending / approved equal the server's numbers (all groups loaded)", JSON.stringify(stat) === JSON.stringify(["3", String(dbPending), String(dbApproved)]), { stat, dbPending, dbApproved });
  const recent = await js(`[...document.querySelectorAll('[aria-labelledby=teacher-recent-title] li')].map((li) => ({ name: li.querySelector('a').textContent, cap: li.querySelector('[data-testid=group-capacity]')?.textContent, state: li.innerText }))`);
  check("recent groups: newest first, each with its real capacity", recent.length === 3 && recent[0].name === "الكيمياء العامة" && recent[1].cap === "الطلاب المقبولون: 199 من 200" && recent[1].state.includes("اقتربت من الاكتمال") && recent[2].cap === "الطلاب المقبولون: 2 من 200", recent);
  const homeGets = gets.filter((g) => g.startsWith("/api/v1/teacher/"));
  check("home data is bounded: 1 groups request (page 1) + 1 one-row queue request per group", homeGets.filter((g) => g.startsWith("/api/v1/teacher/groups?page=1&pageSize=6")).length >= 1 && homeGets.filter((g) => g.includes("/memberships?status=pending&page=1&pageSize=1")).length === 3 && !homeGets.some((g) => /page=[2-9]/.test(g)), homeGets);
  const reqLink = await js("[...document.querySelectorAll('[aria-labelledby=teacher-quick-title] a')].map((a) => a.getAttribute('href'))");
  check("quick actions: create, groups, and requests of a real group that has some", reqLink[0] === "/teacher/groups/new" && reqLink[1] === "/teacher/groups" && /^\/teacher\/groups\/students\?id=[0-9a-f]{24}$/.test(reqLink[2]), reqLink);
  await shot("teacher-home-1280");

  // ================================================================ search
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await sleep(200);
  check("search: focus lists the 3 teacher pages; placeholder is scoped", (await js("document.querySelectorAll('header [role=option]').length")) === 3 && (await js(`document.querySelector(${JSON.stringify(comboSel)}).placeholder`)) === "ابحث عن صفحة...");
  await typeText("انشاء");
  await key("ArrowDown", "ArrowDown", 40);
  await key("Enter", "Enter", 13);
  await waitFor("location.pathname === '/teacher/groups/new'");
  check("«انشاء» + ↓ + Enter → create page; header «إنشاء مجموعة»; «مجموعاتي» current", (await path()) === "/teacher/groups/new" && (await js("document.querySelector('header p').textContent")) === "إنشاء مجموعة" && (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "مجموعاتي");
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await typeText("مدفوعات");
  check("no match → empty state", await has("لا توجد صفحة مطابقة."));
  await key("Escape", "Escape", 27);
  check("Escape closes the results", (await js(`document.querySelector(${JSON.stringify(comboSel)}).getAttribute('aria-expanded')`)) === "false");
  await key("Escape", "Escape", 27);

  // ================================================================ create a group
  await shot("teacher-create-1280");
  await clickText("form button[type=submit]", "إنشاء المجموعة");
  await sleep(300);
  check("create: empty name is caught in the form (no request)", (await js("document.querySelector('input[name=name]').getAttribute('aria-invalid') === 'true'")) && !posts.some((p) => p === "/api/v1/teacher/groups"));
  await fill("input[name=name]", "اللغة العربية للصف التاسع");
  await fill("textarea[name=description]", "قواعد ونصوص وتعبير.");
  await clickText("form button[type=submit]", "إنشاء المجموعة");
  await waitFor("location.pathname === '/teacher/groups/details'");
  await has("تم إنشاء المجموعة بنجاح");
  const created = await col("groups").findOne({ teacherId, name: "اللغة العربية للصف التاسع" });
  check("create → details with the success notice; group stored with a server code", !!created && /^[A-Z0-9]{8}$/.test(created.code) && (await js("document.querySelector('header p').textContent")) === "تفاصيل المجموعة", created?.code);
  check("details: the code is shown as XXXX-XXXX", await has(`${created.code.slice(0, 4)}-${created.code.slice(4)}`));
  await clickText("button", "نسخ رمز الانضمام");
  check("copy button gives an honest result (copied, or the code selected for manual copy)", await waitFor("document.body.innerText.includes('تم نسخ رمز الانضمام') || document.body.innerText.includes('انسخه يدويًا')"));

  // ================================================================ groups list + isolation
  await go("/teacher/groups");
  await waitFor("document.querySelectorAll('article').length > 0");
  const cards = await js("[...document.querySelectorAll('main article')].filter((a) => a.checkVisibility()).map((a) => a.querySelector('h2').textContent)");
  check("list: the teacher's 4 groups as cards, never another teacher's group", cards.length === 4 && !cards.includes("مجموعة معلم آخر") && cards[0] === "اللغة العربية للصف التاسع", cards);
  const listH1 = await js("(() => { const h = [...document.querySelectorAll('h1')].filter((x) => x.checkVisibility()); return h.map((x) => ({ t: x.textContent, w: Math.round(x.getBoundingClientRect().width) })); })()");
  check("list: one h1 «مجموعاتي التعليمية» for AT only (the header shows it)", listH1.length === 1 && listH1[0].t === "مجموعاتي التعليمية" && listH1[0].w <= 1, listH1);
  const cardActions = await js("[...document.querySelector('main article').querySelectorAll('a')].map((a) => a.getAttribute('href'))");
  check("each card: details and «إدارة الطلاب» of that group", cardActions.some((h) => /^\/teacher\/groups\/details\?id=/.test(h)) && cardActions.some((h) => /^\/teacher\/groups\/students\?id=/.test(h)), cardActions);
  await shot("teacher-groups-1280");
  await go(`/teacher/groups/details?id=${foreign.id}`);
  check("another teacher's group → «not found» (same as a missing group)", await has("لم يتم العثور على هذه المجموعة"));
  await go(`/teacher/groups/students?id=${foreign.id}`);
  check("another teacher's students page → «not found», no names", (await has("لم يتم العثور على هذه المجموعة")) && !(await js("document.body.innerText.includes('طالب آخر')")));
  const foreignApi = await fetch(`${API}/teacher/groups/${foreign.id}/memberships`, { headers: { Cookie: tCookie, Origin: APP } });
  check("API: another teacher's memberships → 404", foreignApi.status === 404, foreignApi.status);

  // network failure on the list → message + retry
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/teacher/groups?page="), fail: true }];
  await go("/teacher/groups");
  const failed = await has("تعذّر تحميل البيانات.");
  mocks = [];
  await clickText("button", "إعادة المحاولة");
  check("list network error → message, then «إعادة المحاولة» loads it", failed && (await waitFor("document.querySelectorAll('main article').length > 0")));

  // ================================================================ group details summary
  await go(`/teacher/groups/details?id=${g1.id}`);
  await settle();
  const sum = await js("(() => { const s = document.querySelector('[aria-labelledby=group-students-summary]'); return { pending: s.querySelector('.tabular-nums')?.textContent, cap: s.querySelector('[data-testid=group-capacity]')?.textContent, meter: s.querySelector('[role=meter]')?.getAttribute('aria-valuenow') }; })()");
  check("details summary: pending and approved/200 from the server", sum.pending === "3" && sum.cap === "الطلاب المقبولون: 2 من 200" && sum.meter === "2", sum);
  check("details: one rendered h1 — the group name", JSON.stringify(await visibleH1()) === JSON.stringify([g1.name]), await visibleH1());
  await shot("teacher-details-1280");

  // ================================================================ students: approve, reject, remove
  await go(`/teacher/groups/students?id=${g1.id}`);
  await settle();
  check("students: header «طلاب المجموعة», h1 names the group, pending tab", (await js("document.querySelector('header p').textContent")) === "طلاب المجموعة" && (await visibleH1())[0]?.includes(g1.name) && (await js("document.querySelector('[role=group] button[aria-pressed=true]').textContent")) === "طلبات الانضمام");
  check("students: masked e-mails only", await js("[...document.querySelectorAll('main ul li bdi')].every((b) => b.textContent.includes('*'))"));
  await shot("teacher-students-1280");
  await clickWhenReady("main ul li button", "قبول");
  check("approve opens a modal confirmation", await dialogOpen());
  await js("(() => { const b = document.querySelector('dialog:modal button[type=submit]'); b.click(); b.click(); })()");
  await has("تم قبول");
  check("approve → one request, database approved", posts.filter((p) => p.endsWith("/approve")).length === 1 && (await countBy(g1Id, "approved")) === 3);
  await clickWhenReady("main ul li button", "رفض");
  await dialogOpen("textarea[name=reason]");
  await fill("dialog textarea[name=reason]", "الرمز وصل بالخطأ");
  // The reason must be in the field (and the confirm button enabled) before confirming.
  await waitFor(`document.querySelector('dialog textarea[name=reason]')?.value === ${JSON.stringify("الرمز وصل بالخطأ")}`);
  await clickWhenReady("dialog button[type=submit]", "تأكيد الرفض");
  await has("تم رفض");
  const rejectedM = await col("memberships").findOne({ groupId: g1Id, status: "rejected" });
  check("reject with a reason → database rejected + reason", rejectedM?.rejectionReason === "الرمز وصل بالخطأ", rejectedM?.rejectionReason);
  await clickText("[role=group] button", "الطلاب المقبولون");
  await waitFor("[...document.querySelectorAll('main ul li button')].some((b) => b.textContent.includes('إزالة'))");
  await clickWhenReady("main ul li button", "إزالة من المجموعة");
  await dialogOpen();
  await clickWhenReady("dialog button[type=submit]", "تأكيد الإزالة");
  await has("من المجموعة.");
  check("remove an approved student → database removed (by teacher)", (await col("memberships").countDocuments({ groupId: g1Id, status: "removed", removedBy: "teacher" })) === 1);
  check("decision notices reach the isolated outbox only", readOutbox(copy.outbox).filter((m) => m.kind === "membership_decision").length === 2);

  // ================================================================ capacity: 199/200 → 409 → full
  await go(`/teacher/groups/students?id=${g2.id}`);
  await settle();
  const near = await js("(() => { const m = document.querySelector('[role=meter]'); return { text: document.querySelector('[data-testid=group-capacity]').textContent, state: m.closest('section').innerText, now: m.getAttribute('aria-valuenow'), max: m.getAttribute('aria-valuemax'), valuetext: m.getAttribute('aria-valuetext') }; })()");
  check("199/200: «اقتربت من الاكتمال», remaining seat in words, accessible meter", near.text === "الطلاب المقبولون: 199 من 200" && near.state.includes("اقتربت من الاكتمال") && near.state.includes("بقي مقعد واحد") && near.now === "199" && near.max === "200" && near.valuetext.includes("199 من 200"), near);
  await shot("teacher-capacity-near-1280");
  // Someone fills the last seat meanwhile (another tab): the UI still shows 199 and offers «قبول».
  // The OLDEST request (last row) is approved elsewhere; the UI then approves the newest one (first row).
  await apiPost(tCookie, `/teacher/memberships/${g2Pending[2]}/approve`);
  await clickWhenReady("main ul li button", "قبول");
  await dialogOpen();
  await clickWhenReady("dialog button[type=submit]", "تأكيد القبول");
  check("409 GROUP_CAPACITY_REACHED → message, list refreshed, nothing approved beyond 200", (await has("اكتمل عدد الطلاب المقبولين في المجموعة قبل تنفيذ القبول")) && (await countBy(g2Id, "approved")) === 200);
  await settle();
  const full = await js("(() => ({ text: document.querySelector('[data-testid=group-capacity]').textContent, state: document.querySelector('[role=meter]').closest('section').innerText, approveDisabled: [...document.querySelectorAll('main ul li button')].filter((b) => b.textContent.trim() === 'قبول').every((b) => b.disabled) }))()");
  check("200/200: «اكتملت المجموعة» in words, every «قبول» disabled", full.text === "الطلاب المقبولون: 200 من 200" && full.state.includes("اكتملت المجموعة") && full.approveDisabled, full);
  await shot("teacher-capacity-full-1280");

  // ================================================================ collapse / expand
  await go("/teacher");
  await settle();
  const before = await js("Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width)");
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(450);
  const col1 = await js(`({ mode: document.querySelector('.dashboard-shell').dataset.sidebar, width: Math.round(document.getElementById('dashboard-sidebar').getBoundingClientRect().width), main: Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width), label: document.querySelector(${JSON.stringify(toggleSel)}).getAttribute('aria-label'), names: [...document.querySelectorAll('#dashboard-sidebar nav a, #dashboard-sidebar button')].map((a) => a.textContent.trim()) })`);
  check("collapse: ≈76px rail, content gains the space, «إظهار القائمة الجانبية», names kept", col1.mode === "collapsed" && col1.width <= 80 && col1.main - before >= 150 && col1.label === "إظهار القائمة الجانبية" && col1.names.join("|") === "لوحة التحكم|مجموعاتي|تسجيل الخروج", { before, ...col1 });
  await shot("teacher-home-collapsed-1280");
  const storage = await js("Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])");
  check("only the teacher's own UI key in localStorage", JSON.stringify(storage) === JSON.stringify([["alnajah.teacher.sidebar", "collapsed"]]), storage);
  await go("/teacher/groups");
  check("collapsed preference persists", (await js("document.querySelector('.dashboard-shell').dataset.sidebar")) === "collapsed");
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(400);
  const logoutPos = await js("(() => { const items = [...document.getElementById('dashboard-sidebar').querySelectorAll('a,button')]; const r = items.at(-1).getBoundingClientRect(); return { last: items.at(-1).textContent.trim(), gap: Math.round(innerHeight - r.bottom) }; })()");
  check("logout is the last sidebar control, at its very bottom", logoutPos.last === "تسجيل الخروج" && logoutPos.gap <= 24, logoutPos);

  // ================================================================ mobile drawer
  await viewport(390, 844);
  await go("/teacher");
  await settle();
  check("mobile: rail and collapse toggle hidden, menu button shown", (await js("getComputedStyle(document.getElementById('dashboard-sidebar')).display")) === "none" && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(toggleSel)})).display`)) === "none" && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(menuSel)})).display !== 'none'`)));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).focus(); document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(450);
  const drawer = await js(`(() => { const d = document.querySelector('dialog.dashboard-drawer'); const r = d.getBoundingClientRect(); const items = [...d.querySelectorAll('a,button')]; const l = items.at(-1).getBoundingClientRect(); return { modal: d.matches(':modal'), right: Math.round(r.right), vw: innerWidth, focus: d.contains(document.activeElement), last: items.at(-1).textContent.trim(), gap: Math.round(innerHeight - l.bottom), text: d.innerText }; })()`);
  check("drawer: modal from the right, focus inside, identity above logout at the bottom", drawer.modal && drawer.right === drawer.vw && drawer.focus && drawer.last === "تسجيل الخروج" && drawer.gap <= 24 && drawer.text.includes(TEACHER.fullName) && drawer.text.includes("لوحة المعلم"), drawer);
  await shot("teacher-drawer-390");
  await key("Escape", "Escape", 27);
  await sleep(350);
  check("Escape closes the drawer; focus returns to the menu button", !(await js("document.querySelector('dialog.dashboard-drawer').open")) && (await js(`document.activeElement === document.querySelector(${JSON.stringify(menuSel)})`)));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await mouseClick(10, 420);
  check("backdrop click closes the drawer", !(await js("document.querySelector('dialog.dashboard-drawer').open")));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await js(`[...document.querySelectorAll('dialog.dashboard-drawer a')].find((a) => a.textContent.includes('مجموعاتي')).click()`);
  await waitFor("location.pathname === '/teacher/groups'");
  await sleep(350);
  check("choosing a page closes the drawer and navigates", !(await js("document.querySelector('dialog.dashboard-drawer').open")));

  // ================================================================ empty state (a teacher without groups)
  await viewport(1280);
  await login("empty@example.com");
  await settle();
  check("no groups: «لم تنشئ أي مجموعة بعد» with a real «إنشاء» action, count 0", (await has("لم تنشئ أي مجموعة بعد")) && (await js("[...document.querySelectorAll('main a')].some((a) => a.getAttribute('href') === '/teacher/groups/new')")) && (await js("document.querySelector('[aria-labelledby=teacher-overview-title] li .tabular-nums')?.textContent.trim()")) === "0");
  await shot("teacher-empty-1280");

  // ================================================================ owner review screenshots
  await login(TEACHER.email);
  const setMode = (mode) => js(`localStorage.setItem('alnajah.teacher.sidebar', '${mode}')`);
  const pages = [["home", "/teacher"], ["groups", "/teacher/groups"], ["create", "/teacher/groups/new"], ["details", `/teacher/groups/details?id=${g1.id}`], ["students", `/teacher/groups/students?id=${g1.id}`]];
  for (const w of [1440, 1280]) {
    await viewport(w, 900);
    for (const mode of ["expanded", "collapsed"]) {
      await setMode(mode);
      for (const [name, p] of pages) {
        await go(p);
        await settle();
        await shot(`review-${w}-${mode}-${name}`);
      }
    }
  }
  await setMode("expanded");
  for (const w of [390, 320]) {
    await viewport(w, 844);
    for (const [name, p] of pages) {
      await go(p);
      await settle();
      await shot(`review-${w}-${name}`);
    }
    await go("/teacher");
    await settle();
    await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
    await sleep(500);
    await shot(`review-${w}-drawer`);
    await key("Escape", "Escape", 27);
  }

  // ================================================================ responsive sweep
  for (const w of VIEWPORTS) {
    await viewport(w);
    for (const [name, p] of [...pages, ["capacity", `/teacher/groups/students?id=${g2.id}`]]) {
      await go(p);
      await settle();
      const o = await overflow();
      const clipped = await js("[...document.querySelectorAll('.dashboard-shell h1, .dashboard-shell h2, .dashboard-shell p, .dashboard-shell button, .dashboard-shell a')].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 1 && (r.left < -1 || r.right > document.documentElement.clientWidth + 1); }).map((e) => e.textContent.trim().slice(0, 20)).slice(0, 3)");
      const small = await js("[...document.querySelectorAll('.dashboard-shell button, .dashboard-shell a, .dashboard-shell input')].filter((e) => { const r = e.getBoundingClientRect(); return e.checkVisibility() && r.width > 1 && r.height < 40 && !e.classList.contains('sr-only'); }).map((e) => e.textContent.trim().slice(0, 16) + ':' + Math.round(e.getBoundingClientRect().height)).slice(0, 4)");
      check(`${w}px ${name}: no overflow, nothing clipped, targets ≥ 40px`, !o && clipped.length === 0 && small.length === 0, { o, clipped, small });
    }
  }

  // ================================================================ logout
  await viewport(1280);
  await go("/teacher");
  await settle();
  const before2 = posts.filter((p) => p.endsWith("/auth/logout")).length;
  await js("[...document.querySelectorAll('#dashboard-sidebar button')].find((b) => b.textContent.includes('تسجيل الخروج')).click()");
  await waitFor("location.pathname === '/login'");
  check("sidebar logout → POST /auth/logout → /login", posts.filter((p) => p.endsWith("/auth/logout")).length === before2 + 1 && (await path()).startsWith("/login"));
  await go("/teacher/groups");
  await waitFor("location.pathname === '/login'");
  check("after logout the teacher area is closed (session invalidated)", (await path()).startsWith("/login"));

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

// UI-REDESIGN-04 — the student dashboard in a real Chrome: production Next.js (:3100, built for the isolated API) →
// isolated copy of the compiled API (:4100) → a "*_test" database (emptied and seeded here; never alnajah_dev).
// Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/student.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, APP, PASSWORD, assertPortsFree, chromePath, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, seedUser, sleep, startApi, startWeb, waitForStack } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-student-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9387);
const VIEWPORTS = [320, 375, 390, 768, 1024, 1280, 1440];
const { ObjectId } = mongoose.Types;

await assertPortsFree();
const col = await connectTestDatabase();
const wipe = () => Promise.all(["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "lessons", "lessonAttachments"].map((c) => col(c).deleteMany({})));
await wipe();
const copy = prepareApiCopy();
ensureTestIndexes(); // the API copy runs in development mode, where nothing creates indexes by itself

// ---- seed accounts (test database only)
const teacherId = await seedUser(col, { email: "teacher@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "admin@example.com", role: "admin", fullName: "سارة عبد الله" });
const SARA = { email: "sara@example.com", fullName: "سارة أحمد علي" };
const saraId = await seedUser(col, { email: SARA.email, role: "student", fullName: SARA.fullName });
const omarId = await seedUser(col, { email: "omar@example.com", role: "student", fullName: "عمر خالد حسن" });
const linaId = await seedUser(col, { email: "lina@example.com", role: "student", fullName: "لينا سمير فؤاد" });
await seedUser(col, { email: "layla@example.com", role: "student", fullName: "ليلى أحمد" });
const noraId = await seedUser(col, { email: "nora@example.com", role: "student", fullName: "نورة يوسف" });
// A student account is complete only with its adult profile (the API answers «بيانات حسابك غير مكتملة» without it).
const profileAt = new Date(Date.now() - 86_400_000);
const studentIds = [saraId, omarId, linaId, noraId, (await col("users").findOne({ email: "layla@example.com" }))._id];
await col("studentProfiles").insertMany(studentIds.map((userId) => ({ userId, ageCategory: "adult", ageAssurance: "self_declared", ageDeclaredAt: profileAt, schemaVersion: 1, createdAt: profileAt, updatedAt: profileAt })));

/** One membership, consistent with the service (history, timestamps and a SEAT for an approved one). */
async function seedMembership({ groupId, studentId, status, removedBy = null, reason = null, minutesAgo = 60 }) {
  const at = new Date(Date.now() - minutesAgo * 60_000);
  const history = [{ status: "pending", at, actor: "student", reason: null }];
  if (status !== "pending") history.push({ status, at, actor: status === "removed" && removedBy === "student" ? "student" : "teacher", reason });
  const doc = {
    _id: new ObjectId(), groupId, studentId, teacherId, status, removedBy, requestedAt: at, statusChangedAt: at,
    statusChangedBy: status === "pending" ? studentId : teacherId, rejectionReason: reason, requestCount: 1, history, schemaVersion: 1, createdAt: at, updatedAt: at,
  };
  await col("memberships").insertOne(doc);
  if (status === "approved") await col("groups").updateOne({ _id: groupId }, { $push: { seats: { membershipId: doc._id, reservedAt: at } } });
  return doc._id;
}

const api = startApi(copy.dir);
const web = startWeb();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-student-chrome-"));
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
const apiGet = (cookie, path) => fetch(API + path, { headers: { Origin: APP, Cookie: cookie } });

try {
  await waitForStack({ web: true });

  const { cookie: tCookie } = await apiLogin("teacher@example.com");
  const g1 = (await apiPost(tCookie, "/teacher/groups", { name: "الرياضيات للصف العاشر" })).data.group;
  const g2 = (await apiPost(tCookie, "/teacher/groups", { name: "الفيزياء للصف الحادي عشر" })).data.group;
  const g3 = (await apiPost(tCookie, "/teacher/groups", { name: "الكيمياء العامة" })).data.group;
  const g1Id = new ObjectId(g1.id), g2Id = new ObjectId(g2.id), g3Id = new ObjectId(g3.id);

  // Sara: approved in g1, pending in g2, rejected (with a reason) in g3. Omar: removed by the teacher. Lina: left. Nora: pending only.
  const saraG1 = await seedMembership({ groupId: g1Id, studentId: saraId, status: "approved" });
  await seedMembership({ groupId: g2Id, studentId: saraId, status: "pending", minutesAgo: 30 });
  await seedMembership({ groupId: g3Id, studentId: saraId, status: "rejected", reason: "المجموعة مكتملة حاليًا", minutesAgo: 20 });
  await seedMembership({ groupId: g1Id, studentId: omarId, status: "removed", removedBy: "teacher", minutesAgo: 90 });
  await seedMembership({ groupId: g1Id, studentId: linaId, status: "removed", removedBy: "student", minutesAgo: 80 });
  await seedMembership({ groupId: g2Id, studentId: noraId, status: "pending", minutesAgo: 15 });

  // A published lesson in g1 (through the real API) so the content link opens something real.
  const lesson = (await apiPost(tCookie, `/teacher/groups/${g1.id}/lessons`, { title: "الدرس الأول: المعادلات", description: "مقدمة في المعادلات." })).data.lesson;
  await apiPost(tCookie, `/teacher/lessons/${lesson.id}/publish`, { revision: lesson.revision });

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
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }, { urlPattern: "*localhost:4100/api/v1/student/*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: APP + url }); await sleep(900); };
  const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const path = () => js("location.pathname + location.search");
  const has = (t) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.checkVisibility() && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const doubleClickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.checkVisibility() && !x.disabled); if (!b) return false; b.click(); b.click(); return true; })()`);
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w, h = 900) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(k === "Enter" ? { text: "\r" } : {}) }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  const mouseClick = async (x, y) => { await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }); await sleep(250); };
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(900);
  };
  const settle = async () => { await waitFor("!!document.querySelector('#dashboard-main h1') && ![...document.querySelectorAll('[role=status] svg.animate-spin')].some((s) => s.checkVisibility())", 10000); await sleep(400); };
  const STUDENT_SHELL = "!!document.querySelector('.dashboard-shell nav[aria-label=\"قائمة الطالب\"]')";
  const ANY_SHELL = "!!document.querySelector('.dashboard-shell')";
  const toggleSel = "header button[aria-controls=dashboard-sidebar]";
  const menuSel = "header button[aria-haspopup=dialog]";
  const accountSel = "header [data-dashboard-account]";
  const visibleH1 = () => js("[...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).map((h) => h.textContent.trim())");
  const memberships = (filter) => col("memberships").countDocuments(filter);
  const postsTo = (suffix) => posts.filter((p) => p.endsWith(suffix)).length;

  // ================================================================ access: who gets the student dashboard
  await viewport(1280);
  await send("Network.clearBrowserCookies");
  await go("/student");
  check("guest on /student → /login?next=%2Fstudent, no student shell", (await waitFor("location.pathname === '/login'")) && (await path()).includes("next=%2Fstudent") && !(await js(STUDENT_SHELL)), await path());
  await login("teacher@example.com");
  await go("/student");
  await waitFor("!location.pathname.startsWith('/student')");
  check("teacher on /student → /teacher, student shell never rendered", (await path()).startsWith("/teacher") && !(await js(STUDENT_SHELL)), await path());
  await login("admin@example.com");
  await go("/student/groups/content?id=" + g1.id);
  await waitFor("!location.pathname.startsWith('/student')");
  check("admin on a student content page → /admin, no student shell", (await path()).startsWith("/admin") && !(await js(STUDENT_SHELL)), await path());

  // ================================================================ student home
  await login(SARA.email);
  check("student login lands on /student", (await path()) === "/student", await path());
  await has("مرحبًا بك في منصة النجاح");
  await settle();
  const frame = await js(`({ shell: ${STUDENT_SHELL}, siteHeader: !!document.querySelector('header.site-header'), footer: !!document.querySelector('footer'), mains: document.querySelectorAll('main').length,
    dir: document.documentElement.dir, lang: document.documentElement.lang, font: getComputedStyle(document.body).fontFamily, subtitle: document.querySelector('#dashboard-sidebar').innerText.includes('لوحة الطالب') })`);
  check("student shell replaces the public frame; one <main>; RTL; lang ar; Cairo; «لوحة الطالب»", frame.shell && !frame.siteHeader && !frame.footer && frame.mains === 1 && frame.dir === "rtl" && frame.lang === "ar" && /cairo/i.test(frame.font) && frame.subtitle, frame);
  check("home: one rendered h1 — the welcome", JSON.stringify(await visibleH1()) === JSON.stringify(["مرحبًا بك في منصة النجاح"]), await visibleH1());
  const geo = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); return { right: Math.round(s.right), width: Math.round(s.width), vw: document.documentElement.clientWidth }; })()`);
  check("sidebar on the RIGHT, ≈264px (same as the admin and teacher)", geo.right === geo.vw && geo.width >= 240 && geo.width <= 270, geo);
  const order = await js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { toggle: Math.round(r(${JSON.stringify(toggleSel)}).left), account: Math.round(r(${JSON.stringify(accountSel)}).left), title: document.querySelector('header p').textContent, combobox: !!document.querySelector('header input[role=combobox]'), searchButton: !!document.querySelector('header button[aria-controls=dashboard-search-panel]') }; })()`);
  check("header RTL order: toggle + title on the right, identity on the left; title «لوحة التحكم»; no search field", order.toggle > order.account && order.title === "لوحة التحكم" && !order.combobox && !order.searchButton, order);
  const nav = await js("[...document.querySelectorAll('#dashboard-sidebar nav a')].map((a) => [a.textContent.trim(), a.getAttribute('href'), a.getAttribute('aria-current')])");
  check("sidebar: three real destinations, the home is current", JSON.stringify(nav) === JSON.stringify([["لوحة التحكم", "/student", "page"], ["مجموعاتي", "/student#my-groups", null], ["الانضمام إلى مجموعة", "/student#join", null]]), nav);
  const identity = await js(`(() => { const a = document.querySelector(${JSON.stringify(accountSel)}); return { text: a.innerText, avatar: a.querySelector('span[aria-hidden]')?.textContent.trim(), controls: a.querySelectorAll('button,a,[tabindex]').length }; })()`);
  check("identity: the session's name, «طالب», an initial avatar, not a control", identity.text.includes(SARA.fullName) && identity.text.includes("طالب") && identity.avatar === "س" && identity.controls === 0, identity);
  const stat = await js(`[...document.querySelectorAll('[aria-labelledby=student-overview-title] li')].map((li) => li.querySelector('.tabular-nums')?.textContent.trim())`);
  check("overview counts (approved / pending / rejected) equal the database", JSON.stringify(stat) === JSON.stringify([String(await memberships({ studentId: saraId, status: "approved" })), String(await memberships({ studentId: saraId, status: "pending" })), String(await memberships({ studentId: saraId, status: "rejected" }))]), stat);
  const listGets = gets.filter((g) => g.startsWith("/api/v1/student/memberships"));
  check("one bounded memberships request on load (page 1), no polling", listGets.length >= 1 && listGets.every((g) => g === "/api/v1/student/memberships?page=1&pageSize=20"), listGets);
  const approved = await js(`(() => { const card = document.querySelector('#my-groups article'); const link = card?.querySelector('a'); return { name: card?.querySelector('h3')?.textContent, text: card?.innerText ?? '', href: link?.getAttribute('href'), leave: !!([...(card?.querySelectorAll('button') ?? [])].find((b) => b.textContent.includes('مغادرة المجموعة'))) }; })()`);
  check("approved card: group name, «مقبول», join date, a working «محتوى المجموعة» link and a quiet leave action", approved.name === g1.name && approved.text.includes("مقبول") && approved.text.includes("تاريخ الانضمام") && approved.href === `/student/groups/content?id=${g1.id}` && approved.leave, approved);
  const pending = await js(`(() => { const card = document.querySelector('[aria-labelledby=student-pending-title] article'); return { name: card?.querySelector('h3')?.textContent, text: card?.innerText ?? '', links: card?.querySelectorAll('a').length, buttons: card?.querySelectorAll('button').length }; })()`);
  check("pending card: «قيد المراجعة» in words, «بانتظار موافقة المعلم», no content link and no action", pending.name === g2.name && pending.text.includes("قيد المراجعة") && pending.text.includes("بانتظار موافقة المعلم") && pending.links === 0 && pending.buttons === 0, pending);
  const history = await js(`(() => { const card = document.querySelector('[aria-labelledby=student-history-title] article'); return { name: card?.querySelector('h3')?.textContent, text: card?.innerText ?? '', links: card?.querySelectorAll('a').length }; })()`);
  check("rejected card: the teacher's reason, the re-request date, no content link", history.name === g3.name && history.text.includes("مرفوض") && history.text.includes("المجموعة مكتملة حاليًا") && history.text.includes("يمكنك إرسال طلب جديد بعد") && history.links === 0, history);
  await shot("student-first-visit-1280");

  // ---- content link and sidebar anchors
  await js(`document.querySelector('#my-groups article a').click(), true`);
  await waitFor("location.pathname === '/student/groups/content'");
  await has("الدرس الأول: المعادلات");
  const content = await js(`({ shell: ${STUDENT_SHELL}, mains: document.querySelectorAll('main').length, siteHeader: !!document.querySelector('header.site-header'), title: document.querySelector('header p').textContent, current: document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim(), h1: [...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).length })`);
  check("«محتوى المجموعة» opens the published lesson list inside the student shell; «مجموعاتي» is current; one h1", content.shell && content.mains === 1 && !content.siteHeader && content.title === "محتوى المجموعة" && content.current === "مجموعاتي" && content.h1 === 1, content);
  await shot("student-content-1280");
  await js(`[...document.querySelectorAll('main a')].find((a) => a.getAttribute('href')?.startsWith('/student/lessons/view')).click(), true`);
  await waitFor("location.pathname === '/student/lessons/view'");
  await has("الدرس الأول: المعادلات");
  check("the lesson page is inside the shell with the title «الدرس»", (await js(STUDENT_SHELL)) && (await js("document.querySelector('header p').textContent")) === "الدرس" && (await js("document.querySelectorAll('main').length")) === 1);
  await go("/student");
  await settle();
  await js(`[...document.querySelectorAll('#dashboard-sidebar nav a')].find((a) => a.textContent.includes('الانضمام إلى مجموعة')).click(), true`);
  await sleep(500);
  const anchor = await js(`({ hash: location.hash, top: Math.round(document.getElementById('join').getBoundingClientRect().top), vh: innerHeight })`);
  check("sidebar «الانضمام إلى مجموعة» → #join, the form is on screen", anchor.hash === "#join" && anchor.top >= 0 && anchor.top < anchor.vh, anchor);

  // ================================================================ join group
  await fill("input[name=groupCode]", "abc"); await clickText("button", "إرسال طلب الانضمام");
  check("malformed code → Arabic field error, aria-invalid, NO request", (await has("رمز المجموعة يتكوّن من 8 رموز")) && (await js("document.querySelector('input[name=groupCode]').getAttribute('aria-invalid')")) === "true" && postsTo("/student/memberships") === 0);
  await fill("input[name=groupCode]", "ZZZZ-ZZZZ"); await clickText("button", "إرسال طلب الانضمام");
  check("unknown code → the generic server error, one request", (await has("رمز المجموعة غير صحيح")) && postsTo("/student/memberships") === 1, { posts, text: await js("document.querySelector('#join').innerText") });
  await fill("input[name=groupCode]", g2.code); await doubleClickText("button", "إرسال طلب الانضمام");
  check("own pending group's code, double click → ONE request and «لديك بالفعل طلب قيد المراجعة»", (await has(`لديك بالفعل طلب قيد المراجعة في «${g2.name}»`)) && postsTo("/student/memberships") === 2 && (await memberships({ studentId: saraId })) === 3, { posts, text: await js("document.querySelector('#join').innerText + ' | ' + document.querySelector('[role=status]').innerText") });
  await fill("input[name=groupCode]", g3.code); await clickText("button", "إرسال طلب الانضمام");
  check("rejected group again before the cooldown → Arabic wait message (policy unchanged)", await has("لا يمكنك إرسال طلب جديد لهذه المجموعة الآن. حاول بعد"), { posts, text: await js("document.querySelector('#join').innerText") });

  // ================================================================ leave group
  await go("/student");
  await settle();
  await js(`document.querySelector('#my-groups article button').focus()`);
  await js(`document.querySelector('#my-groups article button').click()`);
  await waitFor("document.querySelector('dialog')?.open === true");
  const dlg = await js(`({ text: document.querySelector('dialog').innerText, modal: document.querySelector('dialog').matches(':modal') })`);
  check("leave dialog is modal and explains immediate loss, the 24-hour wait and teacher reapproval", dlg.modal && dlg.text.includes("ستفقد الوصول إليها فورًا") && dlg.text.includes("24 ساعة") && dlg.text.includes("موافقة المعلم"), dlg);
  await key("Escape", "Escape", 27);
  await sleep(350);
  check("Escape closes it, focus returns to the leave button, NO request", !(await js("document.querySelector('dialog')?.open")) && (await js("document.activeElement?.textContent.includes('مغادرة المجموعة')")) && postsTo("/leave") === 0);
  await clickText("#my-groups article button", "مغادرة المجموعة"); await waitFor("document.querySelector('dialog')?.open === true");
  await js(`(() => { const b = document.querySelector('dialog button[type=submit]'); b.click(); b.click(); })()`);
  check("confirm (double click) → ONE leave request; «غادرت المجموعة.»; listed as ended", (await has("غادرت المجموعة.")) && (await has("غادرت هذه المجموعة.")) && postsTo("/leave") === 1, posts);
  const left = await col("memberships").findOne({ _id: saraG1 });
  check("database: the membership is removed by the student; the other two are untouched", left.status === "removed" && left.removedBy === "student" && (await memberships({ studentId: saraId, status: "pending" })) === 1 && (await memberships({ studentId: saraId, status: "rejected" })) === 1, left);
  await settle();
  check("after leaving: no content link remains and the approved section shows its empty state", (await js("document.querySelectorAll('a[href^=\"/student/groups/content\"]').length")) === 0 && (await has("ليس لديك مجموعات مقبولة حاليًا")));
  const saraCookie = (await apiLogin(SARA.email)).cookie;
  const revoked = await apiGet(saraCookie, `/student/groups/${g1.id}/lessons`);
  check("API: the group's lessons are closed to her right after leaving (404)", revoked.status === 404, revoked.status);
  await shot("student-after-leave-1280");

  // ================================================================ other membership states
  await login("omar@example.com");
  await settle();
  check("removed by the teacher: «أزالك المعلم من هذه المجموعة…», no content, no leave action", (await has("أزالك المعلم من هذه المجموعة")) && (await js("document.querySelectorAll('a[href^=\"/student/groups/content\"], #my-groups article button').length")) === 0);
  await login("lina@example.com");
  await settle();
  check("left by the student: «غادرت هذه المجموعة.»", await has("غادرت هذه المجموعة."));
  await login("layla@example.com");
  await settle();
  const empty = await js(`({ title: document.querySelector('#my-groups h3')?.textContent, cta: document.querySelector('#my-groups a')?.getAttribute('href'), counts: !!document.querySelector('[aria-labelledby=student-overview-title]'), h1: [...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).length })`);
  check("no memberships: «لم تنضم إلى أي مجموعة بعد» with a real «الانضمام إلى مجموعة» action; no counts", empty.title === "لم تنضم إلى أي مجموعة بعد" && empty.cta === "/student#join" && !empty.counts && empty.h1 === 1, empty);
  await shot("student-empty-1280");

  // ================================================================ content authorisation is unchanged
  const noraCookie = (await apiLogin("nora@example.com")).cookie;
  const pendingStudent = await apiGet(noraCookie, `/student/groups/${g2.id}/lessons`);
  check("API: a PENDING student gets no content (404)", pendingStudent.status === 404, pendingStudent.status);
  await login("nora@example.com");
  await go(`/student/groups/content?id=${g1.id}`);
  check("a student of another group opening a content URL directly → «المحتوى غير متاح», no lesson title", (await has("المحتوى غير متاح")) && !(await js("document.body.innerText.includes('الدرس الأول: المعادلات')")), await js("document.body.innerText.slice(0, 200)"));
  await send("Network.clearBrowserCookies");
  const anonymous = await fetch(`${API}/student/groups/${g1.id}/lessons`, { headers: { Origin: APP } });
  check("API: anonymous → 401", anonymous.status === 401, anonymous.status);

  // ================================================================ loading / error / session
  await login(SARA.email);
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/student/memberships?page="), status: 500, body: { success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "x" } } }];
  await go("/student");
  const failed = await has("تعذّر تحميل مجموعاتك.");
  const failShot = await js("!!document.querySelector('[role=alert]') && [...document.querySelectorAll('button')].some((b) => b.textContent.includes('إعادة المحاولة'))");
  mocks = [];
  await clickText("button", "إعادة المحاولة");
  check("server error → Arabic message with «إعادة المحاولة» (role=alert), then the retry loads the list", failed && failShot && (await waitFor("document.querySelectorAll('#my-groups article, #my-groups h3').length > 0")));
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/student/memberships?page="), fail: true }];
  await go("/student");
  const netFail = await has("تعذّر تحميل مجموعاتك.");
  mocks = [];
  check("network failure → the same message; the join form stays usable", netFail && (await js("!!document.querySelector('input[name=groupCode]') && !document.querySelector('input[name=groupCode]').readOnly")));
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/student/memberships?page="), status: 401, body: { success: false, error: { code: "SESSION_EXPIRED", message: "x" } } }];
  await go("/student");
  await waitFor("location.pathname === '/login'");
  mocks = [];
  check("expired session on the list → /login with next=%2Fstudent", (await path()).startsWith("/login") && (await path()).includes("next=%2Fstudent"), await path());

  // ================================================================ collapse / expand
  await login(SARA.email);
  await viewport(1280);
  await go("/student");
  await settle();
  const before = await js("Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width)");
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(450);
  const col1 = await js(`({ mode: document.querySelector('.dashboard-shell').dataset.sidebar, width: Math.round(document.getElementById('dashboard-sidebar').getBoundingClientRect().width), main: Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width), label: document.querySelector(${JSON.stringify(toggleSel)}).getAttribute('aria-label'), names: [...document.querySelectorAll('#dashboard-sidebar nav a, #dashboard-sidebar button')].map((a) => a.textContent.trim()), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth })`);
  check("collapse: ≈76px rail, the content gains the space, «إظهار القائمة الجانبية», names kept for assistive tech, no overflow", col1.mode === "collapsed" && col1.width <= 80 && col1.main - before >= 150 && col1.label === "إظهار القائمة الجانبية" && col1.names.join("|") === "لوحة التحكم|مجموعاتي|الانضمام إلى مجموعة|تسجيل الخروج" && !col1.overflow, { before, ...col1 });
  await shot("student-home-collapsed-1280");
  const tip = await js(`[...document.querySelectorAll('#dashboard-sidebar nav li > span[aria-hidden=true]')].map((s) => s.textContent.trim())`);
  check("collapsed items keep a tooltip with the page name (all three)", JSON.stringify(tip) === JSON.stringify(["لوحة التحكم", "مجموعاتي", "الانضمام إلى مجموعة"]), tip);
  const storage = await js("Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])");
  check("only the student's own UI key in localStorage (no session, token or identity)", JSON.stringify(storage) === JSON.stringify([["alnajah.student.sidebar", "collapsed"]]), storage);
  await go("/student");
  check("collapsed preference persists", (await js("document.querySelector('.dashboard-shell').dataset.sidebar")) === "collapsed");
  const logoutCollapsed = await js("(() => { const items = [...document.getElementById('dashboard-sidebar').querySelectorAll('a,button')]; const r = items.at(-1).getBoundingClientRect(); return { last: items.at(-1).textContent.trim(), gap: Math.round(innerHeight - r.bottom) }; })()");
  check("collapsed: logout is still the last control, at the very bottom", logoutCollapsed.last === "تسجيل الخروج" && logoutCollapsed.gap <= 24, logoutCollapsed);
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(400);
  const logoutPos = await js("(() => { const items = [...document.getElementById('dashboard-sidebar').querySelectorAll('a,button')]; const r = items.at(-1).getBoundingClientRect(); return { last: items.at(-1).textContent.trim(), gap: Math.round(innerHeight - r.bottom), headerLogout: !!document.querySelector('header')?.innerText.includes('تسجيل الخروج') }; })()");
  check("expanded: logout is the last sidebar control, at its very bottom; none in the header or the page", logoutPos.last === "تسجيل الخروج" && logoutPos.gap <= 24 && !logoutPos.headerLogout && (await js("![...document.querySelectorAll('#dashboard-main button')].some((b) => b.textContent.includes('تسجيل الخروج'))")), logoutPos);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await js("document.documentElement.getBoundingClientRect(), true");
  const motion = await js("parseFloat(getComputedStyle(document.getElementById('dashboard-sidebar')).transitionDuration)");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  check("reduced motion: the sidebar transition is effectively off", motion < 0.05, motion);

  // ================================================================ keyboard and focus
  await go("/student");
  await settle();
  await js("document.activeElement?.blur(), document.body.focus(), true");
  let ring = null;
  for (let i = 0; i < 30 && !ring?.inNav; i++) {
    await key("Tab", "Tab", 9);
    ring = await js("(() => { const a = document.activeElement; const cs = a ? getComputedStyle(a) : null; return { inNav: !!a?.closest('#dashboard-sidebar nav'), visible: !!a && a.matches(':focus-visible') && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1 }; })()");
  }
  check("Tab reaches the sidebar navigation and its focus ring is visible (:focus-visible)", ring?.inNav && ring?.visible, ring);
  let codeRing = null;
  for (let i = 0; i < 40 && !codeRing?.onCode; i++) {
    await key("Tab", "Tab", 9);
    codeRing = await js("(() => { const a = document.activeElement; const cs = a ? getComputedStyle(a) : null; return { onCode: a?.name === 'groupCode', visible: !!a && a.matches(':focus-visible') && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1 }; })()");
  }
  check("Tab reaches the group-code input and its focus ring is visible", codeRing?.onCode && codeRing?.visible, codeRing);
  const lang = await js(`(() => { const c = document.body.cloneNode(true); c.querySelectorAll('[dir=ltr], script, style, bdi').forEach((e) => e.remove()); return (c.innerText.match(/[A-Za-z]{2,}/g) || []); })()`);
  check("/student: no Latin word outside LTR islands", lang.length === 0, lang);

  // ================================================================ responsive: no overflow at 7 widths
  // the sara membership in g1 was left above: restore an approved one to test the mobile content flow with real cards
  await col("memberships").updateOne({ _id: saraG1 }, { $set: { status: "approved", removedBy: null, statusChangedAt: new Date() } });
  await col("groups").updateOne({ _id: g1Id }, { $push: { seats: { membershipId: saraG1, reservedAt: new Date() } } });
  await login(SARA.email);
  await viewport(1280);
  await go("/student"); await settle();
  // One fixture state for every screenshot and measurement below: sara = 1 approved, 1 pending, 1 rejected.
  const expectedCounts = [String(await memberships({ studentId: saraId, status: "approved" })), String(await memberships({ studentId: saraId, status: "pending" })), String(await memberships({ studentId: saraId, status: "rejected" }))];
  check("fixture: sara has 1 approved, 1 pending, 1 rejected membership (the same data in every screenshot)", JSON.stringify(expectedCounts) === JSON.stringify(["1", "1", "1"]), expectedCounts);
  const widths = [];
  for (const w of VIEWPORTS) {
    const h = w < 768 ? 800 : 900;
    await viewport(w, h);
    await go("/student"); await settle();
    const home = !(await overflow());
    const h1 = (await visibleH1()).length === 1;
    const counts = await js(`[...document.querySelectorAll('[aria-labelledby=student-overview-title] li')].map((li) => li.querySelector('.tabular-nums')?.textContent.trim())`);
    const geometry = await js(`(() => { const r = (el) => el?.getBoundingClientRect(); const hero = r(document.getElementById('student-home-title').closest('section')); const cards = [...document.querySelectorAll('[aria-labelledby=student-overview-title] li')].map(r); const first = r(document.querySelector('#my-groups article')); return { hero: Math.round(hero.height), cardsTop: Math.round(cards[0].top), cardsH: Math.round(cards[0].height), cardsRow: new Set(cards.map((c) => Math.round(c.top))).size, firstCardTop: Math.round(first.top), minCardW: Math.round(Math.min(...cards.map((c) => c.width))) }; })()`);
    await shot(`student-home-${w}`);
    await js("document.getElementById('my-groups').scrollIntoView(), true");
    await sleep(300);
    await shot(`student-groups-${w}`);
    widths.push({ w, h, home, h1, counts, ...geometry });
  }
  console.log("layout:", JSON.stringify(widths));
  check("320 / 375 / 390 / 768 / 1024 / 1280 / 1440 px: /student without horizontal overflow, one h1", widths.every((x) => x.home && x.h1), widths);
  check("desktop and mobile show the SAME counts (1 / 1 / 1) from the same data, equal to the database", widths.every((x) => JSON.stringify(x.counts) === JSON.stringify(expectedCounts)), widths.map((x) => [x.w, x.counts]));
  check("phones: the three summary cards sit in ONE row (compact), each ≥ 85px wide and ≤ 125px tall", widths.filter((x) => x.w < 768).every((x) => x.cardsRow === 1 && x.minCardW >= 85 && x.cardsH <= 125), widths.filter((x) => x.w < 768));
  check("phones: the welcome hero is compact (≤ 270px tall at 320px, ≈210px from 375px) and the first approved group card starts inside the first screen", widths.filter((x) => x.w < 768).every((x) => x.hero <= 270 && x.firstCardTop < x.h - 60), widths.filter((x) => x.w < 768));
  await viewport(1280);
  await go("/student"); await settle();
  check("restored approved membership: the approved card is back with its content link", (await js("document.querySelectorAll('#my-groups article a[href^=\"/student/groups/content\"]').length")) === 1);
  await viewport(375);
  await go(`/student/groups/content?id=${g1.id}`); await has("الدرس الأول: المعادلات");
  check("375px: the content page has no horizontal overflow", !(await overflow()));
  await go("/student/lessons/view?id=" + lesson.id); await has("الدرس الأول: المعادلات");
  check("375px: the lesson page has no horizontal overflow", !(await overflow()));

  // ================================================================ mobile drawer
  await viewport(390, 844);
  await go("/student");
  await settle();
  check("mobile: rail and collapse toggle hidden, menu button shown", (await js("getComputedStyle(document.getElementById('dashboard-sidebar')).display")) === "none" && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(toggleSel)})).display`)) === "none" && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(menuSel)})).display !== 'none'`)));
  await shot("student-drawer-closed-390");
  await js(`document.querySelector(${JSON.stringify(menuSel)}).focus(); document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(450);
  const drawer = await js(`(() => { const d = document.querySelector('dialog.dashboard-drawer'); const r = d.getBoundingClientRect(); const items = [...d.querySelectorAll('a,button')]; const l = items.at(-1).getBoundingClientRect(); return { modal: d.matches(':modal'), right: Math.round(r.right), vw: innerWidth, focus: d.contains(document.activeElement), last: items.at(-1).textContent.trim(), gap: Math.round(innerHeight - l.bottom), text: d.innerText }; })()`);
  check("drawer: modal from the right, focus inside, identity above logout at the bottom", drawer.modal && drawer.right === drawer.vw && drawer.focus && drawer.last === "تسجيل الخروج" && drawer.gap <= 24 && drawer.text.includes(SARA.fullName) && drawer.text.includes("لوحة الطالب") && drawer.text.includes("طالب"), drawer);
  await shot("student-drawer-390");
  await key("Escape", "Escape", 27);
  await sleep(350);
  check("Escape closes the drawer; focus returns to the menu button", !(await js("document.querySelector('dialog.dashboard-drawer').open")) && (await js(`document.activeElement === document.querySelector(${JSON.stringify(menuSel)})`)));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await mouseClick(10, 420);
  check("backdrop click closes the drawer", !(await js("document.querySelector('dialog.dashboard-drawer').open")));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await js(`[...document.querySelectorAll('dialog.dashboard-drawer a')].find((a) => a.textContent.includes('الانضمام إلى مجموعة')).click()`);
  await sleep(600);
  check("choosing a destination closes the drawer and scrolls to the join form", !(await js("document.querySelector('dialog.dashboard-drawer').open")) && (await js("location.hash")) === "#join");
  await shot("student-join-390");
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);

  // ================================================================ logout (drawer, then sidebar)
  const beforeLogout = postsTo("/auth/logout");
  await js("[...document.querySelectorAll('dialog.dashboard-drawer button')].find((b) => b.textContent.includes('تسجيل الخروج')).click()");
  await waitFor("location.pathname === '/login'");
  check("drawer logout → POST /auth/logout → /login", postsTo("/auth/logout") === beforeLogout + 1 && (await path()).startsWith("/login"));
  await go("/student");
  await waitFor("location.pathname === '/login'");
  check("after logout the student area is closed (session invalidated)", (await path()).startsWith("/login"));
  await viewport(1280);
  await login(SARA.email);
  await go("/student");
  await settle();
  const beforeSidebar = postsTo("/auth/logout");
  await js("[...document.querySelectorAll('#dashboard-sidebar button')].find((b) => b.textContent.includes('تسجيل الخروج')).click()");
  await waitFor("location.pathname === '/login'");
  check("sidebar logout → POST /auth/logout → /login", postsTo("/auth/logout") === beforeSidebar + 1 && (await path()).startsWith("/login"));
  check("the sign-out request is the only unsafe request not under /student (every write is a JSON POST)", posts.every((p) => p.startsWith("/api/v1/student/") || p.startsWith("/api/v1/auth/")), posts.filter((p) => !p.startsWith("/api/v1/student/") && !p.startsWith("/api/v1/auth/")));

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

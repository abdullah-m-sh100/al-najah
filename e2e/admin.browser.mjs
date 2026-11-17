// UI-REDESIGN-02 — the admin shell and teacher management in a real Chrome: production Next.js (:3100, built for the
// isolated API) → isolated copy of the compiled API (:4100) → a "*_test" database (emptied and seeded here).
// Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/admin.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API, APP, PASSWORD, assertPortsFree, chromePath, connectTestDatabase, mongoose, prepareApiCopy, readOutbox, seedUser, sleep, startApi, startWeb, waitForStack } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-admin-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9385);
const VIEWPORTS = [320, 375, 390, 768, 1024, 1280, 1440];

await assertPortsFree();
const col = await connectTestDatabase();
const wipe = () => Promise.all(["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles"].map((c) => col(c).deleteMany({})));
await wipe();

// ---- seed (test database only)
const ADMIN = { email: "admin@example.com", fullName: "سارة عبد الله", role: "admin" };
await seedUser(col, ADMIN);
await seedUser(col, { email: "approved@example.com", role: "teacher", fullName: "خالد محمود حسن" });
await seedUser(col, { email: "student@example.com", role: "student", fullName: "ليلى أحمد" });
const pendingIds = [];
for (let i = 0; i < 7; i++) {
  const id = await seedUser(col, { email: `p${i}@example.com`, role: "teacher", fullName: `معلم منتظر رقم ${i + 1}` });
  // newer createdAt for higher i, so the newest is "رقم 7"
  await col("users").updateOne({ _id: id }, { $set: { status: "pending_approval", statusChangedAt: null, createdAt: new Date(Date.now() - (10 - i) * 3600_000) } });
  pendingIds.push(id);
}
const rejectedId = await seedUser(col, { email: "rejected@example.com", role: "teacher", fullName: "مرفوض سابقًا" });
await col("users").updateOne({ _id: rejectedId }, { $set: { status: "rejected", statusReason: "بيانات غير مكتملة", statusChangedAt: new Date() } });
// A pending teacher whose profile is missing (data-integrity case): visible, but no decision possible.
const noProfileId = await seedUser(col, { email: "noprofile@example.com", role: "teacher", fullName: "ملف ناقص" });
await col("users").updateOne({ _id: noProfileId }, { $set: { status: "pending_approval", statusChangedAt: null, createdAt: new Date(Date.now() - 30 * 3600_000) } });
await col("teacherProfiles").deleteOne({ userId: noProfileId });
// Enough approved teachers for a second page of the list (20 per page).
for (let i = 0; i < 22; i++) await seedUser(col, { email: `a${i}@example.com`, role: "teacher", fullName: `معلم معتمد ${i + 1}` });
// An admin account that is NOT approved: it may log in (restricted session) but must never get the admin area.
const pendingAdminId = await seedUser(col, { email: "pending-admin@example.com", role: "admin", fullName: "مدير غير معتمد" });
await col("users").updateOne({ _id: pendingAdminId }, { $set: { status: "pending_approval" } });
const countBy = (status) => col("users").countDocuments({ role: "teacher", status });

const copy = prepareApiCopy();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-admin-chrome-"));
const api = startApi(copy.dir);
const web = startWeb();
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
  return r.headers.get("set-cookie")?.split(";")[0];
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
    if (msg.method === "Network.requestWillBeSent" && msg.params.request.method === "GET" && msg.params.request.url.includes("/api/v1/admin/")) gets.push(new URL(msg.params.request.url).pathname);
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
  const typeText = async (text) => { for (const ch of text) await send("Input.insertText", { text: ch }); await sleep(150); };
  const mouseClick = async (x, y) => { await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }); await sleep(250); };
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(800);
  };
  // The ADMIN shell specifically (teachers now have a dashboard shell of their own).
  const ADMIN_SHELL_SHOWN = "!!document.querySelector('.dashboard-shell nav[aria-label=\"قائمة الإدارة\"]')";
  const toggleSel = "header button[aria-controls=dashboard-sidebar]";
  const menuSel = "header button[aria-haspopup=dialog]";
  const accountSel = "header [data-dashboard-account]";
  const comboSel = "header input[role=combobox]";

  // ================================================================ role denial (teacher, student, guest)
  await viewport(1280);
  await send("Network.clearBrowserCookies");
  await go("/admin");
  check("guest on /admin → /login?next=%2Fadmin, no admin shell", (await waitFor("location.pathname === '/login'")) && (await path()).includes("next=%2Fadmin") && !(await js(ADMIN_SHELL_SHOWN)));
  await login("approved@example.com");
  await go("/admin/teachers");
  await waitFor("location.pathname !== '/admin/teachers'");
  check("approved teacher on /admin/teachers → /teacher, admin shell never rendered (not even hidden by the router)", (await path()).startsWith("/teacher") && !(await js(ADMIN_SHELL_SHOWN)), await path());
  await login("student@example.com");
  const studentLanding = await path();
  await go("/admin");
  await waitFor("location.pathname !== '/admin'");
  check("student on /admin → redirected away, admin shell never rendered", !(await path()).startsWith("/admin") && !(await js(ADMIN_SHELL_SHOWN)), { studentLanding, now: await path() });
  const teacherCookie = await apiLogin("approved@example.com");
  const teacherApi = await fetch(`${API}/admin/teachers`, { headers: { Cookie: teacherCookie, Origin: APP } });
  check("API still refuses admin endpoints to a teacher (403)", teacherApi.status === 403, teacherApi.status);

  // A NON-approved admin: the API refuses every admin request, and the UI must not show the admin area either.
  const pendingAdminCookie = await apiLogin("pending-admin@example.com");
  const pendingAdminApi = await fetch(`${API}/admin/teachers`, { headers: { Cookie: pendingAdminCookie, Origin: APP } });
  const pendingAdminBody = await pendingAdminApi.json();
  check("API: non-approved admin → 403 ACCOUNT_NOT_APPROVED", pendingAdminApi.status === 403 && pendingAdminBody.error?.code === "ACCOUNT_NOT_APPROVED", pendingAdminBody);
  await login("pending-admin@example.com");
  const pendingAdminLanding = await path();
  check("non-approved admin login lands on the public page, not /admin", pendingAdminLanding === "/" && !(await js(ADMIN_SHELL_SHOWN)), pendingAdminLanding);
  const adminGetsBefore = gets.length;
  for (const p of ["/admin", "/admin/teachers", `/admin/teachers/details?id=${pendingIds[3]}`]) {
    await go(p);
    await waitFor("location.pathname === '/'");
    check(`non-approved admin on ${p.split("?")[0]} → redirected to /, admin shell never rendered`, (await path()) === "/" && !(await js(ADMIN_SHELL_SHOWN)), await path());
  }
  check("non-approved admin: the UI sent no admin API request", gets.length === adminGetsBefore, gets.slice(adminGetsBefore));
  check("non-approved admin can still sign out from the public header", await js("[...document.querySelectorAll('header button')].some((b) => b.textContent.includes('تسجيل الخروج'))"));

  // ================================================================ admin: shell, home
  await login(ADMIN.email);
  check("admin login lands on /admin", (await path()) === "/admin", await path());
  await has("مرحبًا بك في لوحة الإدارة");
  const frame = await js(`({
    shell: !!document.querySelector('.dashboard-shell'), siteHeader: !!document.querySelector('header.site-header'), siteFooter: !!document.querySelector('footer'),
    mains: document.querySelectorAll('main').length, h1: document.querySelectorAll('h1').length, dir: document.documentElement.dir, lang: document.documentElement.lang,
    font: getComputedStyle(document.body).fontFamily, title: document.title,
  })`);
  check("admin shell replaces the public header/footer; one <main>, one h1", frame.shell && !frame.siteHeader && !frame.siteFooter && frame.mains === 1 && frame.h1 === 1, frame);
  check("RTL Arabic with Cairo; document title «لوحة التحكم»", frame.dir === "rtl" && frame.lang === "ar" && /cairo/i.test(frame.font) && frame.title.startsWith("لوحة التحكم"), frame);
  const geo = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); const m = document.getElementById('dashboard-main').getBoundingClientRect(); return { sRight: Math.round(s.right), sWidth: Math.round(s.width), vw: document.documentElement.clientWidth, mRight: Math.round(m.right) }; })()`);
  check("desktop: sidebar on the RIGHT (≈264px), content beside it (not under it)", geo.sRight === geo.vw && geo.sWidth >= 240 && geo.sWidth <= 270 && geo.mRight <= geo.vw - geo.sWidth + 1, geo);
  const headerOrder = await js(`(() => { const r = (sel) => document.querySelector(sel)?.getBoundingClientRect(); const t = r(${JSON.stringify(toggleSel)}), s = r(${JSON.stringify(comboSel)}), a = r(${JSON.stringify(accountSel)}); return { toggle: Math.round(t.left), search: Math.round(s.left), account: Math.round(a.left), title: document.querySelector('header p')?.textContent }; })()`);
  check("header RTL order: toggle+title right, search centre, account left; title «لوحة التحكم»", headerOrder.toggle > headerOrder.search && headerOrder.search > headerOrder.account && headerOrder.title === "لوحة التحكم", headerOrder);
  check("home nav item is aria-current=page", (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "لوحة التحكم");

  await waitFor("!document.querySelector('[aria-busy=true]')");
  const db = { pending: await countBy("pending_approval"), approved: await countBy("approved"), rejected: await countBy("rejected") };
  const shown = await js(`[...document.querySelectorAll('[aria-labelledby=admin-overview-title] li a')].map((a) => a.querySelector('.tabular-nums')?.textContent.trim())`);
  check("overview counts equal the server's totals", JSON.stringify(shown) === JSON.stringify([String(db.pending), String(db.approved), String(db.rejected)]), { shown, db });
  const recent = await js(`[...document.querySelectorAll('[aria-labelledby=admin-recent-title] li')].map((li) => li.querySelector('p').textContent)`);
  check("recent pending: 5 rows, newest first", recent.length === 5 && recent[0] === "معلم منتظر رقم 7" && recent[4] === "معلم منتظر رقم 3", recent);
  await shot("home-1280");

  // ================================================================ account (identity, not a control)
  const account = await js(`(() => { const a = document.querySelector(${JSON.stringify(accountSel)}); return { visible: a.innerText, text: a.textContent, controls: a.querySelectorAll('button,a,input,[tabindex]').length, own: a.matches('button,a,[tabindex]') }; })()`);
  check("account shows the session's name and role, visibly", account.visible.includes(ADMIN.fullName) && account.visible.includes("مدير المنصة"), account);
  check("account is not a control (no dead dropdown, no logout, no invented route)", account.controls === 0 && !account.own && account.text.includes("مسجّل الدخول باسم"), account);

  // ================================================================ search
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await sleep(200);
  const all = await js(`document.querySelectorAll('header [role=listbox] [role=option]').length`);
  check("focusing search lists every admin destination (8: home, 4 teacher views, 3 student views)", all === 8, all);
  check("search placeholder is scoped: «ابحث عن صفحة إدارية...»", (await js(`document.querySelector(${JSON.stringify(comboSel)}).placeholder`)) === "ابحث عن صفحة إدارية...");
  await typeText("مرفوض");
  const filtered = await js(`[...document.querySelectorAll('header [role=listbox] [role=option]')].map((o) => o.textContent)`);
  check("typing «مرفوض» narrows to the rejected list", filtered.length === 1 && filtered[0].includes("المرفوضة"), filtered);
  await key("ArrowDown", "ArrowDown", 40);
  const activeDesc = await js(`(() => { const i = document.querySelector(${JSON.stringify(comboSel)}); const id = i.getAttribute('aria-activedescendant'); return id && document.getElementById(id)?.getAttribute('aria-selected'); })()`);
  check("arrow keys set aria-activedescendant on a selected option", activeDesc === "true", activeDesc);
  await key("Enter", "Enter", 13);
  await waitFor("location.search === '?status=rejected'");
  check("Enter opens the page; title becomes «إدارة المعلمين»; teachers nav is current", (await path()) === "/admin/teachers?status=rejected" && (await js("document.querySelector('header p').textContent")) === "إدارة المعلمين" && (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "إدارة المعلمين", await path());
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await typeText("مدفوعات");
  await sleep(200);
  const empty = await js(`({ options: document.querySelectorAll('header [role=listbox] [role=option]').length, text: document.querySelector('header [role=listbox]').parentElement.innerText })`);
  check("no match → clear empty state, no options", empty.options === 0 && empty.text.includes("لا توجد صفحة إدارية مطابقة"), empty);
  await key("Escape", "Escape", 27);
  check("Escape closes the results", (await js(`document.querySelector(${JSON.stringify(comboSel)}).getAttribute('aria-expanded')`)) === "false");
  await key("Escape", "Escape", 27);
  check("second Escape clears the query", (await js(`document.querySelector(${JSON.stringify(comboSel)}).value`)) === "");
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await mouseClick(700, 700);
  check("outside click closes the results", (await js(`document.querySelector(${JSON.stringify(comboSel)}).getAttribute('aria-expanded')`)) === "false");
  await js(`document.querySelector(${JSON.stringify(comboSel)}).focus()`);
  await sleep(150);
  await shot("search-open-1280");
  await js(`(() => { const o = [...document.querySelectorAll('header [role=option]')].find((x) => x.textContent.includes('لوحة التحكم')); o.click(); })()`);
  await waitFor("location.pathname === '/admin'");
  check("clicking a result navigates", (await path()) === "/admin");

  // ================================================================ collapse / expand
  const before = await js("Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width)");
  check("toggle: aria-expanded=true, label «إخفاء القائمة الجانبية»", (await js(`document.querySelector(${JSON.stringify(toggleSel)}).getAttribute('aria-expanded')`)) === "true" && (await js(`document.querySelector(${JSON.stringify(toggleSel)}).getAttribute('aria-label')`)) === "إخفاء القائمة الجانبية");
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(450);
  const collapsed = await js(`(() => { const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); const t = document.querySelector(${JSON.stringify(toggleSel)}); return { mode: document.querySelector('.dashboard-shell').dataset.sidebar, width: Math.round(s.width), main: Math.round(document.getElementById('dashboard-main').getBoundingClientRect().width), label: t.getAttribute('aria-label'), expanded: t.getAttribute('aria-expanded'), names: [...document.querySelectorAll('#dashboard-sidebar nav a, #dashboard-sidebar button')].map((a) => a.textContent.trim()) }; })()`);
  check("collapsed: ≈76px rail, content gains the space, toggle says «إظهار القائمة الجانبية»", collapsed.mode === "collapsed" && collapsed.width >= 68 && collapsed.width <= 80 && collapsed.main - before >= 150 && collapsed.label === "إظهار القائمة الجانبية" && collapsed.expanded === "false", { before, ...collapsed });
  check("collapsed icons keep accessible names (incl. logout)", collapsed.names.join("|") === "لوحة التحكم|إدارة المعلمين|الطلاب|تسجيل الخروج", collapsed.names);
  const labelHidden = await js(`(() => { const span = [...document.querySelectorAll('#dashboard-sidebar nav a span')].find((s) => s.textContent === 'إدارة المعلمين'); const r = span.getBoundingClientRect(); return r.width <= 1; })()`);
  check("collapsed labels are visually hidden", labelHidden);
  const tip = await js(`(() => { const li = [...document.querySelectorAll('#dashboard-sidebar nav li')][1]; li.querySelector('a').focus(); const t = li.querySelector('span[aria-hidden=true].absolute.pointer-events-none') || [...li.children].find((c) => c.tagName === 'SPAN'); return t ? { text: t.textContent } : null; })()`);
  await sleep(250);
  const tipVisible = await js(`(() => { const li = [...document.querySelectorAll('#dashboard-sidebar nav li')][1]; const t = [...li.children].find((c) => c.tagName === 'SPAN'); const r = t.getBoundingClientRect(); const s = document.getElementById('dashboard-sidebar').getBoundingClientRect(); return { opacity: getComputedStyle(t).opacity, outside: r.right <= s.left + 1 }; })()`);
  check("focused icon shows its tooltip beside the rail (towards the content)", tip?.text === "إدارة المعلمين" && tipVisible.opacity === "1" && tipVisible.outside, { tip, tipVisible });
  await shot("collapsed-1280");
  await go("/admin/teachers");
  await waitFor("!!document.querySelector('.dashboard-shell')");
  check("collapsed preference persists across navigation and reload", (await js("document.querySelector('.dashboard-shell').dataset.sidebar")) === "collapsed");
  const storage = await js("Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])");
  check("localStorage holds only the sidebar UI word (no auth data)", JSON.stringify(storage) === JSON.stringify([["alnajah.admin.sidebar", "collapsed"]]), storage);
  await js(`document.querySelector(${JSON.stringify(toggleSel)}).click()`);
  await sleep(450);
  check("expand restores ≈264px", (await js("Math.round(document.getElementById('dashboard-sidebar').getBoundingClientRect().width)")) >= 240);

  // ================================================================ logout position
  const logoutPos = await js(`(() => { const s = document.getElementById('dashboard-sidebar'); const focusables = [...s.querySelectorAll('a,button')]; const last = focusables.at(-1); const r = last.getBoundingClientRect(); return { last: last.textContent.trim(), bottomGap: Math.round(innerHeight - r.bottom) }; })()`);
  check("logout is the last sidebar control and sits at its very bottom", logoutPos.last === "تسجيل الخروج" && logoutPos.bottomGap <= 24, logoutPos);

  // ================================================================ teacher management still works
  await go("/admin/teachers");
  await has("معلم منتظر رقم 7");
  const list = await js(`({ filters: [...document.querySelectorAll('nav[aria-label="تصفية المعلمين حسب الحالة"] a')].map((a) => a.textContent), current: document.querySelector('nav[aria-label="تصفية المعلمين حسب الحالة"] a[aria-current=page]')?.textContent, rows: document.querySelectorAll('table tbody tr').length })`);
  check("teacher list: filters, current filter, rows", list.filters.length === 4 && list.current === "قيد المراجعة" && list.rows === db.pending, list);
  const listHeadings = await js(`(() => { const h = [...document.querySelectorAll('h1')].filter((x) => x.checkVisibility()); const r = h[0].getBoundingClientRect(); return { count: h.length, text: h[0].textContent, visuallyHidden: r.width <= 1 && r.height <= 1, headerTitle: document.querySelector('header p').textContent }; })()`);
  check("list: one h1 «إدارة المعلمين» for AT, not repeated on screen (the header shows the title)", listHeadings.count === 1 && listHeadings.text === "إدارة المعلمين" && listHeadings.visuallyHidden && listHeadings.headerTitle === "إدارة المعلمين", listHeadings);
  check("profile-missing teacher is listed with a visible warning", await js("[...document.querySelectorAll('table tbody tr')].some((tr) => tr.textContent.includes('ملف ناقص') && tr.textContent.includes('الملف غير مكتمل'))"));
  await shot("teachers-1280");

  // pagination (20 per page) on the approved filter
  await go("/admin/teachers?status=approved");
  await waitFor("document.querySelectorAll('table tbody tr').length > 0");
  const page1 = await js(`({ rows: document.querySelectorAll('table tbody tr').length, pager: document.querySelector('nav[aria-label="التنقل بين صفحات القائمة"]')?.innerText })`);
  await clickText('nav[aria-label="التنقل بين صفحات القائمة"] a', "التالي");
  await waitFor("location.search.includes('page=2')");
  await waitFor("document.querySelector('nav[aria-label=\"التنقل بين صفحات القائمة\"]')?.innerText.includes('صفحة 2')");
  const page2 = await js(`({ rows: document.querySelectorAll('table tbody tr').length, url: location.search })`);
  const approvedTotal = await countBy("approved");
  check("pagination: 20 rows on page 1, the rest on page 2, filter kept in the URL", page1.rows === 20 && page1.pager.includes("صفحة 1 من 2") && page2.rows === approvedTotal - 20 && page2.url === "?status=approved&page=2", { page1, page2, approvedTotal });

  // network failure on a load → message + retry (never automatic)
  mocks = [{ match: (u, m) => m === "GET" && u.includes("/admin/teachers?"), fail: true }];
  await go("/admin/teachers?status=rejected");
  const netFail = await has("تعذّر تحميل البيانات.");
  mocks = [];
  await clickText("button", "إعادة المحاولة");
  check("network error on the list → message, then «إعادة المحاولة» loads it", netFail && (await waitFor("document.querySelectorAll('table tbody tr').length > 0")));

  // details: unknown id (404), malformed id (no request), missing profile (no decision)
  await go("/admin/teachers/details?id=0123456789abcdef01234567");
  check("unknown teacher id → «لم يتم العثور على هذا المعلم»", await has("لم يتم العثور على هذا المعلم"));
  const getsBeforeBad = gets.length;
  await go("/admin/teachers/details?id=not-an-id");
  check("malformed id → not found without sending a request", (await has("لم يتم العثور على هذا المعلم")) && !gets.slice(getsBeforeBad).some((p) => p.includes("not-an-id")));
  await go(`/admin/teachers/details?id=${noProfileId}`);
  await has("ملف المعلم غير مكتمل");
  check("missing profile → explained, no approve/reject buttons", !(await js("[...document.querySelectorAll('button')].some((b) => /اعتماد المعلم|رفض الطلب/.test(b.textContent))")));

  await go("/admin/teachers");
  await has("معلم منتظر رقم 7");
  await clickText("table a", "مراجعة الطلب");
  await waitFor("location.pathname === '/admin/teachers/details'");
  await has("قرار الإدارة");
  check("details page: header title «تفاصيل المعلم», teachers nav current", (await js("document.querySelector('header p').textContent")) === "تفاصيل المعلم" && (await js("document.querySelector('#dashboard-sidebar a[aria-current=page]')?.textContent.trim()")) === "إدارة المعلمين");
  const detailsId = await js("new URLSearchParams(location.search).get('id')");
  const detailsH1 = await js("[...document.querySelectorAll('h1')].filter((h) => h.checkVisibility()).map((h) => h.textContent)");
  check("details: exactly one h1 — the teacher's name (distinct from the header title)", detailsH1.length === 1 && detailsH1[0] === "معلم منتظر رقم 7", detailsH1);
  const adminCookieForApi = await apiLogin(ADMIN.email);
  const rawDetails = await (await fetch(`${API}/admin/teachers/${detailsId}`, { headers: { Cookie: adminCookieForApi, Origin: APP } })).text();
  check("details API carries no secret fields", !/passwordHash|tokenHash|emailVerification|sessions?Id/i.test(rawDetails), rawDetails.slice(0, 200));
  await shot("details-1280");

  // approve dialog: open, Escape, then 429 (mocked), then a real approve
  await clickText("button", "اعتماد المعلم");
  await sleep(250);
  check("approve dialog opens as a modal with focus on «إلغاء»", (await js("!!document.querySelector('dialog:modal')")) && (await js("document.activeElement?.textContent.trim()")) === "إلغاء");
  await shot("dialog-approve-1280");
  await key("Escape", "Escape", 27);
  await sleep(200);
  check("Escape closes the dialog", !(await js("!!document.querySelector('dialog:modal')")));
  mocks = [{ match: (u, m) => m === "POST" && u.endsWith(`/admin/teachers/${detailsId}/approve`), status: 429, body: { success: false, error: { code: "RATE_LIMITED", message: "x", details: { retryAfterSeconds: 30 } } } }];
  await clickText("button", "اعتماد المعلم");
  await sleep(200);
  await clickText("dialog button[type=submit]", "تأكيد الاعتماد");
  check("429 → stays in the dialog with the retry time, nothing changed", (await has("بعد 30 ثانية")) && (await countBy("pending_approval")) === db.pending);
  mocks = [];
  await clickText("dialog button[type=submit]", "تأكيد الاعتماد");
  check("approve → success notice and the server's new status", (await has("تم اعتماد المعلم بنجاح")) && (await waitFor("document.body.innerText.includes('معتمد')")));
  const approvedNow = await col("users").findOne({ _id: new mongoose.Types.ObjectId(detailsId) });
  check("database: teacher approved", approvedNow.status === "approved", approvedNow.status);
  await sleep(500);
  const approvalMail = readOutbox(copy.outbox).filter((m) => m.kind === "teacher_decision" && m.to === approvedNow.email);
  check("one approval notice in the isolated outbox for that teacher", approvalMail.length === 1 && approvalMail[0].decision === "approved", approvalMail.map((m) => m.decision));
  const approvedLogin = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email: approvedNow.email, password: PASSWORD }) });
  check("the approved teacher can now log in as approved", approvedLogin.status === 200 && (await approvedLogin.json()).data?.user?.status === "approved");

  // reject: an invalid reason is caught before sending; then a valid optional reason
  await go(`/admin/teachers/details?id=${pendingIds[0]}`);
  await has("قرار الإدارة");
  await clickText("button", "رفض الطلب");
  await sleep(250);
  const rejectPostsBefore = posts.filter((p) => p.endsWith(`/${pendingIds[0]}/reject`)).length;
  await fill("dialog textarea[name=reason]", "not arabic");
  await clickText("dialog button[type=submit]", "تأكيد الرفض");
  await sleep(300);
  check("a non-Arabic reason is refused in the dialog without any request", (await js("document.querySelector('dialog textarea[name=reason]').getAttribute('aria-invalid') === 'true'")) && posts.filter((p) => p.endsWith(`/${pendingIds[0]}/reject`)).length === rejectPostsBefore);
  await fill("dialog textarea[name=reason]", "المستندات غير واضحة");
  await clickText("dialog button[type=submit]", "تأكيد الرفض");
  await has("تم رفض طلب المعلم");
  const rejectedNow = await col("users").findOne({ _id: pendingIds[0] });
  check("reject with an optional reason → database rejected + reason", rejectedNow.status === "rejected" && rejectedNow.statusReason === "المستندات غير واضحة", rejectedNow.statusReason);
  await sleep(500);
  check("one rejection notice in the isolated outbox", readOutbox(copy.outbox).filter((m) => m.kind === "teacher_decision" && m.to === rejectedNow.email && m.decision === "rejected").length === 1);
  const rejectedLogin = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email: rejectedNow.email, password: PASSWORD }) });
  const rejectedLoginBody = await rejectedLogin.json();
  check("the rejected teacher's login is refused with the reason", rejectedLogin.status === 403 && rejectedLoginBody.error?.code === "ACCOUNT_REJECTED" && rejectedLoginBody.error?.details?.reason === "المستندات غير واضحة", rejectedLoginBody.error);

  // a double click on «تأكيد الاعتماد» sends exactly one request
  await go(`/admin/teachers/details?id=${pendingIds[2]}`);
  await has("قرار الإدارة");
  await clickText("button", "اعتماد المعلم");
  await sleep(250);
  await js("(() => { const b = document.querySelector('dialog button[type=submit]'); b.click(); b.click(); })()");
  await has("تم اعتماد المعلم بنجاح");
  check("double confirm → exactly one approve request", posts.filter((p) => p.endsWith(`/${pendingIds[2]}/approve`)).length === 1, posts.filter((p) => p.includes(String(pendingIds[2]))));

  // 409: decided meanwhile by someone else
  await go(`/admin/teachers/details?id=${pendingIds[1]}`);
  await has("قرار الإدارة");
  const adminCookie = await apiLogin(ADMIN.email);
  await fetch(`${API}/admin/teachers/${pendingIds[1]}/approve`, { method: "POST", headers: { Cookie: adminCookie, Origin: APP, "Content-Type": "application/json" }, body: "{}" });
  await clickText("button", "اعتماد المعلم");
  await sleep(200);
  await clickText("dialog button[type=submit]", "تأكيد الاعتماد");
  check("409 conflict → info notice and the record reloaded from the server", (await has("تم اتخاذ قرار بشأن هذا المعلم مسبقًا")) && !(await js("!!document.querySelector('dialog:modal')")));

  // 401 during a decision (session expired) → sent to login with the one-time notice; nothing decided
  await go(`/admin/teachers/details?id=${pendingIds[3]}`);
  await has("قرار الإدارة");
  mocks = [{ match: (u, m) => m === "POST" && u.endsWith(`/admin/teachers/${pendingIds[3]}/approve`), status: 401, body: { success: false, error: { code: "SESSION_EXPIRED", message: "x" } } }];
  await clickText("button", "اعتماد المعلم");
  await sleep(200);
  await clickText("dialog button[type=submit]", "تأكيد الاعتماد");
  await waitFor("location.pathname === '/login'");
  mocks = [];
  check("401 mid-decision → /login with the one-time «انتهت جلستك» notice and next=…, teacher still pending", (await has("انتهت جلستك")) && (await path()).startsWith("/login?next=%2Fadmin%2Fteachers%2Fdetails") && (await col("users").findOne({ _id: pendingIds[3] })).status === "pending_approval", await path());
  await login(ADMIN.email);

  // ================================================================ mobile drawer & mobile search
  await viewport(375, 812);
  await go("/admin");
  await has("مرحبًا بك في لوحة الإدارة");
  check("mobile: collapse toggle hidden", (await js(`getComputedStyle(document.querySelector(${JSON.stringify(toggleSel)})).display`)) === "none");
  check("mobile: rail hidden, menu button shown, inline search hidden", !(await js("getComputedStyle(document.getElementById('dashboard-sidebar')).display !== 'none'")) && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(menuSel)})).display !== 'none'`)) && (await js(`getComputedStyle(document.querySelector(${JSON.stringify(comboSel)}).closest('.md\\\\:flex')).display === 'none'`)));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).focus(); document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  const drawer = await js(`(() => { const d = document.querySelector('dialog.dashboard-drawer'); const r = d.getBoundingClientRect(); const items = [...d.querySelectorAll('a,button')]; const last = items.at(-1).getBoundingClientRect(); return { modal: d.matches(':modal'), right: Math.round(r.right), vw: innerWidth, focusInside: d.contains(document.activeElement), last: items.at(-1).textContent.trim(), lastBottomGap: Math.round(innerHeight - last.bottom) }; })()`);
  check("drawer opens as a modal from the right with focus inside", drawer.modal && drawer.right === drawer.vw && drawer.focusInside, drawer);
  check("logout at the very bottom of the drawer", drawer.last === "تسجيل الخروج" && drawer.lastBottomGap <= 24, drawer);
  check("phones: the admin's name and role are shown in the drawer, above logout", await js(`(() => { const d = document.querySelector('dialog.dashboard-drawer'); const t = d.innerText; return t.includes(${JSON.stringify(ADMIN.fullName)}) && t.includes('مدير المنصة') && t.indexOf(${JSON.stringify(ADMIN.fullName)}) < t.lastIndexOf('تسجيل الخروج'); })()`));
  const phoneAccount = await js(`(() => { const a = document.querySelector(${JSON.stringify(accountSel)}); if (!a) return { missing: true }; const span = [...a.querySelectorAll('span')].find((s) => s.textContent === ${JSON.stringify(ADMIN.fullName)}); const r = span?.getBoundingClientRect(); return { inTree: !!span, onScreen: !!r && r.width > 1 && r.height > 1 }; })()`);
  check("phones: the header keeps the name for assistive technology only", phoneAccount?.inTree === true && phoneAccount?.onScreen === false, phoneAccount);
  await shot("drawer-375");
  check("background is inert while the drawer is open", (await js(`(() => { const b = document.querySelector(${JSON.stringify(menuSel)}); const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.left + 5, r.top + 5); return !b.contains(el); })()`)));
  await key("Escape", "Escape", 27);
  await sleep(350);
  check("Escape closes the drawer and focus returns to the menu button", !(await js("document.querySelector('dialog.dashboard-drawer').open")) && (await js(`document.activeElement === document.querySelector(${JSON.stringify(menuSel)})`)));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await mouseClick(15, 400);
  await sleep(300);
  check("backdrop click closes the drawer", !(await js("document.querySelector('dialog.dashboard-drawer').open")));
  await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
  await sleep(400);
  await js(`[...document.querySelectorAll('dialog.dashboard-drawer a')].find((a) => a.textContent.includes('إدارة المعلمين')).click()`);
  await waitFor("location.pathname === '/admin/teachers'");
  await sleep(400);
  check("choosing a page closes the drawer and navigates", (await path()) === "/admin/teachers" && !(await js("document.querySelector('dialog.dashboard-drawer').open")));
  await js(`document.querySelector('header button[aria-controls=dashboard-search-panel]').click()`);
  await sleep(300);
  check("mobile search button opens a panel with the field focused", (await js("document.activeElement?.getAttribute('role') === 'combobox' && !!document.getElementById('dashboard-search-panel')")));
  await shot("search-panel-375");
  await key("Escape", "Escape", 27);
  await key("Escape", "Escape", 27);
  await sleep(200);
  check("Escape (closed list, empty field) closes the panel and returns focus", !(await js("!!document.getElementById('dashboard-search-panel')")) && (await js("document.activeElement?.getAttribute('aria-controls') === 'dashboard-search-panel'")));

  // ================================================================ owner review screenshots (stable names)
  const setMode = async (mode) => { await js(`localStorage.setItem('alnajah.admin.sidebar', '${mode}')`); };
  const settle = async () => { await waitFor("!document.querySelector('[aria-busy=true]') && !document.querySelector('[role=status] svg.animate-spin')", 8000); await sleep(600); };
  const reviewDetails = `/admin/teachers/details?id=${pendingIds[4]}`;
  for (const w of [1440, 1280]) {
    await viewport(w, 900);
    for (const mode of ["expanded", "collapsed"]) {
      await go("/admin");
      await setMode(mode);
      for (const [name, p] of [["home", "/admin"], ["teachers", "/admin/teachers"], ["details", reviewDetails]]) {
        await go(p);
        await settle();
        await shot(`review-${w}-${mode}-${name}`);
      }
    }
  }
  await setMode("expanded");
  for (const w of [390, 320]) {
    await viewport(w, 844);
    for (const [name, p] of [["home", "/admin"], ["teachers", "/admin/teachers"], ["details", reviewDetails]]) {
      await go(p);
      await settle();
      await shot(`review-${w}-${name}`);
    }
    await go("/admin");
    await settle();
    await js(`document.querySelector(${JSON.stringify(menuSel)}).click()`);
    await sleep(500);
    await shot(`review-${w}-drawer`);
    await key("Escape", "Escape", 27);
    await sleep(300);
  }

  // ================================================================ responsive sweep
  for (const w of VIEWPORTS) {
    await viewport(w);
    for (const p of ["/admin", "/admin/teachers", `/admin/teachers/details?id=${pendingIds[2]}`]) {
      await go(p);
      await sleep(400);
      const o = await overflow();
      const head = await js("(() => { const h = document.querySelector('.dashboard-shell header'); const r = h.getBoundingClientRect(); return { h: Math.round(r.height), clipped: [...h.querySelectorAll('button,input,p')].some((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.left < -1 || b.right > innerWidth + 1); }) }; })()");
      const small = await js(`[...document.querySelectorAll('.dashboard-shell button, .dashboard-shell a, .dashboard-shell input')].filter((e) => { const r = e.getBoundingClientRect(); return e.offsetParent && r.width > 0 && r.height < 40 && !e.closest('[hidden]') && !e.classList.contains('sr-only'); }).map((e) => e.textContent.trim().slice(0, 20) + ':' + Math.round(e.getBoundingClientRect().height)).slice(0, 4)`);
      check(`${w}px ${p.split("?")[0]}: no overflow, header intact, targets ≥ 40px`, !o && !head.clipped && head.h >= 60 && small.length === 0, { o, head, small });
    }
    await go("/admin");
    await sleep(500);
    await shot(`home-${w}`);
  }

  // ================================================================ logout (real request, session invalidated)
  await viewport(1280);
  await go("/admin");
  await waitFor("!!document.querySelector('#dashboard-sidebar button')");
  const postsBefore = posts.filter((p) => p.endsWith("/auth/logout")).length;
  await js(`[...document.querySelectorAll('#dashboard-sidebar button')].find((b) => b.textContent.includes('تسجيل الخروج')).click()`);
  await waitFor("location.pathname === '/login'", 10000);
  check("sidebar logout sends POST /auth/logout and lands on /login", posts.filter((p) => p.endsWith("/auth/logout")).length === postsBefore + 1 && (await path()).startsWith("/login"));
  await go("/admin");
  await waitFor("location.pathname === '/login'");
  check("after logout /admin is no longer reachable (session invalidated)", (await path()).startsWith("/login"));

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

// Sprint 3 — student registration & memberships in a real Chrome: production Next.js (:3100, built for the isolated API)
// → isolated copy of the compiled API (:4100, own temporary outbox) → a "*_test" database. Requests to the developer's
// :3000 / :4000 are blocked and counted. Usage (from the repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/student-membership.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API, APP, PASSWORD, assertPortsFree, chromePath, connectTestDatabase, latestToken, mongoose, prepareApiCopy, readOutbox, seedUser, sleep, startApi, startWeb, waitForStack,
} from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-e2e-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9383);
await assertPortsFree();
const col = await connectTestDatabase();
const wipe = () => Promise.all(["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles"].map((c) => col(c).deleteMany({})));
await wipe();
await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
const copy = prepareApiCopy();
const OUTBOX = copy.outbox;
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-e2e-chrome-"));
const api = startApi(copy.dir, { STUDENT_REGISTRATION_ENABLED: "true" });
const web = startWeb();
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 300)}`); };
const blockedDev = [];
const posts = [];
let mocks = [];
const outbox = () => readOutbox(OUTBOX);
const tokenFor = (to) => latestToken(OUTBOX, to);

// Direct API helpers (setup only; every user-facing step below goes through the UI).
async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return r.headers.get("set-cookie").split(";")[0];
}
const apiPost = async (cookie, path, body = {}) => (await fetch(API + path, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })).json();
async function apiStudent(email, fullName, code) {
  await apiPost(null, "/auth/student/register", { email, ageCategory: "adult" });
  await sleep(300);
  return apiPost(null, "/auth/student/complete-registration", { token: tokenFor(email), ageCategory: "adult", fullName, password: PASSWORD, groupCode: code });
}

try {
  await waitForStack({ web: true });
  const ta = await apiLogin("ta@example.com");
  const g1 = (await apiPost(ta, "/teacher/groups", { name: "الرياضيات للصف العاشر" })).data.group;
  const g2 = (await apiPost(ta, "/teacher/groups", { name: "الفيزياء للصف العاشر" })).data.group;
  const fmt = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

  let ws;
  for (let i = 0; i < 40 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); const u = l.find((t) => t.type === "page")?.webSocketDebuggerUrl; if (u) { const s = new WebSocket(u); await new Promise((r, j) => { s.onopen = r; s.onerror = j; }); ws = s; } } catch {} await sleep(250); }
  let id = 0; const pend = new Map(); const exceptions = [];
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
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }, { urlPattern: "*localhost:4100/api/v1/auth/student/*" }, { urlPattern: "*localhost:4100/api/v1/student/*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: url.startsWith("http") ? url : APP + url }); await sleep(900); };
  const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const path = () => js("location.pathname + location.search");
  const text = () => js("document.body.innerText");
  const has = (t) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.offsetParent !== null && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const clickExact = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.trim() === ${JSON.stringify(t)} && x.offsetParent !== null && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const doubleClickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.offsetParent !== null); if (!b) return false; b.click(); b.click(); return true; })()`);
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w) => send("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const postsTo = (suffix) => posts.filter((p) => p.endsWith(suffix)).length;
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(600);
  };
  const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  await viewport(1440);

  // ===================== registration: gate and age policy
  mocks = [{ match: (u) => u.endsWith("/auth/student/registration-status"), status: 200, body: { success: true, data: { enabled: false, allowedAgeCategories: [] }, message: "" } }];
  await go("/register/student");
  check("gate closed on the server → 'تسجيل الطلاب غير متاح حاليًا', no age choice, no email field", (await has("تسجيل الطلاب غير متاح حاليًا")) && (await js("!document.querySelector('input[name=ageCategory]') && !document.querySelector('input[name=email]')")));
  mocks = [];
  await go("/register/student");
  check("gate open → three age categories, no email field yet", (await waitFor("document.querySelectorAll('input[name=ageCategory]').length === 3")) && (await js("!document.querySelector('input[name=email]')")));
  check("the age wording is a declaration, never verified age", (await text()).includes("اختيارك إقرار منك بعمرك، وليس تحققًا رسميًا منه."));
  await clickText("button", "متابعة");
  check("continue without a choice → Arabic error, no request", (await has("اختر فئتك العمرية للمتابعة.")) && postsTo("/student/register") === 0);
  await js("document.querySelector('input[value=minor_13_17]').click(), true"); await clickText("button", "متابعة");
  check("13–17 → guardian-consent explanation, NO form, no request", (await has("موافقة موثّقة من وليّ الأمر")) && (await js("!document.querySelector('input[name=email]')")) && postsTo("/student/register") === 0);
  await clickText("button", "تغيير الفئة العمرية");
  await waitFor("!!document.querySelector('input[value=under_13]')");
  await js("document.querySelector('input[value=under_13]').click(), true"); await clickText("button", "متابعة");
  check("under 13 → independent registration prohibited, NO form", (await has("لا يمكن للطلاب دون 13 عامًا إنشاء حساب بأنفسهم")) && (await js("!document.querySelector('input[name=email]')")));
  await clickText("button", "تغيير الفئة العمرية");
  await waitFor("!!document.querySelector('input[value=adult]')");
  await js("document.querySelector('input[value=adult]').click(), true"); await clickText("button", "متابعة");
  check("adult → the email form", await waitFor("!!document.querySelector('input[name=email]')"));
  await fill("input[name=email]", "sara@example.com");
  await doubleClickText("button", "إرسال رابط التحقق");
  check("double click → ONE register request; /register/student/check-email with the student steps", (await waitFor("location.pathname === '/register/student/check-email'")) && (await has("وأدخل رمز المجموعة")) && postsTo("/student/register") === 1, posts);
  await sleep(500);
  const token = tokenFor("sara@example.com");
  check("the verification email is in the isolated outbox (student wording)", token && outbox().some((m) => m.kind === "verification" && /حساب طالب/.test(m.text)));

  // ===================== completion
  await go(`/verify-email?token=${encodeURIComponent(token)}`);
  check("the link opens the STUDENT form; the token leaves the address bar", (await has("أكمل بيانات حساب الطالب")) && !(await path()).includes("token"), await path());
  await clickText("button", "إنشاء الحساب وإرسال طلب الانضمام"); await sleep(400);
  check("empty submit → Arabic field errors (incl. the adult declaration), focus on the first, NO request", (await js("document.querySelectorAll('[aria-invalid=true]').length")) >= 4 && (await text()).includes("يجب أن تؤكد أن عمرك 18 عامًا أو أكثر للمتابعة.") && postsTo("/student/complete-registration") === 0 && (await js("document.activeElement?.getAttribute('aria-invalid') === 'true'")));
  await fill("input[name=fullName]", "سارة أحمد علي"); await fill("input[name=password]", PASSWORD); await fill("input[name=confirmPassword]", PASSWORD);
  await fill("input[name=groupCode]", "ZZZZ-ZZZZ"); await js("document.querySelector('input[name=ageConfirmation]').click(), true");
  await clickText("button", "إنشاء الحساب وإرسال طلب الانضمام");
  check("unknown code → the server's generic error on the code field; nothing created", (await has("رمز المجموعة غير صحيح")) && postsTo("/student/complete-registration") === 1 && (await col("users").countDocuments({ role: "student" })) === 0);
  mocks = [{ match: (u, m) => m === "POST" && u.endsWith("/auth/student/complete-registration"), fail: true }];
  await fill("input[name=groupCode]", fmt(g1.code).toLowerCase());
  await clickText("button", "إنشاء الحساب وإرسال طلب الانضمام");
  check("network failure → 'try logging in first' message, ONE attempt, no automatic retry", (await has("لا تُعد الإرسال الآن")) && postsTo("/student/complete-registration") === 2);
  mocks = [];
  await sleep(1200);
  check("…and still only that one attempt after waiting", postsTo("/student/complete-registration") === 2);
  await doubleClickText("button", "إنشاء الحساب وإرسال طلب الانضمام");
  check("double click → ONE completion; success names the group and says it awaits the teacher", (await has("بانتظار موافقة المعلم")) && (await text()).includes(g1.name) && postsTo("/student/complete-registration") === 3);
  check("DB: one approved student, one profile (self-declared adult), one pending membership", (await col("users").countDocuments({ role: "student", status: "approved" })) === 1 && (await col("studentProfiles").countDocuments({ ageAssurance: "self_declared" })) === 1 && (await col("memberships").countDocuments({ status: "pending" })) === 1);

  // ===================== student dashboard (pending)
  await login("sara@example.com");
  check("student lands on /student with the real pending request", (await path()) === "/student" && (await has("طلبات قيد المراجعة")) && (await text()).includes(g1.name) && (await text()).includes("بانتظار موافقة المعلم"));
  check("no fake counts or lesson/quiz content on the dashboard", !/دروس|اختبار|واجب/.test(await text()));
  await go("/teacher");
  check("role guard: a student on /teacher is sent to /student", await waitFor("location.pathname === '/student'"));

  // ===================== teacher review and approval
  await login("ta@example.com");
  await go(`/teacher/groups/details?id=${g1.id}`);
  await waitFor("[...document.querySelectorAll('a')].some((a) => a.textContent.includes('إدارة الطلاب'))");
  await clickText("a", "إدارة الطلاب");
  check("'إدارة الطلاب' opens the group's students page", await waitFor(`location.pathname === '/teacher/groups/students'`));
  check("pending card: name + masked email, never the clear email", (await has("سارة أحمد علي")) && (await text()).includes("s***@example.com") && !(await text()).includes("sara@example.com"));
  // Keyboard: focus "قبول" and press Enter (a real activation, so the dialog knows its opener).
  await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'قبول'); b.focus(); return true; })()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: String.fromCharCode(13) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  check("keyboard Enter on 'قبول' opens an accessible confirmation dialog (focus on cancel)", (await waitFor("document.querySelector('dialog')?.open === true")) && (await js("document.activeElement?.textContent?.includes('إلغاء')")));
  await key("Escape", "Escape", 27);
  check("Escape closes the dialog and returns focus to 'قبول'; nothing sent", (await waitFor("document.querySelector('dialog')?.open === false")) && (await js("document.activeElement?.textContent?.trim() === 'قبول'")) && postsTo("/approve") === 0);
  await clickExact("button", "قبول"); await waitFor("document.querySelector('dialog')?.open === true");
  await doubleClickText("dialog button[type=submit]", "تأكيد القبول");
  check("the page shows the real approved count out of 200 (contract §P.8)", await has("الطلاب المقبولون: 1 من 200"));
  check("double confirm → ONE approve request; success 'تم قبول …' (no email claim)", (await has("تم قبول سارة أحمد علي.")) && postsTo("/approve") === 1 && !/أُرسل.*البريد/.test(await text()));
  await sleep(400);
  check("approval email written to the isolated outbox for the student", outbox().filter((m) => m.kind === "membership_decision" && m.decision === "approved" && m.to === "sara@example.com").length === 1);
  await clickText("button", "الطلاب المقبولون");
  check("approved tab lists her with 'إزالة من المجموعة'", (await has("سارة أحمد علي")) && (await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.includes('إزالة من المجموعة'))")));
  await go("/student");
  check("role guard: a teacher on /student is sent to /teacher", await waitFor("location.pathname === '/teacher'"));

  // ===================== rejection with a reason (second student via the API)
  const omar = await apiStudent("omar@example.com", "عمر خالد يوسف", g1.code);
  check("setup: second student pending", omar.data?.membershipStatus === "pending");
  await go(`/teacher/groups/students?id=${g1.id}`);
  await has("عمر خالد يوسف");
  await clickExact("button", "رفض"); await waitFor("document.querySelector('dialog')?.open === true");
  await fill("dialog textarea[name=reason]", "Group full");
  await clickText("dialog button[type=submit]", "تأكيد الرفض");
  check("a non-Arabic reason → field error in the dialog, NO request", (await has("اكتب سبب الرفض بالعربية")) && postsTo("/reject") === 0);
  await fill("dialog textarea[name=reason]", "المجموعة مكتملة حاليًا");
  await clickText("dialog button[type=submit]", "تأكيد الرفض");
  check("reject with an Arabic reason → one request, 'تم رفض طلب …'", (await has("تم رفض طلب عمر خالد يوسف.")) && postsTo("/reject") === 1);
  await clickText("button", "الطلبات المرفوضة");
  check("rejected tab shows the reason", await has("المجموعة مكتملة حاليًا"));

  // ===================== student: approved, leave, join, invalid codes
  await login("sara@example.com");
  check("approved group appears under 'مجموعاتي'", (await has("مجموعاتي")) && (await text()).includes("أنت عضو في هذه المجموعة."));
  await fill("input[name=groupCode]", "abc"); await clickText("button", "إرسال طلب الانضمام");
  check("malformed code → field error, NO request", (await has("رمز المجموعة يتكوّن من 8 رموز")) && postsTo("/student/memberships") === 0);
  await fill("input[name=groupCode]", "ZZZZ-ZZZZ"); await clickText("button", "إرسال طلب الانضمام");
  check("unknown code → the generic server error, one request", (await has("رمز المجموعة غير صحيح")) && postsTo("/student/memberships") === 1);
  await fill("input[name=groupCode]", fmt(g2.code)); await doubleClickText("button", "إرسال طلب الانضمام");
  check("join group 2 (double click → one request) → pending in its own card", (await has(`أُرسل طلب انضمامك إلى «${g2.name}»`)) && postsTo("/student/memberships") === 2);
  check("the two groups are distinct: one approved, one pending", await waitFor(`document.body.innerText.includes(${JSON.stringify(g2.name)}) && document.body.innerText.includes('طلبات قيد المراجعة')`));
  await clickText("button", "مغادرة المجموعة"); await waitFor("document.querySelector('dialog')?.open === true");
  check("leave dialog explains immediate loss and the 24-hour rule", (await text()).includes("ستفقد الوصول إليها فورًا"));
  await clickText("dialog button[type=submit]", "تأكيد المغادرة");
  check("leave → 'غادرت المجموعة.'; the membership is listed as ended (left)", (await has("غادرت المجموعة.")) && (await has("غادرت هذه المجموعة.")) && postsTo("/leave") === 1);
  check("leaving group 1 did not change group 2 (still pending)", (await col("memberships").countDocuments({ groupId: new mongoose.Types.ObjectId(g2.id), status: "pending" })) === 1);

  // ===================== rejected student: reason, cooldown
  await login("omar@example.com");
  check("rejected student sees the reason and the re-request date", (await has("المجموعة مكتملة حاليًا")) && (await text()).includes("يمكنك إرسال طلب جديد بعد"));
  await fill("input[name=groupCode]", fmt(g1.code)); await clickText("button", "إرسال طلب الانضمام");
  check("re-request before 24 h → Arabic wait message", await has("لا يمكنك إرسال طلب جديد لهذه المجموعة الآن. حاول بعد"));

  // ===================== teacher removal: no automatic rejoin
  const lina = await apiStudent("lina@example.com", "لينا سمير فؤاد", g1.code);
  await apiPost(ta, `/teacher/memberships/${lina.data.membership.id}/approve`);
  await login("ta@example.com");
  await go(`/teacher/groups/students?id=${g1.id}&status=approved`);
  await has("لينا سمير فؤاد");
  await clickText("button", "إزالة من المجموعة"); await waitFor("document.querySelector('dialog')?.open === true");
  await clickText("dialog button[type=submit]", "تأكيد الإزالة");
  check("teacher removes a student → 'تمت إزالة …'", (await has("تمت إزالة لينا سمير فؤاد من المجموعة.")) && postsTo("/remove") === 1);
  await login("lina@example.com");
  check("removed student sees 'أزالك المعلم…'", await has("أزالك المعلم من هذه المجموعة"));
  await fill("input[name=groupCode]", fmt(g1.code)); await clickText("button", "إرسال طلب الانضمام");
  check("rejoin attempt → refused with the Arabic explanation", (await waitFor("document.querySelectorAll('[role=alert], .text-danger').length > 0")) && /لا يمكنك إعادة الانضمام إليها بنفسك/.test(await text()));

  // ===================== isolation: another teacher, anonymous
  await login("tb@example.com");
  await go(`/teacher/groups/students?id=${g1.id}`);
  check("teacher B on A's group → 'لم يتم العثور على هذه المجموعة', no student data", (await has("لم يتم العثور على هذه المجموعة")) && !(await text()).includes("سارة"));
  await send("Network.clearBrowserCookies");
  await go("/student");
  check("anonymous /student → /login?next=%2Fstudent", await waitFor("location.pathname + location.search === '/login?next=%2Fstudent'"), await path());

  // ===================== responsive, RTL, Arabic
  const pages = [];
  await login("sara@example.com");
  for (const w of [320, 375, 768, 1280, 1440]) {
    await viewport(w);
    await go("/student"); await has("مجموعاتي");
    const s = !(await overflow()); await shot(`student-${w}`);
    await go("/register/student");
    const r = !(await overflow());
    pages.push({ w, s, r });
  }
  await login("ta@example.com");
  for (const w of [320, 375, 768, 1280, 1440]) {
    await viewport(w);
    await go(`/teacher/groups/students?id=${g1.id}&status=approved`); await waitFor("document.querySelectorAll('main li').length > 0 || document.body.innerText.includes('لا يوجد')");
    const t = !(await overflow()); await shot(`teacher-students-${w}`);
    const entry = pages.find((p) => p.w === w); entry.t = t;
  }
  for (const p of pages) check(`${p.w}px: /student, /register/student and the teacher students page without horizontal overflow`, p.s && p.r && p.t, p);
  await viewport(1440);
  for (const p of [`/teacher/groups/students?id=${g1.id}`, "/register/student"]) {
    await go(p); await sleep(800);
    const lang = await js(`(() => { const c = document.body.cloneNode(true); c.querySelectorAll('[dir=ltr], script, style, bdi').forEach((e) => e.remove()); return { latin: (c.innerText.match(/[A-Za-z]{2,}/g) || []), dir: document.documentElement.dir, lang: document.documentElement.lang, font: getComputedStyle(document.body).fontFamily }; })()`);
    check(`${p.split("?")[0]}: lang ar, dir rtl, Cairo, no Latin word outside LTR islands`, lang.dir === "rtl" && lang.lang === "ar" && /Cairo/.test(lang.font) && lang.latin.length === 0, lang);
  }
  await login("sara@example.com"); await go("/student"); await sleep(800);
  const sl = await js(`(() => { const c = document.body.cloneNode(true); c.querySelectorAll('[dir=ltr], script, style, bdi').forEach((e) => e.remove()); return (c.innerText.match(/[A-Za-z]{2,}/g) || []); })()`);
  check("/student: no Latin word outside LTR islands", sl.length === 0, sl);
  await js("document.querySelector('button')?.blur(), document.body.focus(), true");
  let ring = null;
  for (let i = 0; i < 25 && !ring?.onCode; i++) {
    await key("Tab", "Tab", 9);
    ring = await js("(() => { const a = document.activeElement; const cs = a ? getComputedStyle(a) : null; return { onCode: a?.name === 'groupCode', visible: !!a && a.matches(':focus-visible') && (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1) }; })()");
  }
  check("Tab reaches the code input and its focus ring is visible (:focus-visible, outline ≥ 1px)", ring?.onCode && ring?.visible, ring);
  check("no uncaught page exception", exceptions.length === 0, exceptions);
  check("isolation: zero requests reached the developer's :3000 / :4000", blockedDev.length === 0, blockedDev);
} finally {
  console.log(`\n${checks.filter(Boolean).length}/${checks.length} passed`);
  chrome.kill(); api.kill(); web.kill();
  await sleep(500);
  await wipe(); await mongoose.disconnect();
  copy.cleanup();
  rmSync(profileDir, { recursive: true, force: true });
  process.exit(checks.every(Boolean) ? 0 : 1);
}

// Sprint 4 — educational content in a real Chrome: production Next.js (:3100, built for the isolated API) → isolated copy
// of the compiled API (:4100, temporary outbox and temporary private storage) → a "*_test" database. Requests to the
// developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (back)  npm run build
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/content.browser.mjs [screenshots-dir]
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API, APP, PASSWORD, assertPortsFree, chromePath, connectTestDatabase, ensureTestIndexes, mongoose, prepareApiCopy, samplePdf, seedUser, sleep, startApi, startWeb, tempStorageDir, waitForStack,
} from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-e2e-content-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9385);
await assertPortsFree();
const col = await connectTestDatabase();
const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations", "groups", "memberships", "studentProfiles", "lessons", "lessonAttachments"];
const wipe = () => Promise.all(COLLECTIONS.map((c) => col(c).deleteMany({})));
await wipe();
ensureTestIndexes();
const teacherA = await seedUser(col, { email: "ta@example.com", role: "teacher", fullName: "خالد محمود حسن" });
await seedUser(col, { email: "tb@example.com", role: "teacher", fullName: "منى سعيد علي" });
await seedUser(col, { email: "adm@example.com", role: "admin", fullName: "مدير الاختبار" });
const s1 = await seedUser(col, { email: "s1@example.com", role: "student", fullName: "سارة أحمد علي" });
const s2 = await seedUser(col, { email: "s2@example.com", role: "student", fullName: "عمر خالد يوسف" });
const storageDir = tempStorageDir();
const copy = prepareApiCopy();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-e2e-chrome-"));
const filesDir = mkdtempSync(join(tmpdir(), "alnajah-e2e-files-"));
const pdfPath = join(filesDir, "ملخص الوحدة الأولى.pdf");
writeFileSync(pdfPath, samplePdf("browser"));
const fakePath = join(filesDir, "صورة.pdf");
writeFileSync(fakePath, Buffer.from("GIF89a not really a pdf"));
const api = startApi(copy.dir, { CONTENT_STORAGE_DIR: storageDir });
const web = startWeb();
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + (JSON.stringify(detail) ?? "").slice(0, 300)}`); };
const blocked = [];
const posts = [];

async function apiLogin(email) {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { Origin: APP, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return r.headers.get("set-cookie").split(";")[0];
}
const apiCall = async (cookie, method, path, body) => {
  const r = await fetch(API + path, { method, headers: { Origin: APP, "Content-Type": "application/json", Cookie: cookie }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

try {
  await waitForStack({ web: true });
  const taCookie = await apiLogin("ta@example.com");
  const group = (await apiCall(taCookie, "POST", "/teacher/groups", { name: "الرياضيات للصف العاشر" })).body.data.group;
  const now = new Date();
  const mId = new mongoose.Types.ObjectId();
  const gid = new mongoose.Types.ObjectId(group.id);
  await col("memberships").insertMany([
    { _id: mId, groupId: gid, studentId: s1, teacherId: teacherA, status: "approved", removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: teacherA, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now },
    { groupId: gid, studentId: s2, teacherId: teacherA, status: "pending", removedBy: null, requestedAt: now, statusChangedAt: now, statusChangedBy: s2, rejectionReason: null, requestCount: 1, history: [], schemaVersion: 1, createdAt: now, updatedAt: now },
  ]);
  await col("groups").updateOne({ _id: gid }, { $push: { seats: { membershipId: mId, reservedAt: now } } });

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
      if (/localhost:(3000|4000)\b/.test(request.url)) { blocked.push(request.url); return send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }); }
      return send("Fetch.continueRequest", { requestId });
    }
  };
  for (const d of ["Page", "Runtime", "Network", "DOM"]) await send(`${d}.enable`);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: url.startsWith("http") ? url : APP + url }); await sleep(900); };
  const waitFor = async (expr, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const path = () => js("location.pathname + location.search");
  const text = () => js("document.body.innerText");
  const has = (t, ms) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`, ms);
  const fill = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  const clickText = (sel, t, exact = false) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => (${exact} ? x.textContent.trim() === ${JSON.stringify(t)} : x.textContent.includes(${JSON.stringify(t)})) && x.offsetParent !== null && !x.disabled); if (!b) return false; b.click(); return true; })()`);
  const doubleClickText = (sel, t) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.textContent.includes(${JSON.stringify(t)}) && x.offsetParent !== null); if (!b) return false; b.click(); b.click(); return true; })()`);
  const key = async (k, code, vk) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk }); };
  const setFile = async (selector, file) => {
    const { result } = await send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
    await send("DOM.setFileInputFiles", { files: [file], objectId: result.objectId });
  };
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const viewport = (w) => send("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const postsTo = (suffix) => posts.filter((p) => p.endsWith(suffix)).length;
  const login = async (email) => {
    await send("Network.clearBrowserCookies"); await go("/login");
    await fill("input[name=email]", email); await fill("input[name=password]", PASSWORD);
    await js("document.querySelector('form button[type=submit]').click(), true");
    await waitFor(`location.pathname !== '/login'`, 15000); await sleep(700);
  };
  await viewport(1440);

  // ============ teacher: entry point, empty state, create
  await login("ta@example.com");
  await go(`/teacher/groups/details?id=${group.id}`);
  check("the group details page offers «دروس المجموعة»", await waitFor(`[...document.querySelectorAll('a')].some((a) => a.textContent.includes('دروس المجموعة') && a.getAttribute('href') === '/teacher/groups/lessons?id=${group.id}')`));
  check("no global content entry in the teacher sidebar (content belongs to groups)", !(await js(`[...document.querySelectorAll('nav a')].some((a) => a.textContent.includes('الدروس') && !a.getAttribute('href').includes('?id='))`)));
  await clickText("a", "دروس المجموعة");
  check("the lessons page shows the empty state with «إضافة أول درس»", (await waitFor(`location.pathname === '/teacher/groups/lessons'`)) && (await has("لا توجد دروس في هذه المجموعة بعد")) && (await text()).includes("إضافة أول درس"));
  check("the header title is «دروس المجموعة» and «مجموعاتي» stays active", await js(`document.querySelector('header')?.innerText.includes('دروس المجموعة') && [...document.querySelectorAll('nav a[aria-current="page"]')].some((a) => a.textContent.includes('مجموعاتي'))`));
  await clickText("a", "إضافة أول درس");
  await waitFor("!!document.querySelector('input[name=title]')");
  await clickText("button", "إنشاء الدرس");
  const emptyShown = await has("اكتب عنوان الدرس.");
  const focused = await waitFor("document.activeElement?.name === 'title' && document.activeElement.getAttribute('aria-invalid') === 'true'", 3000);
  check("empty title → Arabic error on the field, focus on it, NO request", emptyShown && focused && postsTo("/lessons") === 0, { emptyShown, focused, active: await js("document.activeElement?.tagName + ':' + document.activeElement?.name"), posts: postsTo("/lessons") });
  await fill("input[name=title]", "مقدمة في المعادلات الخطية");
  await fill("textarea[name=description]", "نتعرّف في هذا الدرس على المعادلة الخطية وطريقة حلّها.");
  await doubleClickText("button", "إنشاء الدرس");
  check("double click → ONE create request → the editor with a 'created as draft' notice", (await waitFor("location.pathname === '/teacher/groups/lessons/edit'", 12000)) && (await has("تم إنشاء الدرس كمسودة")) && postsTo("/lessons") === 1, posts);
  const lessonId = new URL(APP + (await path())).searchParams.get("id");
  check("the lesson starts as «مسودة» and the student API does not show it", (await text()).includes("مسودة") && !(await js(`location.search.includes('created')`)));
  const s1Cookie = await apiLogin("s1@example.com");
  check("an approved student cannot read the draft (API 404)", (await apiCall(s1Cookie, "GET", `/student/lessons/${lessonId}`)).status === 404);

  // ============ video
  await fill("input[name=videoTitle]", "شرح الدرس بالفيديو");
  await fill("input[name=videoUrl]", "https://dailymotion.com/video/x7tgad0");
  await clickText("button", "إضافة الفيديو");
  check("an unsupported video link → Arabic field error, NO request", (await has("الرابط ليس رابط فيديو صالحًا من يوتيوب أو فيميو.")) && postsTo("/attachments/video") === 0);
  await fill("input[name=videoUrl]", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  check("a valid YouTube link is recognised before sending", await has("رابط يوتيوب صالح."));
  check("the privacy of external videos is stated honestly", (await text()).includes("خصوصية الفيديو يحكمها موقع يوتيوب أو فيميو"));
  await clickText("button", "إضافة الفيديو");
  check("video added (one request); the embed is the server's nocookie URL in a sandboxed iframe", (await has("تمت إضافة الفيديو.")) && postsTo("/attachments/video") === 1 && (await waitFor(`(() => { const f = document.querySelector('iframe'); return !!f && f.src.startsWith('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ') && f.getAttribute('sandbox')?.includes('allow-scripts') && !f.getAttribute('sandbox')?.includes('allow-top-navigation') && f.getAttribute('referrerpolicy') === 'strict-origin-when-cross-origin'; })()`)));

  // ============ PDF
  await waitFor("!!document.querySelector('input[name=pdfFile]')");
  await setFile("input[name=pdfFile]", fakePath);
  check("a file that is not a PDF (by its first bytes) → Arabic error, NO upload", (await has("اختر ملفًا بصيغة PDF فقط.")) && postsTo("/pdf") === 0);
  await setFile("input[name=pdfFile]", pdfPath);
  check("a valid PDF: name and size shown; the title is prefilled from the file name", (await has("الملف المختار:")) && (await js("document.querySelector('input[name=pdfTitle]').value === 'ملخص الوحدة الأولى'")));
  await doubleClickText("button", "رفع الملف");
  check("double click → ONE upload; success 'تم رفع الملف.'", (await has("تم رفع الملف.", 15000)) && postsTo("/pdf") === 1, posts);
  check("the PDF is listed with authorised «عرض» / «تنزيل» links to the API (no public path)", await waitFor(`(() => { const a = [...document.querySelectorAll('a')].filter((x) => x.href.includes('/api/v1/teacher/attachments/')); return a.length === 2 && a.some((x) => x.href.endsWith('/file') && x.target === '_blank' && x.rel.includes('noopener')) && a.some((x) => x.href.endsWith('/file?download=1')); })()`));
  check("the file is stored only in the temporary private storage", readdirSync(join(storageDir, "pdf")).length === 1);

  // ============ publish (dialog, keyboard)
  await js(`(() => { const b = [...document.querySelectorAll('section button')].find((x) => x.textContent.trim() === 'نشر'); b.focus(); return true; })()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: String.fromCharCode(13) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  check("keyboard Enter on «نشر» opens a confirmation dialog with focus on «إلغاء»", (await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)")) && (await js("document.activeElement?.textContent?.includes('إلغاء') && !!document.activeElement.closest('dialog[open]')")));
  await key("Escape", "Escape", 27);
  check("Escape closes it and returns focus to «نشر»; nothing sent", (await waitFor("![...document.querySelectorAll('dialog')].some((d) => d.open)")) && (await js("document.activeElement?.textContent?.trim() === 'نشر'")) && postsTo("/publish") === 0);
  await clickText("section button", "نشر", true);
  await waitFor("[...document.querySelectorAll('dialog')].some((d) => d.open)");
  await doubleClickText("dialog[open] button[type=submit]", "تأكيد النشر");
  check("double confirm → ONE publish; badge «منشور»", (await has("أصبح متاحًا للطلاب المقبولين")) && postsTo("/publish") === 1 && (await text()).includes("منشور"));

  // ============ revision conflict (edit from elsewhere)
  const fresh = (await apiCall(taCookie, "GET", `/teacher/lessons/${lessonId}`)).body.data.lesson;
  await apiCall(taCookie, "POST", `/teacher/lessons/${lessonId}/update`, { revision: fresh.revision, title: "عنوان من نافذة أخرى", description: fresh.description });
  await fill("input[name=title]", "عنواني الجديد من هذه النافذة");
  await clickText("button", "حفظ التعديلات");
  check("a stale save → conflict notice; the typed text is kept (not discarded)", (await has("تغيّر هذا الدرس من مكان آخر", 8000)) && (await js("document.querySelector('input[name=title]').value === 'عنواني الجديد من هذه النافذة'")));
  await clickText("button", "حفظ تعديلاتي على أحدث نسخة");
  check("«حفظ تعديلاتي على أحدث نسخة» saves the teacher's text explicitly", (await has("تم حفظ التعديلات.")) && (await apiCall(taCookie, "GET", `/teacher/lessons/${lessonId}`)).body.data.lesson.title === "عنواني الجديد من هذه النافذة");

  // ============ list: order, actions
  const second = (await apiCall(taCookie, "POST", `/teacher/groups/${group.id}/lessons`, { title: "الدرس الثاني: التمارين" })).body.data.lesson;
  await go(`/teacher/groups/lessons?id=${group.id}`);
  await has("الدرس الثاني: التمارين");
  const order = () => js(`[...document.querySelectorAll('ol[aria-label="قائمة الدروس"] > li h2')].map((h) => h.textContent)`);
  check("the list shows order numbers, status, attachment summary and the quota", JSON.stringify(await order()) === JSON.stringify(["عنواني الجديد من هذه النافذة", "الدرس الثاني: التمارين"]) && (await text()).includes("2 من 300 درسًا") && (await text()).includes("1 PDF · 1 فيديو"));
  await js(`document.querySelector('button[aria-label="تحريك للأعلى: الدرس الثاني: التمارين"]').click(), true`);
  check("«تحريك للأعلى» reorders (one request) and the list refreshes", (await waitFor(`JSON.stringify([...document.querySelectorAll('ol[aria-label="قائمة الدروس"] > li h2')].map((h) => h.textContent)) === ${JSON.stringify(JSON.stringify(["الدرس الثاني: التمارين", "عنواني الجديد من هذه النافذة"]))}`)) && postsTo("/move") === 1);
  check("the first lesson's «تحريك للأعلى» is disabled", await js(`document.querySelector('button[aria-label="تحريك للأعلى: الدرس الثاني: التمارين"]').disabled`));

  // ============ student
  await login("s1@example.com");
  check("the student dashboard offers «محتوى المجموعة» for the approved group", await waitFor(`[...document.querySelectorAll('a')].some((a) => a.textContent.includes('محتوى المجموعة') && a.getAttribute('href') === '/student/groups/content?id=${group.id}')`));
  await clickText("a", "محتوى المجموعة");
  check("the group content lists only the published lesson (the draft is hidden)", (await waitFor("location.pathname === '/student/groups/content'")) && (await has("عنواني الجديد من هذه النافذة")) && !(await text()).includes("الدرس الثاني: التمارين"));
  await clickText("a", "عنواني الجديد من هذه النافذة");
  check("the lesson page: title, description and a sandboxed nocookie video", (await waitFor("location.pathname === '/student/lessons/view'")) && (await has("نتعرّف في هذا الدرس")) && (await waitFor(`!!document.querySelector('iframe[src^="https://www.youtube-nocookie.com/embed/"][sandbox]')`)));
  const links = await js(`[...document.querySelectorAll('a')].filter((a) => a.href.includes('/api/v1/student/attachments/')).map((a) => a.href)`);
  check("«عرض» and «تنزيل» point to the authorised student endpoint only", links?.length === 2 && links.every((h) => h.startsWith(`${API}/student/attachments/`)));
  const viewStatus = await js(`fetch(${JSON.stringify(links?.[0] ?? "")}, { credentials: 'include' }).then(async (r) => ({ status: r.status, type: r.headers.get('content-type'), size: (await r.arrayBuffer()).byteLength }))`);
  check("the student's browser session opens the PDF (200, application/pdf, the file's bytes)", viewStatus?.status === 200 && viewStatus.type === "application/pdf" && viewStatus.size === samplePdf("browser").length, viewStatus);
  const dlStatus = await js(`fetch(${JSON.stringify(links?.[1] ?? "")}, { credentials: 'include' }).then((r) => r.status)`);
  check("the download link works for the student", dlStatus === 200);
  await go(links[0]);
  check("opening the PDF as a page loads it as application/pdf (top-level, inline)", (await js("document.contentType")) === "application/pdf");
  await go(`/student/lessons/view?id=${lessonId}`);
  await has("نتعرّف في هذا الدرس");

  // pending / other routes
  await login("s2@example.com");
  await go(`/student/groups/content?id=${group.id}`);
  check("a pending student: «المحتوى غير متاح» (no content, no lesson list)", (await has("المحتوى غير متاح")) && !(await text()).includes("عنواني الجديد"));
  await go(`/student/lessons/view?id=${lessonId}`);
  check("a pending student opening a lesson URL directly: «الدرس غير متاح»", await has("الدرس غير متاح"));
  const s2Cookie = await apiLogin("s2@example.com");
  check("a pending student gets 404 for the file", (await fetch(links[0], { headers: { Cookie: s2Cookie } })).status === 404);

  // unpublish → immediate loss (student browser)
  await login("s1@example.com");
  const rev = (await apiCall(taCookie, "GET", `/teacher/lessons/${lessonId}`)).body.data.lesson.revision;
  await apiCall(taCookie, "POST", `/teacher/lessons/${lessonId}/unpublish`, { revision: rev });
  await go(`/student/lessons/view?id=${lessonId}`);
  check("after unpublishing, the student's lesson page says «الدرس غير متاح» and the file is 404", (await has("الدرس غير متاح")) && (await js(`fetch(${JSON.stringify(links[0])}, { credentials: 'include' }).then((r) => r.status)`)) === 404);
  await apiCall(taCookie, "POST", `/teacher/lessons/${lessonId}/publish`, { revision: rev + 1 });

  // role guards
  await go(`/teacher/groups/lessons?id=${group.id}`);
  check("role guard: a student on a teacher content page is sent to /student", await waitFor("location.pathname === '/student'"));
  await login("adm@example.com");
  await go(`/student/groups/content?id=${group.id}`);
  check("role guard: an admin on student content is sent to /admin", await waitFor("location.pathname === '/admin'"));
  await login("tb@example.com");
  await go(`/teacher/groups/lessons?id=${group.id}`);
  check("another teacher: «لم يتم العثور على هذه المجموعة»", await has("لم يتم العثور على هذه المجموعة"));

  // ============ responsive, RTL, Arabic
  const widths = [320, 375, 390, 768, 1024, 1280, 1440];
  await login("ta@example.com");
  const results = {};
  for (const w of widths) {
    await viewport(w);
    await go(`/teacher/groups/lessons?id=${group.id}`); await has("عنواني الجديد");
    const list = !(await overflow()); await shot(`teacher-lessons-${w}`);
    await go(`/teacher/groups/lessons/edit?id=${lessonId}`); await has("المرفقات");
    const editor = !(await overflow()); await shot(`teacher-editor-${w}`);
    results[w] = { list, editor };
  }
  await login("s1@example.com");
  for (const w of widths) {
    await viewport(w);
    await go(`/student/groups/content?id=${group.id}`); await has("عنواني الجديد");
    const content = !(await overflow()); await shot(`student-content-${w}`);
    await go(`/student/lessons/view?id=${lessonId}`); await has("نتعرّف في هذا الدرس");
    const lesson = !(await overflow());
    const video = await js(`(() => { const f = document.querySelector('iframe'); const r = f?.getBoundingClientRect(); return !!r && r.width <= document.documentElement.clientWidth && Math.abs(r.width / r.height - 16 / 9) < 0.05; })()`);
    await shot(`student-lesson-${w}`);
    results[w] = { ...results[w], content, lesson, video };
  }
  for (const w of widths) check(`${w}px: teacher list + editor, student content + lesson without horizontal overflow; 16:9 video within the viewport`, Object.values(results[w]).every(Boolean), results[w]);
  await viewport(1440);
  const pages = [`/student/groups/content?id=${group.id}`, `/student/lessons/view?id=${lessonId}`];
  for (const p of pages) {
    await go(p); await sleep(900);
    const lang = await js(`(() => { const c = document.body.cloneNode(true); c.querySelectorAll('[dir=ltr], script, style, bdi, iframe').forEach((e) => e.remove()); return { latin: (c.innerText.replace(/PDF/g, '').match(/[A-Za-z]{2,}/g) || []), dir: document.documentElement.dir, lang: document.documentElement.lang, font: getComputedStyle(document.body).fontFamily }; })()`);
    check(`${p.split("?")[0]}: lang ar, dir rtl, Cairo, no Latin word outside LTR islands`, lang.dir === "rtl" && lang.lang === "ar" && /Cairo/.test(lang.font) && lang.latin.length === 0, lang);
  }
  await login("ta@example.com");
  for (const p of [`/teacher/groups/lessons?id=${group.id}`, `/teacher/groups/lessons/edit?id=${lessonId}`]) {
    await go(p); await sleep(900);
    const lang = await js(`(() => { const c = document.body.cloneNode(true); c.querySelectorAll('[dir=ltr], script, style, bdi, iframe, input').forEach((e) => e.remove()); return { latin: (c.innerText.replace(/PDF/g, '').match(/[A-Za-z]{2,}/g) || []), dir: document.documentElement.dir }; })()`);
    check(`${p.split("?")[0]}: RTL and no Latin word outside LTR islands`, lang.dir === "rtl" && lang.latin.length === 0, lang);
    const h1 = await js("document.querySelectorAll('main h1').length");
    check(`${p.split("?")[0]}: exactly one h1 inside main`, h1 === 1, h1);
  }
  await js("document.body.focus(), true");
  let ring = null;
  for (let i = 0; i < 40 && !ring?.onTitle; i++) {
    await key("Tab", "Tab", 9);
    ring = await js("(() => { const a = document.activeElement; const cs = a ? getComputedStyle(a) : null; return { onTitle: a?.name === 'title', visible: !!a && a.matches(':focus-visible') && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1 }; })()");
  }
  check("keyboard: Tab reaches the lesson title field with a visible focus ring", ring?.onTitle && ring?.visible, ring);
  check("no uncaught page exception", exceptions.length === 0, exceptions);
  check("isolation: zero requests reached the developer's :3000 / :4000", blocked.length === 0, blocked);
} finally {
  console.log(`\n${checks.filter(Boolean).length}/${checks.length} passed`);
  chrome.kill(); api.kill(); web.kill();
  await sleep(500);
  await wipe(); await mongoose.disconnect();
  copy.cleanup();
  for (const d of [profileDir, filesDir, storageDir]) rmSync(d, { recursive: true, force: true });
  process.exit(checks.every(Boolean) ? 0 : 1);
}

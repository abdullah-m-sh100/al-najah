// UI-REDESIGN-01 — the public landing page in a real Chrome against the production Next.js build (:3100).
// No API process and NO database: `/auth/me` simply fails (visitor), or is answered by an in-browser mock for the
// signed-in check. Requests to the developer's :3000 / :4000 are blocked and counted. Usage (repository root):
//   (front) NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build
//   node e2e/landing.browser.mjs [screenshots-dir]
// Afterwards rebuild front/ normally (`npm run build`) if you use `next start` locally.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { APP, assertPortsFree, chromePath, sleep, startWeb } from "./lib/harness.mjs";

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), "alnajah-landing-shots-"));
mkdirSync(OUT, { recursive: true });
const CDP_PORT = Number(process.env.E2E_CDP_PORT ?? 9384);
const VIEWPORTS = [320, 375, 390, 768, 1024, 1280, 1440];
const PUBLIC_PATHS = new Set(["/", "/login", "/register/teacher", "/register/student"]);
const SECTION_IDS = ["top", "features", "how-it-works", "audiences", "trust", "roadmap", "faq"];

await assertPortsFree();
const profileDir = mkdtempSync(join(tmpdir(), "alnajah-landing-chrome-"));
const web = startWeb();
const chrome = spawn(chromePath(), ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profileDir}`, "--no-first-run", "about:blank"], { stdio: "ignore" });

const checks = [];
const check = (name, pass, detail) => { checks.push(Boolean(pass)); console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? "" : "  -> " + JSON.stringify(detail)?.slice(0, 400)}`); };
const blockedDev = [];
const exceptions = [];
const consoleErrors = [];
let signedInMock = null;

try {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${APP}/`)).ok) break; } catch {} await sleep(500); }

  let ws;
  for (let i = 0; i < 40 && !ws; i++) { try { const l = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json(); const u = l.find((t) => t.type === "page")?.webSocketDebuggerUrl; if (u) { const s = new WebSocket(u); await new Promise((r, j) => { s.onopen = r; s.onerror = j; }); ws = s; } } catch {} await sleep(250); }
  let id = 0; const pend = new Map();
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  ws.onmessage = async (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg.result ?? msg.error); pend.delete(msg.id); return; }
    if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
    if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    if (msg.method === "Fetch.requestPaused") {
      const { requestId, request } = msg.params;
      if (request.url.includes("localhost:4000") || request.url.includes("localhost:3000")) { blockedDev.push(request.url); return send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }); }
      const cors = [{ name: "Content-Type", value: "application/json" }, { name: "Access-Control-Allow-Origin", value: APP }, { name: "Access-Control-Allow-Credentials", value: "true" }];
      if (request.method === "OPTIONS") return send("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders: [...cors, { name: "Access-Control-Allow-Headers", value: "Content-Type" }] });
      if (request.url.endsWith("/auth/me") && signedInMock) {
        const body = Buffer.from(JSON.stringify({ success: true, data: { user: signedInMock } })).toString("base64");
        return send("Fetch.fulfillRequest", { requestId, responseCode: 200, body, responseHeaders: cors });
      }
      // No API is running: every other API call fails like a closed port (the page then treats the visitor as signed out).
      return send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
    }
  };
  for (const d of ["Page", "Runtime", "Network"]) await send(`${d}.enable`);
  await send("Fetch.enable", { patterns: [{ urlPattern: "*localhost:4000*" }, { urlPattern: "*localhost:3000*" }, { urlPattern: "*localhost:4100*" }] });

  const js = async (e) => (await send("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true, userGesture: true })).result?.value;
  const go = async (url) => { await send("Page.navigate", { url: APP + url }); await sleep(1100); };
  const waitFor = async (expr, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(expr)) return true; await sleep(100); } return false; };
  const viewport = (w, h = 900) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 768 });
  const overflow = () => js("document.documentElement.scrollWidth > document.documentElement.clientWidth");
  const key = async (k, code, vk, modifiers = 0) => { await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers }); };
  const shotFull = async (name) => {
    const { cssContentSize } = await send("Page.getLayoutMetrics");
    const s = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } });
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64"));
  };
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, "base64")); };
  const visible = (sel) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const r = el.getBoundingClientRect(); return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0; })()`);

  // ---------------------------------------------------------------- document & metadata
  await viewport(1280);
  await go("/");
  const doc = await js(`({
    lang: document.documentElement.lang, dir: document.documentElement.dir, title: document.title,
    desc: document.querySelector('meta[name=description]')?.content, ogTitle: document.querySelector('meta[property="og:title"]')?.content,
    ogLocale: document.querySelector('meta[property="og:locale"]')?.content, canonical: !!document.querySelector('link[rel=canonical]'),
    font: getComputedStyle(document.body).fontFamily, h1: [...document.querySelectorAll('h1')].map((h) => h.textContent),
  })`);
  check("html lang=ar dir=rtl", doc.lang === "ar" && doc.dir === "rtl", doc);
  check("Arabic page title and description", /^منصة النجاح \| /.test(doc.title) && /رمز انضمام/.test(doc.desc ?? ""), doc);
  check("Open Graph title/locale, no invented canonical", doc.ogTitle === doc.title && doc.ogLocale === "ar" && !doc.canonical, doc);
  check("Cairo font applied", /cairo/i.test(doc.font), doc.font);
  check("exactly one h1, with the highlighted phrase", doc.h1.length === 1 && doc.h1[0].includes("منظّمة في مكان واحد"), doc.h1);

  const outline = await js(`[...document.querySelectorAll('main h1, main h2, main h3')].map((h) => Number(h.tagName[1]))`);
  const skips = outline.filter((lvl, i) => i > 0 && lvl > outline[i - 1] + 1);
  check("heading levels never skip (h1 → h2 → h3)", outline[0] === 1 && skips.length === 0, outline);

  const landmarks = await js(`({ header: document.querySelectorAll('body > header, header.site-header').length, main: document.querySelectorAll('main').length, footer: document.querySelectorAll('footer').length, navs: [...document.querySelectorAll('nav')].map((n) => n.getAttribute('aria-label')) })`);
  check("landmarks: one header, main, footer; every nav labelled", landmarks.header === 1 && landmarks.main === 1 && landmarks.footer === 1 && landmarks.navs.every(Boolean), landmarks);

  const sections = await js(`${JSON.stringify(SECTION_IDS)}.map((id) => { const s = document.getElementById(id); const l = s?.getAttribute('aria-labelledby'); return { id, ok: !!s && !!l && !!document.getElementById(l)?.textContent.trim() }; })`);
  check("every section exists and is labelled by its heading", sections.every((s) => s.ok), sections);

  // ---------------------------------------------------------------- feature accuracy in the rendered page
  const body = await js("document.body.innerText");
  const roadmapText = await js("document.getElementById('roadmap').innerText");
  const outsideRoadmap = body.replace(roadmapText, "");
  check("planned modules appear only inside «قريبًا في منصة النجاح»", roadmapText.includes("قريبًا في منصة النجاح") && !/دروس الفيديو|ملفات PDF|الاختبارات|الواجبات|النقاشات|الإعلانات/.test(outsideRoadmap), outsideRoadmap.match(/دروس الفيديو|ملفات PDF|الاختبارات|الواجبات|النقاشات|الإعلانات/g));
  check("roadmap has no links or controls", (await js("document.querySelectorAll('#roadmap a, #roadmap button, #roadmap input').length")) === 0);
  const fullText = await js("document.body.textContent");
  check("code ≠ access: the page says so (FAQ answers are in closed <details>, so textContent)", fullText.includes("الرمز وحده لا يمنحك الوصول إلى المجموعة") && fullText.includes("لا. الرمز يرسل طلب انضمام فقط"));
  check("student registration framed as adults-only and gated; minors not offered", body.includes("18 عامًا فأكثر") && body.includes("تسجيل الطلاب دون 18 عامًا غير متاح حاليًا") && !/دون 18 عامًا.{0,20}(سجّل|أنشئ)/.test(body));
  check("hero illustration is one labelled image marked illustrative", await js(`(() => { const i = document.querySelector('#top [role=img]'); return !!i && i.getAttribute('aria-label').startsWith('مثال توضيحي') && i.querySelectorAll('a,button,input').length === 0; })()`));

  // ---------------------------------------------------------------- links & CTA destinations
  const links = await js(`[...document.querySelectorAll('a[href]')].map((a) => ({ href: a.getAttribute('href'), text: a.textContent.trim(), name: (a.getAttribute('aria-label') || a.textContent).trim() }))`);
  const internal = links.filter((l) => l.href.startsWith("/") || l.href.startsWith("#"));
  const external = links.filter((l) => !(l.href.startsWith("/") || l.href.startsWith("#")));
  check("no external links (no invented social/contact accounts)", external.length === 0, external);
  check("every link has a name", links.every((l) => l.name.length > 0), links.filter((l) => !l.name));
  const badAnchors = internal.filter((l) => { const [p, h] = l.href.split("#"); return (h !== undefined && !SECTION_IDS.includes(h)) || (p !== "" && !PUBLIC_PATHS.has(p)); });
  check("every link targets a real public route or an existing section", badAnchors.length === 0, badAnchors);
  const statuses = await Promise.all([...PUBLIC_PATHS].map(async (p) => [p, (await fetch(APP + p)).status]));
  check("every linked route answers 200", statuses.every(([, s]) => s === 200), statuses);
  const ctas = await js(`(() => { const hero = document.getElementById('top'); const a = [...hero.querySelectorAll('a')]; return { primary: a.find((x) => x.textContent.includes('ابدأ كمعلم'))?.getAttribute('href'), secondary: a.find((x) => x.textContent.includes('اكتشف كيف تعمل'))?.getAttribute('href'), student: a.find((x) => x.textContent.includes('تحقّق من إتاحة'))?.getAttribute('href') }; })()`);
  check("hero CTAs: teacher → /register/teacher, secondary → #how-it-works, student → gated /register/student", ctas.primary === "/register/teacher" && ctas.secondary === "#how-it-works" && ctas.student === "/register/student", ctas);
  const finalCta = await js(`(() => { const s = document.querySelector('[aria-labelledby=final-cta-title]'); return [...s.querySelectorAll('a')].map((a) => a.getAttribute('href')); })()`);
  check("final CTA → /register/teacher and /login", JSON.stringify(finalCta) === JSON.stringify(["/register/teacher", "/login"]), finalCta);

  // ---------------------------------------------------------------- desktop navigation & scrollspy
  check("desktop: section nav visible, menu toggle hidden", (await visible("nav.section-nav")) && !(await visible("button[popovertarget=site-menu]")));
  await js("document.getElementById('faq').scrollIntoView({ behavior: 'instant' })");
  const spy = await waitFor(`document.querySelector('nav.section-nav a[href="#faq"]')?.getAttribute('aria-current') === 'true'`);
  check("scrollspy marks the visible section with aria-current", spy);
  await waitFor(`getComputedStyle(document.querySelector('nav.section-nav a[href="#faq"]'), '::after').opacity === '1'`, 2000);
  const spyStyle = await js(`(() => { const a = document.querySelector('nav.section-nav a[href="#faq"]'); return { weight: getComputedStyle(a).fontWeight, bar: getComputedStyle(a, '::after').opacity }; })()`);
  check("active link is shown by weight + underline, not color alone", Number(spyStyle.weight) >= 700 && spyStyle.bar === "1", spyStyle);
  const settled = await js("getComputedStyle(document.querySelector('header.site-header')).backgroundColor");
  check("header surface becomes translucent white once scrolled", /rgba\(255, 255, 255, 0\.8/.test(settled), settled);
  await js("window.scrollTo(0, 0)");
  await sleep(200);

  // Anchor jump moves focus to the section (keyboard users continue from there).
  await js(`document.querySelector('#top a[href="#how-it-works"]').click()`);
  await sleep(700);
  const jump = await js("({ hash: location.hash, focus: document.activeElement?.id, top: Math.round(document.getElementById('how-it-works').getBoundingClientRect().top) })");
  check("secondary CTA jumps to the workflow and is not hidden under the sticky header", jump.hash === "#how-it-works" && jump.top >= 60, jump);

  // ---------------------------------------------------------------- focus ring
  await go("/");
  await key("Tab", "Tab", 9);
  const ring = await js("(() => { const el = document.activeElement; const cs = getComputedStyle(el); return { tag: el.tagName, text: el.textContent.trim().slice(0, 20), outline: cs.outlineStyle, width: cs.outlineWidth }; })()");
  check("keyboard focus shows a visible ring (first stop: brand link)", ring.outline !== "none" && parseFloat(ring.width) >= 2 && ring.text.includes("منصة النجاح"), ring);

  // ---------------------------------------------------------------- FAQ disclosures
  const faq = await js(`(() => { const d = document.querySelector('#faq details'); const s = d.querySelector('summary'); const before = d.open; s.click(); const after = d.open; s.click(); return { count: document.querySelectorAll('#faq details').length, before, after, closed: !d.open }; })()`);
  check("FAQ: 8 native disclosures that open and close", faq.count === 8 && !faq.before && faq.after && faq.closed, faq);

  // ---------------------------------------------------------------- mobile menu
  await viewport(375, 812);
  await go("/");
  check("mobile: toggle visible, inline section nav and account bar hidden", (await visible("button[popovertarget=site-menu]")) && !(await visible("nav.section-nav")) && !(await js("[...document.querySelectorAll('header .sm\\\\:block')].some((e) => getComputedStyle(e).display !== 'none')")));
  const toggleName = await js("document.querySelector('button[popovertarget=site-menu]').textContent.trim()");
  check("toggle has a visible text name", toggleName === "القائمة", toggleName);
  await js("document.querySelector('button[popovertarget=site-menu]').focus(); document.querySelector('button[popovertarget=site-menu]').click()");
  const opened = await waitFor("document.getElementById('site-menu').matches(':popover-open')");
  await sleep(250);
  const menu = await js(`(() => { const m = document.getElementById('site-menu'); const r = m.getBoundingClientRect(); return { links: [...m.querySelectorAll('a')].map((a) => a.getAttribute('href')), toggle: document.querySelector('button[popovertarget=site-menu]').textContent.trim(), inView: r.left >= 0 && r.right <= innerWidth, minTarget: Math.min(...[...m.querySelectorAll('a,button')].map((x) => x.getBoundingClientRect().height)) }; })()`);
  check("menu opens with sections + account links, inside the viewport", opened && menu.links.includes("#features") && menu.links.includes("#faq") && menu.links.includes("/register/teacher") && menu.links.includes("/login") && menu.inView, menu);
  check("menu tap targets ≥ 44 px and toggle label switches", menu.minTarget >= 44 && menu.toggle === "إغلاق القائمة", menu);
  await shot("menu-open-375");
  await key("Escape", "Escape", 27);
  await sleep(250);
  const esc = await js("({ open: document.getElementById('site-menu').matches(':popover-open'), focus: document.activeElement?.getAttribute('popovertarget') })");
  check("Escape closes the menu and returns focus to the toggle", !esc.open && esc.focus === "site-menu", esc);
  await js("document.querySelector('button[popovertarget=site-menu]').click()");
  await waitFor("document.getElementById('site-menu').matches(':popover-open')");
  await js(`document.querySelector('#site-menu a[href="#features"]').click()`);
  await sleep(700);
  const linkClose = await js("({ open: document.getElementById('site-menu').matches(':popover-open'), hash: location.hash })");
  check("following a menu link closes the menu and navigates", !linkClose.open && linkClose.hash === "#features", linkClose);
  await js("document.querySelector('button[popovertarget=site-menu]').click()");
  await waitFor("document.getElementById('site-menu').matches(':popover-open')");
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 20, y: 800, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 20, y: 800, button: "left", clickCount: 1 });
  await sleep(250);
  check("outside click dismisses the menu", !(await js("document.getElementById('site-menu').matches(':popover-open')")));
  await js("document.querySelector('button[popovertarget=site-menu]').click()");
  await waitFor("document.getElementById('site-menu').matches(':popover-open')");
  await viewport(1280);
  await sleep(400);
  check("growing to desktop closes an open menu", !(await js("document.getElementById('site-menu').matches(':popover-open')")));

  // ---------------------------------------------------------------- responsive sweep + screenshots
  // Full-page captures render content beyond the viewport, where scroll reveals have not run yet: shoot the static
  // (reduced-motion) state so every section is visible. Motion is checked separately below.
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const w of VIEWPORTS) {
    await viewport(w);
    await go("/");
    await js("window.scrollTo(0, document.body.scrollHeight)");
    await sleep(500);
    await js("window.scrollTo(0, 0)");
    await sleep(300);
    const o = await overflow();
    const clipped = await js(`[...document.querySelectorAll('main h1, main h2, main h3, main p, main a, main li')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1) && !el.closest('[aria-hidden=true]'); }).map((el) => el.textContent.trim().slice(0, 30)).slice(0, 5)`);
    const heroCta = await js(`(() => { const a = [...document.querySelectorAll('#top a')].find((x) => x.textContent.includes('ابدأ كمعلم')); const r = a.getBoundingClientRect(); return { h: Math.round(r.height), inView: r.bottom <= innerHeight + 400 }; })()`);
    const smallText = await js(`[...document.querySelectorAll('main p, main li, main a, main summary')].filter((el) => el.offsetParent && !el.closest('[role=img]') && parseFloat(getComputedStyle(el).fontSize) < 14).length`);
    check(`${w}px: no horizontal overflow, no clipped text, CTA ≥ 44 px, no text under 14 px`, !o && clipped.length === 0 && heroCta.h >= 44 && smallText === 0, { o, clipped, heroCta, smallText });
    await shotFull(`home-${w}`);
  }
  await viewport(1440);
  await go("/");
  await shot("hero-1440");
  await viewport(390, 844);
  await go("/");
  await shot("hero-390");
  await viewport(320, 700);
  await go("/");
  await shot("hero-320");

  await send("Emulation.setEmulatedMedia", { features: [] });

  // ---------------------------------------------------------------- motion
  await viewport(1280);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await go("/");
  const reduced = await js(`(() => { const els = [...document.querySelectorAll('.reveal, .animate-rise-in, .animate-float-soft')]; return { count: els.length, hidden: els.filter((e) => getComputedStyle(e).opacity !== '1').length, named: els.filter((e) => getComputedStyle(e).animationName !== 'none').length }; })()`);
  check("reduced motion: no landing animation runs and everything is fully visible", reduced.count > 10 && reduced.hidden === 0 && reduced.named === 0, reduced);
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await go("/");
  await js("document.querySelector('[aria-labelledby=final-cta-title]').scrollIntoView({ block: 'center', behavior: 'instant' })");
  await sleep(500);
  const revealed = await js("getComputedStyle(document.querySelector('[aria-labelledby=final-cta-title] .reveal')).opacity");
  check("scroll reveal ends fully opaque once in view", Number(revealed) === 1, revealed);

  // ---------------------------------------------------------------- other pages keep working with the new header/footer
  for (const p of ["/login", "/register/teacher", "/register/student"]) {
    await viewport(320);
    await go(p);
    const info = await js("({ h1: document.querySelectorAll('h1').length, sectionNav: !!document.querySelector('nav.section-nav'), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, footer: !!document.querySelector('footer nav') })");
    check(`${p} @320: renders its form page, no section links, no overflow, footer present`, info.h1 === 1 && !info.sectionNav && !info.overflow && info.footer, info);
    await viewport(768);
    await sleep(200);
    check(`${p} @768: menu toggle hidden (account actions inline)`, !(await visible("button[popovertarget=site-menu]")) && (await js("[...document.querySelectorAll('header a')].some((a) => a.getAttribute('href') === '/login')")));
  }

  // ---------------------------------------------------------------- signed-in visitor (mocked /auth/me, no API)
  signedInMock = { id: "000000000000000000000001", fullName: "معلم تجريبي", email: "t@example.com", phone: null, role: "teacher", status: "approved", emailVerified: true, createdAt: new Date().toISOString(), lastLoginAt: null };
  await viewport(1280);
  await go("/");
  await waitFor("document.body.innerText.includes('الانتقال إلى لوحتك')");
  const signed = await js(`({ cta: [...document.querySelectorAll('#top a')].find((a) => a.textContent.includes('الانتقال إلى لوحتك'))?.getAttribute('href'), footerAccount: [...document.querySelectorAll('footer a')].some((a) => a.getAttribute('href') === '/login'), name: document.querySelector('header').innerText.includes('معلم تجريبي') })`);
  check("signed-in teacher: hero CTA → /teacher, header shows the name, footer hides login/register", signed.cta === "/teacher" && signed.name && !signed.footerAccount, signed);
  await viewport(375, 812);
  await sleep(300);
  await js("document.querySelector('button[popovertarget=site-menu]').click()");
  await waitFor("document.getElementById('site-menu').matches(':popover-open')");
  const signedMenu = await js("document.getElementById('site-menu').innerText");
  check("signed-in mobile menu shows the account and logout, no registration links", signedMenu.includes("معلم تجريبي") && signedMenu.includes("تسجيل الخروج") && !signedMenu.includes("إنشاء حساب"), signedMenu);
  signedInMock = null;

  // ---------------------------------------------------------------- hygiene
  check("no uncaught page exception", exceptions.length === 0, exceptions);
  check("no console.error from the app", consoleErrors.length === 0, consoleErrors);
  check("no request reached the developer's :3000 / :4000", blockedDev.length === 0, blockedDev);
  console.log(`\nscreenshots: ${OUT}`);
} catch (error) {
  check("suite ran to completion", false, String(error?.stack ?? error));
} finally {
  chrome.kill();
  web.kill();
  await sleep(500);
  try { rmSync(profileDir, { recursive: true, force: true }); } catch {}
  const failed = checks.filter((c) => !c).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { ROUTES, requirementFor } from "../src/features/auth/navigation.ts";
import { LANDING_COPY, LANDING_ROUTES, NAV_SECTIONS, SECTIONS } from "../src/features/landing/content.ts";
import { GROUP_MAX_APPROVED } from "../src/features/memberships/memberships.ts";
import { SITE } from "../src/lib/constants.ts";

/** Every user-visible string of the landing page, with its path. */
function strings(value: unknown, path = "LANDING_COPY"): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "object" && value !== null) {
    // `icon` is a key into the icon map, never shown as text.
    return Object.entries(value)
      .filter(([key]) => key !== "icon")
      .flatMap(([key, inner]) => strings(inner, `${path}.${key}`));
  }
  return [];
}

const all = strings(LANDING_COPY);
const text = (value: unknown) => strings(value).map(([, s]) => s).join("\n");

const COMPONENTS_DIR = join(import.meta.dirname, "..", "src", "features", "landing", "components");
const LAYOUT_DIR = join(import.meta.dirname, "..", "src", "components", "layout");
const source = (dir: string) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => [f, readFileSync(join(dir, f), "utf8")] as const);
const landingSources = source(COMPONENTS_DIR);
const layoutSources = source(LAYOUT_DIR);

describe("landing copy: Arabic, RTL-friendly", () => {
  it("covers the whole page", () => {
    assert.ok(all.length > 120, `only ${all.length} strings`);
  });

  it("every string with letters contains Arabic", () => {
    // The illustrative join code and masked e-mails are Latin by nature (codes are typed as shown, e-mails are LTR).
    const latinByNature = new Set(["LANDING_COPY.heroVisual.code"]);
    const offenders = all
      .filter(([path, s]) => /\p{L}/u.test(s) && !/[؀-ۿ]/.test(s) && !latinByNature.has(path) && !path.endsWith(".email"))
      .map(([path]) => path);
    assert.deepEqual(offenders, []);
  });

  it("no English words except the file format name «PDF»", () => {
    const offenders = all
      .filter(([path]) => path !== "LANDING_COPY.heroVisual.code" && !path.endsWith(".email"))
      .filter(([, s]) => /[A-Za-z]{2,}/.test(s.replaceAll("PDF", "")))
      .map(([path, s]) => `${path}: ${s}`);
    assert.deepEqual(offenders, []);
  });

  it("uses Western digits only", () => {
    assert.deepEqual(all.filter(([, s]) => /[٠-٩۰-۹]/.test(s)).map(([p]) => p), []);
  });
});

describe("landing routes and anchors", () => {
  it("every route the page links to is a real public or guest route", () => {
    const known = new Set<string>(Object.values(ROUTES));
    for (const [name, href] of Object.entries(LANDING_ROUTES)) {
      assert.ok(known.has(href), `${name} → ${href} is not in ROUTES`);
      const kind = requirementFor(href)?.kind;
      assert.ok(kind === "public" || kind === "guest", `${href} must not be a protected route (got ${kind})`);
    }
  });

  it("the primary teacher action goes to teacher registration, the secondary to the workflow section", () => {
    assert.equal(LANDING_ROUTES.registerTeacher, ROUTES.registerTeacher);
    const hero = readFileSync(join(COMPONENTS_DIR, "hero.tsx"), "utf8");
    assert.match(hero, /href=\{`#\$\{SECTIONS\.howItWorks\.id\}`\}/);
    const cta = readFileSync(join(COMPONENTS_DIR, "start-cta.tsx"), "utf8");
    assert.match(cta, /LANDING_ROUTES\.registerTeacher/);
  });

  it("section ids are unique and the header links follow page order", () => {
    const ids = Object.values(SECTIONS).map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(
      NAV_SECTIONS.map((s) => s.id),
      ["features", "how-it-works", "audiences", "faq"],
    );
  });

  it("every in-page link in the landing and layout components targets an existing anchor; no dead `#` links", () => {
    const anchors = new Set(["top", ...Object.values(SECTIONS).map((s) => s.id)]);
    for (const [file, src] of [...landingSources, ...layoutSources]) {
      assert.doesNotMatch(src, /href="#"/, `${file} has an empty # link`);
      for (const [, id] of src.matchAll(/href="#([\w-]+)"/g)) assert.ok(anchors.has(id!), `${file}: #${id} does not exist`);
    }
    // Literal ids rendered by the page.
    const hero = readFileSync(join(COMPONENTS_DIR, "hero.tsx"), "utf8");
    assert.match(hero, /id="top"/);
  });

  it("planned modules have no link and no control", () => {
    const roadmap = readFileSync(join(COMPONENTS_DIR, "roadmap.tsx"), "utf8");
    assert.doesNotMatch(roadmap, /<a\s|<Link|<button|href=/);
  });
});

describe("feature accuracy (no planned module presented as available)", () => {
  const planned = /فيديو|PDF|اختبار|واجب|نقاش|إعلان/;
  const current = [
    ["meta", LANDING_COPY.meta],
    ["hero", LANDING_COPY.hero],
    ["heroVisual", LANDING_COPY.heroVisual],
    ["benefits", LANDING_COPY.benefits],
    ["howItWorks", LANDING_COPY.howItWorks],
    ["audiences", LANDING_COPY.audiences],
    ["trust", LANDING_COPY.trust],
    ["faq", LANDING_COPY.faq],
    ["cta", LANDING_COPY.cta],
    ["footer", LANDING_COPY.footer],
  ] as const;

  it("current-feature sections never mention a planned module", () => {
    for (const [name, value] of current) assert.doesNotMatch(text(value), planned, name);
  });

  it("the site description (all pages' metadata) no longer advertises planned modules", () => {
    assert.doesNotMatch(SITE.description, planned);
    assert.doesNotMatch(SITE.tagline, planned);
  });

  it("the roadmap is labelled «قريبًا» and says the modules are not available yet", () => {
    assert.equal(LANDING_COPY.roadmap.title, "قريبًا في منصة النجاح");
    assert.equal(LANDING_COPY.roadmap.badge, "قريبًا");
    assert.match(LANDING_COPY.roadmap.lead, /غير متاحة بعد/);
    assert.equal(LANDING_COPY.roadmap.items.length, 6);
  });

  it("the Group code is never described as granting access by itself", () => {
    const faq = LANDING_COPY.faq.items.find((item) => item.q.includes("وصولًا فوريًا"));
    assert.ok(faq);
    assert.match(faq.a, /^لا\./);
    assert.match(LANDING_COPY.benefits.items[2]!.body, /إلا بعد موافقتك/);
    const step = LANDING_COPY.howItWorks.student.steps.find((s) => s.title === "انتظر موافقة المعلم");
    assert.equal(step?.approval, true);
    assert.doesNotMatch(text(LANDING_COPY), /يمنحك الوصول فور|وصول فوري(?!ًا؟)/);
  });

  it("both approval gates are shown in the workflow", () => {
    const teacherApprovals = LANDING_COPY.howItWorks.teacher.steps.filter((s) => s.approval).map((s) => s.title);
    assert.deepEqual(teacherApprovals, ["انتظر موافقة الإدارة", "راجع طلبات الطلاب"]);
    assert.equal(LANDING_COPY.howItWorks.teacher.steps.length, 6);
    assert.equal(LANDING_COPY.howItWorks.student.steps.length, 6);
  });

  it("the group limit quoted on the page is the real one", () => {
    const quoted = [...text(LANDING_COPY).matchAll(/(\d+) طالب/g)].map((m) => Number(m[1]));
    assert.ok(quoted.length >= 3);
    for (const n of quoted) assert.equal(n, GROUP_MAX_APPROVED);
  });

  it("makes no unsupported claim: no superlatives, statistics, certifications, partners or encryption", () => {
    assert.doesNotMatch(text(LANDING_COPY), /أفضل|الأول في|آلاف|مليون|%|معتمد|شهادة|ترخيص|شركاؤنا|شركاء|تشفير|مشفّر|مضمون|نضمن|حكومي|متوافق مع/);
  });
});

describe("student registration gate", () => {
  it("is offered only for adults and only while registration is open", () => {
    const S = LANDING_COPY;
    for (const s of [S.howItWorks.student.steps[0]!.body, S.audiences.student.ctaNote]) {
      assert.match(s, /18 عامًا فأكثر/);
      assert.match(s, /عندما يكون التسجيل مفتوحًا/);
    }
    assert.match(S.howItWorks.student.note, /دون 18 عامًا غير متاح/);
    const faq = S.faq.items.find((i) => i.q.includes("لجميع الطلاب"));
    assert.match(faq!.a, /لا يتاح حاليًا لمن هم دون ذلك/);
  });

  it("never says registration is open now, and the student link is phrased as a check", () => {
    assert.doesNotMatch(text(LANDING_COPY), /سجّل الآن|التسجيل مفتوح الآن|متاح للجميع/);
    assert.match(LANDING_COPY.hero.studentLink, /^تحقّق/);
    assert.match(LANDING_COPY.audiences.student.cta, /^تحقّق/);
  });

  it("the main calls to action are teacher-only", () => {
    assert.equal(LANDING_COPY.hero.primary, "ابدأ كمعلم");
    assert.equal(LANDING_COPY.cta.primary, "ابدأ كمعلم");
  });
});

describe("landing structure and accessibility semantics (source checks)", () => {
  const joined = landingSources.map(([, src]) => src).join("\n");

  it("exactly one h1, in the hero", () => {
    assert.equal((joined.match(/<h1\b/g) ?? []).length, 1);
    assert.match(readFileSync(join(COMPONENTS_DIR, "hero.tsx"), "utf8"), /<h1 id="hero-title"/);
  });

  it("every landing section is labelled by its heading and can take focus after an anchor jump", () => {
    const section = readFileSync(join(COMPONENTS_DIR, "section.tsx"), "utf8");
    assert.match(section, /tabIndex=\{-1\}/);
    assert.match(section, /aria-labelledby=\{`\$\{id\}-title`\}/);
    assert.match(section, /<h2 id=\{`\$\{id\}-title`\}/);
  });

  it("the hero illustration is a single labelled image and says it is illustrative", () => {
    const visual = readFileSync(join(COMPONENTS_DIR, "hero-visual.tsx"), "utf8");
    assert.match(visual, /role="img" aria-label=\{V\.label\}/);
    assert.match(LANDING_COPY.heroVisual.label, /^مثال توضيحي/);
    assert.doesNotMatch(visual, /<button|<a\s|<Link|<input/);
    // Masked e-mails only, on a reserved domain.
    for (const s of LANDING_COPY.heroVisual.students) assert.match(s.email, /^[a-z]•••@example\.com$/);
  });

  it("decorative layers are hidden from assistive technology", () => {
    for (const [file, src] of landingSources) {
      // A glow or pattern layer without aria-hidden would be exposed as an empty element.
      assert.doesNotMatch(src, /<div className="[^"]*(blur-3xl|bg-dot-grid)/, `${file} has an unhidden decorative layer`);
    }
  });

  it("the mobile menu is a native popover controlled by a real button", () => {
    const nav = readFileSync(join(LAYOUT_DIR, "site-nav.tsx"), "utf8");
    assert.match(nav, /type="button"\s+popoverTarget=\{MENU_ID\}\s+aria-controls=\{MENU_ID\}/);
    assert.match(nav, /popover="auto"/);
    assert.match(nav, /hidePopover\(\)/);
    assert.match(nav, /aria-current=/);
  });

  it("the FAQ uses native disclosures", () => {
    const faq = readFileSync(join(COMPONENTS_DIR, "faq.tsx"), "utf8");
    assert.match(faq, /<details/);
    assert.match(faq, /<summary/);
    assert.equal(LANDING_COPY.faq.items.length, 8);
  });

  it("only the interactive pieces are Client Components", () => {
    const clients = [...landingSources, ...layoutSources].filter(([, src]) => src.startsWith('"use client"')).map(([f]) => f).sort();
    // app-frame only passes the server-rendered header/footer through (it drops them on /admin).
    assert.deepEqual(clients, ["app-frame.tsx", "footer-account-links.tsx", "site-nav.tsx", "start-cta.tsx"]);
  });
});

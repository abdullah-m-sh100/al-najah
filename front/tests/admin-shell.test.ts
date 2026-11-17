import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { ADMIN_COPY } from "../src/features/admin/copy.ts";
import { ADMIN_NAV_ITEMS, ADMIN_SHELL_COPY, SEARCH_DESTINATIONS, SIDEBAR_STORAGE_KEY, adminPageTitle, isNavActive } from "../src/features/admin/shell.ts";
import { DASHBOARD_COPY, initialsOf, moveActive, normalizeArabic, parseSidebarMode, searchIn } from "../src/lib/dashboard.ts";
import { PAGE_SIZE, parseListParams, summaryApiPath } from "../src/features/admin/teachers.ts";
import { parseStudentListParams } from "../src/features/admin/students.ts";
import { ROUTES, afterLogin, decideAccess, homeFor, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const shellSrc = (file: string) => read(`components/dashboard/${file}`);
const searchDestinations = (query: string) => searchIn(SEARCH_DESTINATIONS, query);

const authed = (role: "admin" | "teacher" | "student", status: "approved" | "pending_approval"): AccessState => ({
  status: "authenticated",
  user: { role, status },
});

describe("admin navigation: only real routes, correct active item", () => {
  it("lists exactly the existing admin pages (Sprint 4.5 P1 adds the students directory, nothing unbuilt)", () => {
    assert.deepEqual(
      ADMIN_NAV_ITEMS.map((i) => [i.href, i.label]),
      [
        ["/admin", "لوحة التحكم"],
        ["/admin/teachers", "إدارة المعلمين"],
        ["/admin/students", "الطلاب"],
      ],
    );
    for (const item of ADMIN_NAV_ITEMS) assert.deepEqual(requirementFor(item.href), { kind: "role", role: "admin", status: "approved" });
  });

  it("home is active only on /admin; teachers on the list and on the details page", () => {
    const [home, teachers] = ADMIN_NAV_ITEMS as [(typeof ADMIN_NAV_ITEMS)[0], (typeof ADMIN_NAV_ITEMS)[0]];
    assert.equal(isNavActive(home, "/admin"), true);
    assert.equal(isNavActive(home, "/admin/"), true);
    assert.equal(isNavActive(home, "/admin/teachers"), false);
    assert.equal(isNavActive(teachers, "/admin/teachers"), true);
    assert.equal(isNavActive(teachers, "/admin/teachers?status=approved"), true);
    assert.equal(isNavActive(teachers, "/admin/teachers/details"), true);
    assert.equal(isNavActive(teachers, "/admin/teachersX"), false);
    assert.equal(isNavActive(teachers, "/admin"), false);
  });

  it("students are active on the directory and on the details page, and nowhere else", () => {
    const students = ADMIN_NAV_ITEMS.find((i) => i.id === "students")!;
    for (const path of ["/admin/students", "/admin/students/", "/admin/students?status=suspended&q=%D8%B3", "/admin/students/details", "/admin/students/details?id=abc"]) {
      assert.equal(isNavActive(students, path), true, path);
    }
    for (const path of ["/admin", "/admin/teachers", "/admin/teachers/details", "/admin/studentsX", "/admin/student"]) {
      assert.equal(isNavActive(students, path), false, path);
    }
    for (const item of ADMIN_NAV_ITEMS.filter((i) => i.id !== "students")) assert.equal(isNavActive(item, "/admin/students/details?id=abc"), false, item.id);
  });
});

describe("dynamic page title", () => {
  it("follows the route map, most specific first", () => {
    assert.equal(adminPageTitle("/admin"), "لوحة التحكم");
    assert.equal(adminPageTitle("/admin/teachers"), "إدارة المعلمين");
    assert.equal(adminPageTitle("/admin/teachers?status=rejected&page=2"), "إدارة المعلمين");
    assert.equal(adminPageTitle("/admin/teachers/details"), "تفاصيل المعلم");
    assert.equal(adminPageTitle("/admin/teachers/details?id=abc"), "تفاصيل المعلم");
    assert.equal(adminPageTitle("/admin/students"), "الطلاب");
    assert.equal(adminPageTitle("/admin/students?q=%D8%B3&page=2"), "الطلاب");
    assert.equal(adminPageTitle("/admin/students/details"), "تفاصيل الطالب");
    assert.equal(adminPageTitle("/admin/students/details?id=abc"), "تفاصيل الطالب");
    assert.equal(adminPageTitle("/admin/unknown"), "لوحة الإدارة");
  });
});

describe("navigation search", () => {
  it("indexes only existing admin destinations whose filters the list accepts", () => {
    for (const d of SEARCH_DESTINATIONS) {
      const [path, query = ""] = d.href.split("?");
      assert.deepEqual(requirementFor(path!), { kind: "role", role: "admin", status: "approved" }, d.href);
      const status = new URLSearchParams(query).get("status");
      if (status !== null) {
        // Each destination's filter must be one its own list page accepts (the teacher list and the student list differ).
        const parse = path!.startsWith("/admin/students") ? parseStudentListParams : parseListParams;
        assert.equal(parse(new URLSearchParams(query)).filter, status, d.href);
      }
    }
  });

  it("an empty query lists every destination", () => {
    assert.equal(searchDestinations("").length, SEARCH_DESTINATIONS.length);
    assert.equal(searchDestinations("   ").length, SEARCH_DESTINATIONS.length);
  });

  it("finds pages despite hamza, taa marbuta, the article and harakat", () => {
    assert.equal(searchDestinations("المعتمدون")[0]?.id, "approved");
    assert.equal(searchDestinations("معتمد")[0]?.id, "approved");
    assert.equal(searchDestinations("المرفوضة")[0]?.id, "rejected");
    assert.equal(searchDestinations("مرفوضه")[0]?.id, "rejected");
    assert.equal(searchDestinations("المُراجَعة")[0]?.id, "pending");
    assert.equal(searchDestinations("لوحة التحكم")[0]?.id, "home");
    assert.equal(searchDestinations("الرئيسيه")[0]?.id, "home");
    assert.ok(searchDestinations("المعلمين").length >= 4);
    assert.equal(searchDestinations("الطلاب")[0]?.id, "students");
    assert.equal(searchDestinations("طالب موقوف")[0]?.id, "students-suspended");
    assert.equal(searchDestinations("الطلاب النشطون")[0]?.id, "students-active");
    assert.equal(normalizeArabic("إدارة المعلمين"), "اداره معلمين");
  });

  it("every word must match; nothing matches → empty result (the UI shows an empty state)", () => {
    assert.deepEqual(searchDestinations("مدفوعات"), []);
    assert.deepEqual(searchDestinations("تقارير"), []);
    assert.deepEqual(searchDestinations("معتمد مرفوض"), []);
    assert.ok(ADMIN_SHELL_COPY.search.empty.length > 0);
  });

  it("arrow-key movement wraps and handles an empty list", () => {
    assert.equal(moveActive(-1, 5, 1), 0);
    assert.equal(moveActive(-1, 5, -1), 4);
    assert.equal(moveActive(4, 5, 1), 0);
    assert.equal(moveActive(0, 5, -1), 4);
    assert.equal(moveActive(2, 5, 1), 3);
    assert.equal(moveActive(0, 0, 1), -1);
  });

  it("is scoped honestly: placeholder and note say it searches admin pages, not teachers", () => {
    assert.equal(ADMIN_SHELL_COPY.search.placeholder, "ابحث عن صفحة إدارية...");
    assert.match(ADMIN_SHELL_COPY.search.scopeNote, /صفحات لوحة الإدارة فقط/);
    const search = shellSrc("dashboard-search.tsx");
    assert.doesNotMatch(search, /listTeachers|getTeacher|listGroups|apiRequest|fetch\(/);
    assert.ok(read("features/admin/components/shell/admin-shell.tsx").includes("search: { ...S.search, entries: SEARCH_DESTINATIONS"));
  });
});

describe("account identity and sidebar preference", () => {
  it("initials: one letter for Arabic names, two capitals otherwise, never empty", () => {
    assert.equal(initialsOf("خالد محمود حسن"), "خ");
    assert.equal(initialsOf("  منى  "), "م");
    assert.equal(initialsOf("ada lovelace"), "AL");
    assert.equal(initialsOf(""), "؟");
  });

  it("the sidebar preference parses defensively and is a UI word only", () => {
    assert.equal(parseSidebarMode("collapsed"), "collapsed");
    assert.equal(parseSidebarMode("expanded"), "expanded");
    assert.equal(parseSidebarMode(null), "expanded");
    assert.equal(parseSidebarMode('{"role":"admin"}'), "expanded");
    assert.equal(SIDEBAR_STORAGE_KEY, "alnajah.admin.sidebar");
  });

  it("nothing in the admin area stores auth data in browser storage", () => {
    const files = [
      "features/admin/components/shell/admin-shell.tsx",
      "components/dashboard/dashboard-shell.tsx",
      "components/dashboard/dashboard-sidebar.tsx",
      "components/dashboard/dashboard-header.tsx",
      "components/dashboard/dashboard-identity.tsx",
      "components/dashboard/dashboard-search.tsx",
      "components/dashboard/dashboard-drawer.tsx",
      "features/admin/components/admin-home-view.tsx",
    ];
    for (const file of files) {
      const src = read(file);
      for (const [, call] of src.matchAll(/(?:localStorage|sessionStorage)\.(\w+)\(([^)]*)\)/g)) assert.ok(call === "getItem" || call === "setItem", file);
      assert.doesNotMatch(src, /sessionStorage|indexedDB|document\.cookie/, file);
      const writes = [...src.matchAll(/localStorage\.setItem\(([^,]+),/g)].map((m) => m[1]!.trim());
      for (const key of writes) assert.equal(key, "storageKey", file); // the per-dashboard UI key from the config
    }
  });
});

describe("shell structure (source checks)", () => {
  const shell = shellSrc("dashboard-shell.tsx");
  const sidebar = shellSrc("dashboard-sidebar.tsx");
  const header = shellSrc("dashboard-header.tsx");
  const account = shellSrc("dashboard-identity.tsx");
  const drawer = shellSrc("dashboard-drawer.tsx");
  const adminShell = read("features/admin/components/shell/admin-shell.tsx");

  it("the shell renders inside the admin route guard", () => {
    const layout = read("app/admin/layout.tsx");
    assert.match(layout, /<RouteGuard area="\/admin">\s*<AdminShell>\{children\}<\/AdminShell>\s*<\/RouteGuard>/);
  });

  it("the public header/footer are not rendered around /admin (no doubled header, no nested <main>)", () => {
    const frame = read("components/layout/app-frame.tsx");
    assert.match(frame, /pathname === "\/admin" \|\| pathname\.startsWith\("\/admin\/"\)/);
    assert.match(shell, /<main id="dashboard-main"/);
    assert.ok(adminShell.includes("<DashboardShell config={ADMIN_DASHBOARD}>"));
    assert.ok(adminShell.includes("storageKey: SIDEBAR_STORAGE_KEY"));
  });

  it("collapsing changes the width variable the content padding follows (content is not overlaid)", () => {
    assert.match(shell, /data-sidebar=\{mode\}/);
    assert.ok(shell.includes("w-(--dashboard-sidebar-w)"));
    assert.ok(shell.includes("lg:ps-(--dashboard-sidebar-w)"));
    const css = read("styles/globals.css");
    assert.match(css, /\.dashboard-shell\[data-sidebar="collapsed"\]\s*\{\s*--dashboard-sidebar-w: var\(--dashboard-sidebar-collapsed\);/);
  });

  it("the toggle is in the header with a dynamic Arabic label and aria-expanded", () => {
    assert.match(header, /aria-expanded=\{!collapsed\}/);
    assert.match(header, /aria-controls="dashboard-sidebar"/);
    assert.match(header, /const collapseLabel = collapsed \? S\.expand : S\.collapse;/);
    assert.equal(DASHBOARD_COPY.collapse, "إخفاء القائمة الجانبية");
    assert.equal(DASHBOARD_COPY.expand, "إظهار القائمة الجانبية");
  });

  it("logout is the last control of the sidebar and uses the existing logout flow", () => {
    assert.match(sidebar, /useLogout\(\)/);
    const nav = sidebar.indexOf("</nav>");
    const logout = sidebar.indexOf("onClick={() => void run()}");
    assert.ok(nav > 0 && logout > nav, "logout must come after the navigation");
    assert.doesNotMatch(sidebar.slice(logout), /<Link|href=/);
    const hook = read("features/auth/components/logout-button.tsx");
    assert.match(hook, /await logout\(\);/);
    assert.doesNotMatch(sidebar, /router\.(push|replace)\(/);
    assert.equal(DASHBOARD_COPY.logout, "تسجيل الخروج");
  });

  it("the account block shows the session identity and is not a control (no dead dropdown, no logout, no invented route)", () => {
    assert.ok(account.includes("state.user.fullName"));
    for (const forbidden of ["<button", "<Link", "<a ", "href=", "onClick", "useLogout", "logout(", "aria-expanded"]) {
      assert.ok(!account.includes(forbidden), forbidden);
    }
    assert.ok(account.includes("max-sm:sr-only")); // phones: still in the accessibility tree
    assert.ok(sidebar.includes('{showAccount && <DashboardIdentity roleLabel={config.roleLabel} placement="drawer" />}')); // phones: shown in the drawer
    assert.ok(sidebar.indexOf("<DashboardIdentity") < sidebar.indexOf("onClick={() => void run()}"), "above logout");
    assert.ok(header.includes("<DashboardIdentity roleLabel={config.roleLabel} />"));
    assert.ok(adminShell.includes("roleLabel: S.role"));
    assert.equal(ADMIN_SHELL_COPY.role, "مدير المنصة");
  });

  it("collapsed icons keep accessible names (sr-only labels) and get tooltips", () => {
    assert.match(sidebar, /collapsed && "sr-only"/);
    assert.match(sidebar, /aria-current=\{active \? "page" : undefined\}/);
    assert.match(sidebar, /<Tooltip label=\{item\.label\} \/>/);
  });

  it("the mobile drawer is a native modal dialog with Escape, backdrop and navigation dismissal", () => {
    assert.match(drawer, /showModal\(\)/);
    assert.match(drawer, /onCancel=/);
    assert.match(drawer, /event\.target === event\.currentTarget/);
    assert.ok(drawer.includes("<DashboardSidebar config={config} collapsed={false} onNavigate={onClose} showAccount />"));
  });
});

describe("admin access rules (unchanged)", () => {
  it("approved admin renders; teacher and student are sent to their own home; guests to login", () => {
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/admin/teachers"), { action: "render" });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/admin/teachers/details"), { action: "render" });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/login"), { action: "redirect", to: ROUTES.admin });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/admin/students"), { action: "render" });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/admin/students/details"), { action: "render" });
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/admin/students"), { action: "redirect", to: ROUTES.teacherHome });
    assert.deepEqual(decideAccess(authed("student", "approved"), "/admin/students/details"), { action: "redirect", to: ROUTES.student });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, "/admin/students"), { action: "redirect", to: "/login?next=%2Fadmin%2Fstudents" });
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/admin"), { action: "redirect", to: ROUTES.teacherHome });
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/admin"), { action: "redirect", to: ROUTES.teacherPending });
    assert.deepEqual(decideAccess(authed("student", "approved"), "/admin/teachers"), { action: "redirect", to: ROUTES.student });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, "/admin"), { action: "redirect", to: "/login?next=%2Fadmin" });
    assert.deepEqual(decideAccess({ status: "loading", user: null }, "/admin"), { action: "wait" });
  });

  it("a non-approved admin gets no admin area, exactly like the API (which requires an approved admin)", () => {
    const pendingAdmin = authed("admin", "pending_approval");
    for (const path of ["/admin", "/admin/teachers", "/admin/teachers/details", "/admin/students", "/admin/students/details"]) {
      assert.deepEqual(decideAccess(pendingAdmin, path), { action: "redirect", to: ROUTES.home }, path);
    }
    assert.equal(homeFor({ role: "admin", status: "pending_approval" }), null);
    assert.equal(homeFor({ role: "admin", status: "approved" }), ROUTES.admin);
    assert.equal(afterLogin({ role: "admin", status: "pending_approval" }, "/admin/teachers"), ROUTES.home);
    assert.equal(afterLogin({ role: "admin", status: "approved" }, "/admin/teachers"), "/admin/teachers");
    // Login and registration pages send it to the landing page instead of looping.
    assert.deepEqual(decideAccess(pendingAdmin, "/login"), { action: "redirect", to: ROUTES.home });
    // The server is the authority: every admin route requires an APPROVED admin.
    const routes = readFileSync(join(import.meta.dirname, "..", "..", "back", "src", "modules", "admin", "admin.routes.ts"), "utf8");
    assert.ok(routes.includes('router.use(auth.requireAuth, auth.requireRole("admin"), auth.requireApproved);'));
  });
});

describe("dashboard home data is bounded and real", () => {
  it("summary requests are page 1 with a small, clamped page size", () => {
    assert.equal(summaryApiPath("pending_approval", 5), "/admin/teachers?status=pending_approval&page=1&pageSize=5");
    assert.equal(summaryApiPath("approved", 1), "/admin/teachers?status=approved&page=1&pageSize=1");
    assert.equal(summaryApiPath("rejected", 0), "/admin/teachers?status=rejected&page=1&pageSize=1");
    assert.equal(summaryApiPath("rejected", 999), `/admin/teachers?status=rejected&page=1&pageSize=${PAGE_SIZE}`);
  });

  it("counts come from pagination.total; nothing invented", () => {
    const home = read("features/admin/components/admin-home-view.tsx");
    assert.match(home, /pagination\.total/);
    assert.doesNotMatch(home, /setInterval|revenue|إيرادات|نمو|نشاط حديث/);
    assert.equal(ADMIN_COPY.home.title, "مرحبًا بك في لوحة الإدارة");
  });
});

describe("Arabic copy of the shell and home", () => {
  const strings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : typeof value === "function"
        ? strings((value as (x: unknown) => unknown)(7))
        : typeof value === "object" && value !== null
          ? Object.values(value).flatMap(strings)
          : [];

  it("every string is Arabic, with Western digits only", () => {
    for (const s of [...strings(ADMIN_SHELL_COPY), ...strings(DASHBOARD_COPY), ...strings(ADMIN_COPY.home), ...SEARCH_DESTINATIONS.flatMap((d) => [d.title, d.description, ...d.keywords])]) {
      assert.match(s, /[؀-ۿ]/, s);
      assert.doesNotMatch(s, /[A-Za-z]{2,}|[٠-٩]/, s);
    }
  });
});

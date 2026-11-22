import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { SIDEBAR_STORAGE_KEY as ADMIN_KEY } from "../src/features/admin/shell.ts";
import { ROUTES, decideAccess, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { TEACHER_SIDEBAR_STORAGE_KEY } from "../src/features/groups/teacher-shell.ts";
import { MEMBERSHIP_COPY } from "../src/features/memberships/copy.ts";
import { completeCounts, groupByStatus } from "../src/features/memberships/memberships.ts";
import {
  STUDENT_GROUPS_ANCHOR,
  STUDENT_JOIN_ANCHOR,
  STUDENT_NAV_ITEMS,
  STUDENT_SHELL_COPY,
  STUDENT_SIDEBAR_STORAGE_KEY,
  isStudentNavActive,
  studentPageTitle,
  usesStudentShell,
} from "../src/features/memberships/student-shell.ts";
import { DASHBOARD_COPY, initialsOf, parseSidebarMode } from "../src/lib/dashboard.ts";

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const STUDENT_APPROVED = { kind: "role", role: "student", status: "approved" } as const;
const as = (role: "admin" | "teacher" | "student", status: string): AccessState =>
  ({ status: "authenticated", user: { role, status } }) as unknown as AccessState;

describe("student navigation: only real destinations", () => {
  it("lists the dashboard and two in-page sections of it — no invented routes, no global lessons page", () => {
    assert.deepEqual(
      STUDENT_NAV_ITEMS.map((i) => [i.href, i.label]),
      [
        ["/student", "لوحة التحكم"],
        [`/student#${STUDENT_GROUPS_ANCHOR}`, "مجموعاتي"],
        [`/student#${STUDENT_JOIN_ANCHOR}`, "الانضمام إلى مجموعة"],
      ],
    );
    for (const item of STUDENT_NAV_ITEMS) assert.deepEqual(requirementFor(item.href.split("#")[0]!), STUDENT_APPROVED);
    assert.ok(!STUDENT_NAV_ITEMS.some((i) => /lesson|content/.test(i.href)), "lessons belong to one group");
  });

  it("the anchors are the real section ids of the dashboard page", () => {
    const page = read("features/memberships/components/student-dashboard.tsx");
    assert.ok(page.includes("id={STUDENT_GROUPS_ANCHOR}") && page.includes("id={STUDENT_JOIN_ANCHOR}"));
    assert.equal(STUDENT_GROUPS_ANCHOR, "my-groups");
    assert.equal(STUDENT_JOIN_ANCHOR, "join");
  });

  it("current page: the home only on /student; «مجموعاتي» inside a group's own pages; the join action never", () => {
    const [home, groups, join] = STUDENT_NAV_ITEMS as [(typeof STUDENT_NAV_ITEMS)[0], (typeof STUDENT_NAV_ITEMS)[0], (typeof STUDENT_NAV_ITEMS)[0]];
    assert.equal(isStudentNavActive(home, "/student"), true);
    assert.equal(isStudentNavActive(home, "/student/groups/content?id=x"), false);
    for (const path of ["/student/groups/content?id=x", "/student/lessons/view?id=y", "/student/groups/content/"]) {
      assert.equal(isStudentNavActive(groups, path), true, path);
    }
    assert.equal(isStudentNavActive(groups, "/student"), false);
    assert.equal(isStudentNavActive(groups, "/student/groupsX"), false);
    for (const path of ["/student", "/student/groups/content"]) assert.equal(isStudentNavActive(join, path), false);
  });

  it("page titles follow the real route map", () => {
    assert.equal(studentPageTitle("/student"), "لوحة التحكم");
    assert.equal(studentPageTitle("/student?x=1"), "لوحة التحكم");
    assert.equal(studentPageTitle("/student/groups/content?id=abc"), "محتوى المجموعة");
    assert.equal(studentPageTitle("/student/lessons/view?id=abc"), "الدرس");
    assert.equal(studentPageTitle("/student/other"), "لوحة الطالب");
  });

  it("the shell covers every student page and nothing else", () => {
    for (const path of ["/student", "/student/groups/content", "/student/lessons/view"]) assert.equal(usesStudentShell(path), true, path);
    for (const path of ["/students", "/register/student", "/teacher", "/admin", "/"]) assert.equal(usesStudentShell(path), false, path);
    assert.match(read("components/layout/app-frame.tsx"), /isAdminArea\(pathname\) \|\| usesTeacherShell\(pathname\) \|\| usesStudentShell\(pathname\)/);
  });
});

describe("student shell: the shared dashboard shell, its own data", () => {
  const shell = read("features/memberships/components/shell/student-shell.tsx");

  it("renders the shared DashboardShell inside the student route guard", () => {
    assert.ok(shell.includes("<DashboardShell config={STUDENT_DASHBOARD}>"));
    assert.match(read("app/student/layout.tsx"), /<RouteGuard area="\/student">\s*<StudentFrame>\{children\}<\/StudentFrame>\s*<\/RouteGuard>/);
    assert.doesNotMatch(shell, /features\/(admin|groups)/);
  });

  it("role label «طالب», subtitle «لوحة الطالب» and its own UI preference key", () => {
    assert.equal(STUDENT_SHELL_COPY.role, "طالب");
    assert.equal(STUDENT_SHELL_COPY.brandSubtitle, "لوحة الطالب");
    assert.equal(STUDENT_SIDEBAR_STORAGE_KEY, "alnajah.student.sidebar");
    assert.notEqual(STUDENT_SIDEBAR_STORAGE_KEY, ADMIN_KEY);
    assert.notEqual(STUDENT_SIDEBAR_STORAGE_KEY, TEACHER_SIDEBAR_STORAGE_KEY);
    assert.ok(shell.includes("roleLabel: S.role") && shell.includes("storageKey: STUDENT_SIDEBAR_STORAGE_KEY"));
  });

  it("has no search (a single page: nothing a search could find), and the shared header copes without one", () => {
    assert.doesNotMatch(shell, /\bsearch\s*[:=]|\bsearch\./);
    const header = read("components/dashboard/dashboard-header.tsx");
    assert.ok(header.includes("const hasSearch = config.search !== undefined;"));
    assert.ok(header.includes("{hasSearch && searchOpen && ("));
    assert.match(read("components/dashboard/types.ts"), /search\?: \{/);
  });

  it("logout exists only at the bottom of the shared sidebar — the student page has none of its own", () => {
    assert.doesNotMatch(read("features/memberships/components/student-dashboard.tsx"), /LogoutButton|useLogout/);
    assert.match(read("components/dashboard/dashboard-sidebar.tsx"), /always the very last control of the sidebar/);
    assert.equal(DASHBOARD_COPY.logout, "تسجيل الخروج");
    assert.equal(DASHBOARD_COPY.collapse, "إخفاء القائمة الجانبية");
    assert.equal(DASHBOARD_COPY.expand, "إظهار القائمة الجانبية");
  });

  it("the UI preference parser accepts only the stored words", () => {
    assert.equal(parseSidebarMode("collapsed"), "collapsed");
    for (const raw of [null, undefined, "", "expanded", "token=abc", "COLLAPSED"]) assert.equal(parseSidebarMode(raw), "expanded");
  });

  it("identity: initials from the real name", () => {
    assert.equal(initialsOf("سارة أحمد علي"), "س");
    assert.equal(initialsOf("  "), "؟");
  });
});

describe("student dashboard page", () => {
  const page = read("features/memberships/components/student-dashboard.tsx");

  it("uses the shell's <main>: no header, footer, <main> or page-level padding of its own", () => {
    assert.doesNotMatch(page, /<main|SiteHeader|SiteFooter|px-4 py-8/);
  });

  it("approved cards link to the group's REAL content route; leaving asks for confirmation first", () => {
    assert.ok(page.includes("studentGroupContentHref(membership.group.id)"));
    assert.ok(page.includes("<ConfirmDialog") && page.includes('confirmVariant="danger"'));
    assert.ok(page.includes("if (!leaving || inFlight.current) return;"), "one leave request at a time");
    assert.match(MEMBERSHIP_COPY.student.leaveBody("س"), /فورًا.*24 ساعة.*موافقة المعلم/);
  });

  it("only approved memberships offer content; pending, rejected and removed never do", () => {
    const pending = page.slice(page.indexOf("function PendingCard"), page.indexOf("function HistoryCard"));
    const history = page.slice(page.indexOf("function HistoryCard"), page.indexOf("function JoinGroupCard"));
    for (const block of [pending, history]) assert.doesNotMatch(block, /studentGroupContentHref|ButtonLink|onLeave/);
    assert.match(MEMBERSHIP_COPY.student.pendingNote, /بانتظار موافقة المعلم.*لا يمكنك الوصول إلى محتوى المجموعة قبل الموافقة/);
  });

  it("join form: same validation and generic invalid-code handling as before; one request per submit", () => {
    assert.ok(page.includes("checkGroupCode(code)") && page.includes('getErrorMessage({ code: "INVALID_GROUP_CODE" })'));
    assert.ok(page.includes("if (inFlight.current) return;"));
    assert.ok(page.includes('name="groupCode"'));
    assert.equal(MEMBERSHIP_COPY.join.title, "الانضمام إلى مجموعة");
    assert.equal(MEMBERSHIP_COPY.join.approvalNote, "يحتاج طلبك إلى موافقة المعلم قبل الوصول إلى المحتوى.");
  });

  it("no fake data: no progress, grade, certificate or lesson counts; the copy never mentions them", () => {
    // Sprint 5 added real quiz pages: their four page TITLES name real destinations (not statistics), so only those four
    // entries are set aside — every other string of the dashboard copy stays under the same strict guard.
    // Sprint 6 likewise added two real assignment page titles («واجبات المجموعة», «الواجب»); the Q&A titles carry no banned word.
    const { quizzes: _quizzes, quiz: _quiz, quizTake: _take, quizResult: _result, assignments: _assignments, assignment: _assignment, ...otherTitles } = STUDENT_SHELL_COPY.titles;
    void [_quizzes, _quiz, _take, _result, _assignments, _assignment];
    const texts = JSON.stringify([MEMBERSHIP_COPY.student, { ...STUDENT_SHELL_COPY, titles: otherTitles }, MEMBERSHIP_COPY.join]);
    assert.doesNotMatch(texts, /اختبار|واجب|شهادة|إنجاز|درجة|تقدم/);
    assert.doesNotMatch(JSON.stringify([MEMBERSHIP_COPY.student.home, STUDENT_SHELL_COPY.nav]), /دروس/);
    assert.doesNotMatch(page, /Math\.random|setInterval/);
  });

  it("the home copy is Arabic only (no Latin letters)", () => {
    const walk = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : typeof value === "function"
          ? [String((value as (...args: unknown[]) => unknown)("س", 1))]
          : value && typeof value === "object"
            ? Object.values(value).flatMap(walk)
            : [];
    for (const text of walk(MEMBERSHIP_COPY.student.home).concat(walk(STUDENT_SHELL_COPY))) assert.doesNotMatch(text, /[A-Za-z]/, text);
  });
});

describe("compact mobile layout (final polish)", () => {
  const page = read("features/memberships/components/student-dashboard.tsx");

  it("the three summary cards stay in ONE row on phones and drop their decorative icon there", () => {
    assert.ok(page.includes('<ul className="grid grid-cols-3 gap-2 sm:gap-3">'));
    assert.match(page, /hidden size-11 shrink-0 items-center justify-center rounded-control sm:inline-flex/);
    assert.match(page, /text-\[0\.8125rem\] leading-5 font-bold/); // 13px label: readable, not a hairline
  });

  it("the hero is tighter on phones but keeps its heading, lead and the join action", () => {
    assert.ok(page.includes("px-5 py-5") && page.includes("sm:px-8 sm:py-9"));
    assert.ok(page.includes('id="student-home-title"') && page.includes("{H.title}") && page.includes("{H.lead}") && page.includes("{H.cta}"));
    assert.ok(page.includes("min-h-11 w-full"), "the join action keeps a 44px touch target and full width on phones");
  });

  it("the approved groups come right after the summary: no pending, rejected or join block precedes them", () => {
    const approved = page.indexOf("{/* My groups */}");
    for (const marker of ["{/* Pending */}", "{/* Ended and rejected */}"]) assert.ok(page.indexOf(marker) > approved, marker);
    assert.ok(page.indexOf("{/* Overview") < approved);
  });

  it("every workflow is still there: leave, pending and rejected cards, join, pagination", () => {
    for (const piece of ["function ApprovedCard", "function PendingCard", "function HistoryCard", "function JoinGroupCard", "<ConfirmDialog", "aria-label={S.pagination}"]) assert.ok(page.includes(piece), piece);
  });
});

describe("overview counts: only from a complete response", () => {
  const rows = (...statuses: Array<"pending" | "approved" | "rejected" | "removed">) => statuses.map((status) => ({ status }));

  it("counts every status when one page holds every membership", () => {
    assert.deepEqual(completeCounts(rows("approved", "approved", "pending", "rejected", "removed"), { total: 5, totalPages: 1 }), { approved: 2, pending: 1, rejected: 1, removed: 1 });
    assert.deepEqual(completeCounts([], { total: 0, totalPages: 0 }), { approved: 0, pending: 0, rejected: 0, removed: 0 });
  });

  it("returns nothing when the list is paginated or incomplete (a page-1 count would be wrong)", () => {
    assert.equal(completeCounts(rows("approved"), { total: 45, totalPages: 3 }), null);
    assert.equal(completeCounts(rows("approved"), { total: 2, totalPages: 1 }), null);
  });

  it("the page shows no counts without a complete response", () => {
    const page = read("features/memberships/components/student-dashboard.tsx");
    assert.ok(page.includes("completeCounts(ready.memberships, ready.pagination)"));
    assert.ok(page.includes("{counts && ready && ready.pagination.total > 0 && ("));
    assert.deepEqual(Object.keys(groupByStatus([])).sort(), ["approved", "pending", "rejected", "removed"]);
  });
});

describe("student access rules match the API (approved student only)", () => {
  it("approved student renders every student page", () => {
    for (const path of ["/student", "/student/groups/content", "/student/lessons/view"]) {
      assert.deepEqual(decideAccess(as("student", "approved"), path), { action: "render" }, path);
    }
  });

  it("teacher and admin go to their own home; a guest goes to login; nothing renders while loading", () => {
    assert.deepEqual(decideAccess(as("teacher", "approved"), "/student"), { action: "redirect", to: ROUTES.teacherHome });
    assert.deepEqual(decideAccess(as("admin", "approved"), "/student/groups/content"), { action: "redirect", to: ROUTES.admin });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, "/student"), { action: "redirect", to: "/login?next=%2Fstudent" });
    assert.deepEqual(decideAccess({ status: "loading", user: null }, "/student"), { action: "wait" });
  });

  it("the page never decides access: it only reads the API, which authorises every request", () => {
    const page = read("features/memberships/components/student-dashboard.tsx");
    assert.doesNotMatch(page, /decideAccess|requirementFor|role ===|\.role\b/);
  });
});

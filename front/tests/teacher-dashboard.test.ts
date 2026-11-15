import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { SIDEBAR_STORAGE_KEY as ADMIN_KEY } from "../src/features/admin/shell.ts";
import { ROUTES, decideAccess, isInArea, requirementFor, type AccessState } from "../src/features/auth/navigation.ts";
import { GROUPS_COPY } from "../src/features/groups/copy.ts";
import { GROUP_PAGE_SIZE, GROUP_ROUTES, HOME_GROUP_LIMIT, groupsSummaryApiPath } from "../src/features/groups/groups.ts";
import {
  TEACHER_GROUP_STUDENTS_ROUTE,
  TEACHER_NAV_ITEMS,
  TEACHER_SEARCH_DESTINATIONS,
  TEACHER_SHELL_COPY,
  TEACHER_SIDEBAR_STORAGE_KEY,
  isTeacherNavActive,
  teacherPageTitle,
  usesTeacherShell,
} from "../src/features/groups/teacher-shell.ts";
import { MEMBERSHIP_COPY } from "../src/features/memberships/copy.ts";
import {
  GROUP_MAX_APPROVED,
  MEMBERSHIP_PAGE_SIZE,
  capacityLevel,
  capacityPercent,
  classifyMembershipFailure,
  completeSum,
  needsRefresh,
  queueSummaryApiPath,
  studentsHref,
} from "../src/features/memberships/memberships.ts";
import { DASHBOARD_COPY, searchIn } from "../src/lib/dashboard.ts";

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const search = (q: string) => searchIn(TEACHER_SEARCH_DESTINATIONS, q);
const TEACHER_APPROVED = { kind: "role", role: "teacher", status: "approved" } as const;

const as = (role: "admin" | "teacher" | "student", status: string): AccessState =>
  ({ status: "authenticated", user: { role, status } }) as unknown as AccessState;

describe("teacher navigation: only real routes, group context kept", () => {
  it("lists exactly the two real teacher pages (no global students page, no invented routes)", () => {
    assert.deepEqual(
      TEACHER_NAV_ITEMS.map((i) => [i.href, i.label]),
      [
        ["/teacher", "لوحة التحكم"],
        ["/teacher/groups", "مجموعاتي"],
      ],
    );
    for (const item of TEACHER_NAV_ITEMS) assert.deepEqual(requirementFor(item.href), TEACHER_APPROVED);
  });

  it("«مجموعاتي» stays active on every group page; the home only on /teacher", () => {
    const [home, groups] = TEACHER_NAV_ITEMS as [(typeof TEACHER_NAV_ITEMS)[0], (typeof TEACHER_NAV_ITEMS)[0]];
    assert.equal(isTeacherNavActive(home, "/teacher"), true);
    assert.equal(isTeacherNavActive(home, "/teacher/groups"), false);
    for (const path of ["/teacher/groups", "/teacher/groups?page=2", "/teacher/groups/new", "/teacher/groups/details?id=x", "/teacher/groups/students?id=x&status=approved"]) {
      assert.equal(isTeacherNavActive(groups, path), true, path);
    }
    assert.equal(isTeacherNavActive(groups, "/teacher/groupsX"), false);
  });

  it("page titles follow the real route map", () => {
    assert.equal(teacherPageTitle("/teacher"), "لوحة التحكم");
    assert.equal(teacherPageTitle("/teacher/groups"), "مجموعاتي");
    assert.equal(teacherPageTitle("/teacher/groups?page=3"), "مجموعاتي");
    assert.equal(teacherPageTitle("/teacher/groups/new"), "إنشاء مجموعة");
    assert.equal(teacherPageTitle("/teacher/groups/details?id=abc"), "تفاصيل المجموعة");
    assert.equal(teacherPageTitle("/teacher/groups/students?id=abc"), "طلاب المجموعة");
    assert.equal(teacherPageTitle("/teacher/unknown"), "لوحة المعلم");
  });

  it("the shell covers the dashboard pages but not the pending-approval screen", () => {
    for (const path of ["/teacher", "/teacher/groups", "/teacher/groups/new", "/teacher/groups/details", "/teacher/groups/students"]) {
      assert.equal(usesTeacherShell(path), true, path);
    }
    assert.equal(usesTeacherShell("/teacher/pending-approval"), false);
    assert.equal(usesTeacherShell("/teachers"), false);
    assert.equal(usesTeacherShell("/student"), false);
    const frame = read("components/layout/app-frame.tsx");
    assert.match(frame, /isAdminArea\(pathname\) \|\| usesTeacherShell\(pathname\)/);
  });

  it("student management is reached inside a group (its real route), never globally", () => {
    assert.equal(studentsHref("abc"), `${TEACHER_GROUP_STUDENTS_ROUTE}?id=abc`);
    assert.ok(!TEACHER_NAV_ITEMS.some((i) => i.href.startsWith(TEACHER_GROUP_STUDENTS_ROUTE)));
    assert.ok(!TEACHER_SEARCH_DESTINATIONS.some((d) => d.href.startsWith(TEACHER_GROUP_STUDENTS_ROUTE)));
  });
});

describe("teacher navigation search", () => {
  it("indexes only existing teacher pages an approved teacher may open", () => {
    for (const d of TEACHER_SEARCH_DESTINATIONS) assert.deepEqual(requirementFor(d.href), TEACHER_APPROVED, d.href);
    assert.deepEqual(
      TEACHER_SEARCH_DESTINATIONS.map((d) => d.href),
      ["/teacher", GROUP_ROUTES.list, GROUP_ROUTES.create],
    );
  });

  it("matches Arabic variants and lists everything for an empty query", () => {
    assert.equal(search("").length, TEACHER_SEARCH_DESTINATIONS.length);
    assert.equal(search("مجموعاتي")[0]?.id, "groups");
    assert.equal(search("المجموعات")[0]?.id, "groups");
    assert.equal(search("انشاء")[0]?.id, "create");
    assert.equal(search("إنشاء مجموعة")[0]?.id, "create");
    assert.equal(search("الرئيسيه")[0]?.id, "home");
    assert.deepEqual(search("مدفوعات"), []);
  });

  it("is scoped honestly: it searches pages, not group names", () => {
    assert.equal(TEACHER_SHELL_COPY.search.placeholder, "ابحث عن صفحة...");
    assert.match(TEACHER_SHELL_COPY.search.scopeNote, /صفحات لوحة المعلم فقط، لا في أسماء المجموعات/);
    const shell = read("features/groups/components/shell/teacher-shell.tsx");
    assert.ok(shell.includes("search: { ...S.search, entries: TEACHER_SEARCH_DESTINATIONS"));
    assert.doesNotMatch(shell, /listGroups|apiRequest|fetch\(/);
  });
});

describe("teacher shell: same shared shell as the admin, its own data", () => {
  const shell = read("features/groups/components/shell/teacher-shell.tsx");

  it("renders the shared DashboardShell with the teacher config, inside the teacher route guard", () => {
    assert.ok(shell.includes("<DashboardShell config={TEACHER_DASHBOARD}>"));
    assert.match(read("app/teacher/layout.tsx"), /<RouteGuard area="\/teacher">\s*<TeacherFrame>\{children\}<\/TeacherFrame>\s*<\/RouteGuard>/);
    assert.doesNotMatch(shell, /features\/admin/); // nothing admin-specific
  });

  it("its own role label, subtitle and a separate UI preference key", () => {
    assert.equal(TEACHER_SHELL_COPY.role, "معلم");
    assert.equal(TEACHER_SHELL_COPY.brandSubtitle, "لوحة المعلم");
    assert.equal(TEACHER_SIDEBAR_STORAGE_KEY, "alnajah.teacher.sidebar");
    assert.notEqual(TEACHER_SIDEBAR_STORAGE_KEY, ADMIN_KEY);
    assert.ok(shell.includes("roleLabel: S.role") && shell.includes("storageKey: TEACHER_SIDEBAR_STORAGE_KEY"));
  });

  it("the old top-tab teacher navigation is gone (no doubled navigation)", () => {
    assert.throws(() => read("features/groups/components/teacher-nav.tsx"));
  });
});

describe("teacher access rules match the API (approved teacher only)", () => {
  it("approved teacher renders every teacher dashboard page", () => {
    for (const path of ["/teacher", "/teacher/groups", "/teacher/groups/new", "/teacher/groups/details", "/teacher/groups/students"]) {
      assert.deepEqual(decideAccess(as("teacher", "approved"), path), { action: "render" }, path);
    }
  });

  it("pending teacher → pending screen; rejected/suspended → landing; admin and student → their own home; guest → login", () => {
    assert.deepEqual(decideAccess(as("teacher", "pending_approval"), "/teacher/groups"), { action: "redirect", to: ROUTES.teacherPending });
    assert.deepEqual(decideAccess(as("teacher", "rejected"), "/teacher"), { action: "redirect", to: ROUTES.home });
    assert.deepEqual(decideAccess(as("teacher", "suspended"), "/teacher/groups"), { action: "redirect", to: ROUTES.home });
    assert.deepEqual(decideAccess(as("admin", "approved"), "/teacher/groups"), { action: "redirect", to: ROUTES.admin });
    assert.deepEqual(decideAccess(as("student", "approved"), "/teacher"), { action: "redirect", to: ROUTES.student });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null }, "/teacher/groups"), { action: "redirect", to: "/login?next=%2Fteacher%2Fgroups" });
    assert.deepEqual(decideAccess({ status: "loading", user: null }, "/teacher"), { action: "wait" });
  });

  it("each area guard only judges its own area (a route kept hidden by the router renders nothing)", () => {
    assert.equal(isInArea("/admin", "/admin"), true);
    assert.equal(isInArea("/admin/teachers/details?id=1", "/admin"), true);
    assert.equal(isInArea("/teacher", "/admin"), false);
    assert.equal(isInArea("/administrator", "/admin"), false);
    assert.equal(isInArea("/teacher/groups/", "/teacher"), true);
    const guard = read("features/auth/components/route-guard.tsx");
    assert.ok(guard.includes("if (area !== undefined && !isInArea(pathname, area)) return null;"));
    for (const [layout, area] of [["app/admin/layout.tsx", "/admin"], ["app/teacher/layout.tsx", "/teacher"], ["app/student/layout.tsx", "/student"]] as const) {
      assert.ok(read(layout).includes(`<RouteGuard area="${area}">`), layout);
    }
  });

  it("the server requires an approved teacher on every groups/membership route", () => {
    const routes = readFileSync(join(import.meta.dirname, "..", "..", "back", "src", "modules", "groups", "teacher-groups.routes.ts"), "utf8");
    assert.ok(routes.includes('router.use(auth.requireAuth, auth.requireRole("teacher"), auth.requireApproved);'));
  });
});

describe("dashboard data is bounded and real", () => {
  it("home: one page-1 groups request with a few rows, and one 1-row queue request per shown group", () => {
    assert.equal(groupsSummaryApiPath(), `/teacher/groups?page=1&pageSize=${HOME_GROUP_LIMIT}`);
    assert.equal(groupsSummaryApiPath(0), "/teacher/groups?page=1&pageSize=1");
    assert.equal(groupsSummaryApiPath(999), `/teacher/groups?page=1&pageSize=${GROUP_PAGE_SIZE}`);
    assert.equal(queueSummaryApiPath("g1", "pending"), "/teacher/groups/g1/memberships?status=pending&page=1&pageSize=1");
    assert.equal(queueSummaryApiPath("g1", "approved", 999), `/teacher/groups/g1/memberships?status=approved&page=1&pageSize=${MEMBERSHIP_PAGE_SIZE}`);
    const home = read("features/groups/components/teacher-home-view.tsx");
    assert.match(home, /listGroupsSummary\(/);
    assert.match(home, /getQueueSummary\(group\.id, "pending"/);
    assert.doesNotMatch(home, /listGroups\(|listGroupMemberships\(|setInterval|while \(/); // no paging loops, no polling
  });

  it("totals over all groups only when every group was loaded; never from an incomplete page", () => {
    assert.equal(completeSum([3, 0, 2], 3), 5);
    assert.equal(completeSum([3, 0], 7), null); // 7 groups exist, 2 loaded
    assert.equal(completeSum([3, null, 2], 3), null); // one group failed
    assert.equal(completeSum([], 0), 0);
  });

  it("the group details summary uses one bounded queue request", () => {
    const details = read("features/groups/components/group-details-view.tsx");
    assert.match(details, /getQueueSummary\(groupId, "pending"/);
    assert.match(details, /data\.pagination\.total/);
    assert.match(details, /data\.capacity/);
  });
});

describe("group capacity: 200 approved students", () => {
  it("levels come from the API capacity: open, near (from 180) and full", () => {
    assert.equal(GROUP_MAX_APPROVED, 200);
    assert.equal(capacityLevel({ approved: 50, max: 200 }), "open");
    assert.equal(capacityLevel({ approved: 179, max: 200 }), "open");
    assert.equal(capacityLevel({ approved: 180, max: 200 }), "near");
    assert.equal(capacityLevel({ approved: 199, max: 200 }), "near");
    assert.equal(capacityLevel({ approved: 200, max: 200 }), "full");
    assert.equal(capacityPercent({ approved: 50, max: 200 }), 25);
    assert.equal(capacityPercent({ approved: 250, max: 200 }), 100);
  });

  it("the meter states the numbers and the state in words (not colour alone) and exposes a meter role", () => {
    assert.equal(MEMBERSHIP_COPY.teacher.capacity(50, 200), "الطلاب المقبولون: 50 من 200");
    assert.equal(MEMBERSHIP_COPY.teacher.capacityState.full, "اكتملت المجموعة");
    const meter = read("features/memberships/components/capacity-meter.tsx");
    assert.match(meter, /role="meter"/);
    assert.match(meter, /aria-valuenow=\{capacity\.approved\}/);
    assert.match(meter, /aria-valuetext=/);
    assert.match(meter, /data-testid="group-capacity"/);
    assert.match(meter, /T\.capacityState\[level\]/);
  });

  it("409 GROUP_CAPACITY_REACHED still refreshes the list with its message; approve stays disabled when full", () => {
    assert.equal(classifyMembershipFailure({ code: "GROUP_CAPACITY_REACHED" }), "capacity");
    assert.equal(needsRefresh("capacity"), true);
    const view = read("features/memberships/components/group-students-view.tsx");
    assert.match(view, /T\.capacityReached/);
    assert.match(view, /disabled=\{disabled \|\| full\}/);
    assert.match(view, /if \(!action \|\| inFlight\.current\) return;/); // one request per confirmation
  });
});

describe("Arabic copy of the teacher dashboard", () => {
  const strings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : typeof value === "function"
        ? strings((value as (x: unknown) => unknown)(7))
        : Array.isArray(value)
          ? value.flatMap(strings)
          : typeof value === "object" && value !== null
            ? Object.values(value).flatMap(strings)
            : [];

  it("every string is Arabic, with Western digits only", () => {
    const all = [
      ...strings(TEACHER_SHELL_COPY),
      ...strings(DASHBOARD_COPY),
      ...strings(GROUPS_COPY.home),
      ...strings(GROUPS_COPY.form.nextSteps),
      ...strings(MEMBERSHIP_COPY.teacher.capacityState),
      ...TEACHER_SEARCH_DESTINATIONS.flatMap((d) => [d.title, d.description, ...d.keywords]),
    ];
    assert.ok(all.length > 50);
    for (const s of all) {
      assert.match(s, /[؀-ۿ]/, s);
      assert.doesNotMatch(s, /[A-Za-z]{2,}|[٠-٩]/, s);
    }
  });

  it("the home offers only real actions, and «إدارة طلبات الطلاب» goes to a group, never to an invented page", () => {
    const home = read("features/groups/components/teacher-home-view.tsx");
    assert.match(home, /firstPendingGroup \? studentsHref\(firstPendingGroup\.id\) : GROUP_ROUTES\.list/);
    assert.equal(GROUPS_COPY.home.title, "مرحبًا بك في لوحة المعلم");
    assert.equal(GROUPS_COPY.home.emptyTitle, "لم تنشئ أي مجموعة بعد");
  });
});

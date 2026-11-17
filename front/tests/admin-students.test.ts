import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  MEMBERSHIP_FILTERS,
  MEMBERSHIP_PAGE_SIZE,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
  STUDENT_FILTERS,
  STUDENT_PAGE_SIZE,
  backToStudentsHref,
  classifyStudentFailure,
  cleanSearchText,
  filterHref,
  isEmailSearch,
  isSendableSearch,
  isStudentId,
  nonZeroMemberships,
  offersStudentRetry,
  parseStudentListParams,
  studentApiPath,
  studentDetailsHref,
  studentListApiPath,
  studentListHref,
  studentListKey,
  studentListSearch,
  studentMembershipsApiPath,
  totalMemberships,
} from "../src/features/admin/students.ts";
import {
  MEMBERSHIP_FILTER_LABELS,
  MEMBERSHIP_STATUS_LABELS,
  STUDENT_COPY,
  STUDENT_FILTER_LABELS,
  STUDENT_STATUS_LABELS,
  membershipSummaryText,
} from "../src/features/admin/students-copy.ts";
import { requirementFor } from "../src/features/auth/navigation.ts";

/** Sprint 4.5 P1 - the student directory screens: pure helpers, copy, and structural source checks (no browser). */

const SRC = join(import.meta.dirname, "..", "src");
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const code = (path: string) => read(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const params = (query: string) => new URLSearchParams(query);

describe("list address bar: parsing and building", () => {
  it("defaults: everyone, no search, page 1 - and the default URL carries no query", () => {
    assert.deepEqual(parseStudentListParams(params("")), { filter: "all", q: "", page: 1 });
    assert.equal(studentListSearch({ filter: "all", q: "", page: 1 }), "");
    assert.equal(studentListHref({ filter: "all", q: "", page: 1 }), "/admin/students");
  });

  it("keeps a valid filter, search and page, and rebuilds the same URL", () => {
    const query = parseStudentListParams(params("status=suspended&q=%D8%B3%D8%A7%D8%B1%D8%A9&page=3"));
    assert.deepEqual(query, { filter: "suspended", q: "سارة", page: 3 });
    assert.equal(studentListHref(query), "/admin/students?status=suspended&q=%D8%B3%D8%A7%D8%B1%D8%A9&page=3");
  });

  it("never trusts the URL: unknown filters, bad pages, huge pages and control characters fall back", () => {
    assert.equal(parseStudentListParams(params("status=pending_approval")).filter, "all");
    assert.equal(parseStudentListParams(params("status=")).filter, "all");
    for (const page of ["0", "-1", "01", "1.5", "abc", "99999", "1001"]) assert.equal(parseStudentListParams(params(`page=${page}`)).page, 1, page);
    assert.equal(parseStudentListParams(params("page=1000")).page, 1000);
    assert.equal(parseStudentListParams(params("q=%0A%00")).q, "");
    assert.equal(parseStudentListParams(params("q=a%0Ab")).q, "a b");
  });

  it("a search shorter than two characters is not kept (the API would refuse it); a long one is cut to 100", () => {
    assert.equal(parseStudentListParams(params("q=a")).q, "");
    assert.equal(parseStudentListParams(params("q=%20a%20")).q, "");
    assert.equal(parseStudentListParams(params("q=ab")).q, "ab");
    assert.equal(Array.from(parseStudentListParams(params(`q=${"x".repeat(300)}`)).q).length, SEARCH_MAX_LENGTH);
  });

  it("changing the filter returns to page 1 and keeps the search", () => {
    assert.equal(filterHref("suspended", "علي"), "/admin/students?status=suspended&q=%D8%B9%D9%84%D9%8A");
    assert.equal(filterHref("all", ""), "/admin/students");
    assert.deepEqual([...STUDENT_FILTERS], ["all", "approved", "suspended"]);
  });

  it("the request identity changes with the filter, the search and the page", () => {
    const base = studentListKey({ filter: "all", q: "", page: 1 });
    assert.notEqual(base, studentListKey({ filter: "approved", q: "", page: 1 }));
    assert.notEqual(base, studentListKey({ filter: "all", q: "سا", page: 1 }));
    assert.notEqual(base, studentListKey({ filter: "all", q: "", page: 2 }));
  });
});

describe("API paths: server-side, bounded, encoded", () => {
  it("always asks for one bounded page; the all filter and an empty search send nothing extra", () => {
    assert.equal(studentListApiPath({ filter: "all", q: "", page: 1 }), "/admin/students?page=1&pageSize=20");
    assert.equal(studentListApiPath({ filter: "approved", q: "", page: 4 }), "/admin/students?status=approved&page=4&pageSize=20");
    assert.equal(STUDENT_PAGE_SIZE, 20);
    assert.ok(STUDENT_PAGE_SIZE <= 50);
    assert.ok(MEMBERSHIP_PAGE_SIZE <= 50);
  });

  it("the search text is URL-encoded, so it can never add a parameter", () => {
    const path = studentListApiPath({ filter: "all", q: "a&role=teacher#x?", page: 1 });
    assert.equal(path, "/admin/students?q=a%26role%3Dteacher%23x%3F&page=1&pageSize=20");
    assert.equal(new URL(path, "http://x").searchParams.get("role"), null);
    assert.equal(studentListApiPath({ filter: "all", q: "sara@exa", page: 1 }).includes("sara%40exa"), true);
  });

  it("a malformed id is not even a valid request", () => {
    for (const id of ["", "abc", "../../etc", "g".repeat(24), "a".repeat(23), "a".repeat(25), "a".repeat(24) + "/suspend"]) assert.equal(isStudentId(id), false, id);
    assert.equal(isStudentId("0123456789abcdefABCDEF01"), true);
    assert.equal(studentApiPath("a".repeat(24)), `/admin/students/${"a".repeat(24)}`);
    assert.equal(studentApiPath("../x"), "/admin/students/..%2Fx");
  });

  it("the memberships request filters by membership status and pages", () => {
    const id = "a".repeat(24);
    assert.equal(studentMembershipsApiPath(id, "all", 1), `/admin/students/${id}/memberships?page=1&pageSize=10`);
    assert.equal(studentMembershipsApiPath(id, "removed", 2), `/admin/students/${id}/memberships?status=removed&page=2&pageSize=10`);
    assert.deepEqual([...MEMBERSHIP_FILTERS], ["all", "pending", "approved", "rejected", "removed"]);
  });
});

describe("details link and way back", () => {
  const id = "0123456789abcdef01234567";
  it("remembers the list view so back returns to it", () => {
    const from = { filter: "suspended" as const, q: "علي", page: 2 };
    const href = studentDetailsHref(id, from);
    assert.equal(new URL(href, "http://x").searchParams.get("id"), id);
    const back = backToStudentsHref(new URL(href, "http://x").searchParams.get("from"));
    assert.equal(back, studentListHref(from));
    assert.equal(studentDetailsHref(id, { filter: "all", q: "", page: 1 }), `/admin/students/details?id=${id}`);
  });

  it("a crafted `from` can only ever produce a student list URL", () => {
    for (const hostile of ["//evil.example/x", "https://evil.example", "javascript:alert(1)", "status=x&page=-1&q=%00", "../../admin/teachers"]) {
      const back = backToStudentsHref(hostile);
      assert.match(back, /^\/admin\/students(\?[^#]*)?$/, hostile);
    }
    assert.equal(backToStudentsHref(null), "/admin/students");
  });
});

describe("search rules", () => {
  it("2 to 100 characters, 350 ms debounce", () => {
    assert.equal(SEARCH_MIN_LENGTH, 2);
    assert.equal(SEARCH_MAX_LENGTH, 100);
    assert.equal(SEARCH_DEBOUNCE_MS, 350);
    assert.equal(isSendableSearch(""), true);
    assert.equal(isSendableSearch("a"), false);
    assert.equal(isSendableSearch("سا"), true);
    assert.equal(cleanSearchText("  سارة   \n"), "سارة");
    assert.equal(isEmailSearch("sara@exa"), true);
    assert.equal(isEmailSearch("سارة"), false);
  });
});

describe("relations summary", () => {
  it("lists only the statuses above zero, in a fixed order, and says so when there are none", () => {
    const counts = { pending: 1, approved: 2, rejected: 0, removed: 1 };
    assert.deepEqual(nonZeroMemberships(counts).map((p) => p.status), ["approved", "pending", "removed"]);
    assert.equal(membershipSummaryText(nonZeroMemberships(counts)), "مقبول 2 · معلّق 1 · مُزال 1");
    assert.equal(totalMemberships(counts), 4);
    assert.equal(membershipSummaryText(nonZeroMemberships({ pending: 0, approved: 0, rejected: 0, removed: 0 })), STUDENT_COPY.list.noMemberships);
  });
});

describe("failures", () => {
  it("503 is its own case (the NAME search is not ready) and may be retried; a missing student is not retried", () => {
    assert.equal(classifyStudentFailure({ code: "SERVICE_UNAVAILABLE" }), "unavailable");
    assert.equal(offersStudentRetry("unavailable"), true);
    assert.equal(classifyStudentFailure({ code: "NOT_FOUND" }), "not_found");
    assert.equal(offersStudentRetry("not_found"), false);
    assert.equal(classifyStudentFailure({ code: "RATE_LIMITED" }), "rate_limited");
    assert.equal(classifyStudentFailure({ code: "NETWORK_ERROR" }), "network");
    assert.equal(classifyStudentFailure({ code: "UNAUTHENTICATED" }), "session");
    assert.equal(classifyStudentFailure({ code: "FORBIDDEN" }), "forbidden");
    assert.equal(classifyStudentFailure({ code: "INTERNAL_SERVER_ERROR" }), "generic");
    for (const kind of ["network", "generic", "rate_limited"] as const) assert.equal(offersStudentRetry(kind), true, kind);
  });
});

describe("Arabic copy", () => {
  const strings = (value: unknown): string[] =>
    typeof value === "string"
      ? [value]
      : typeof value === "function"
        ? strings((value as (...x: unknown[]) => unknown)(7, 3))
        : typeof value === "object" && value !== null
          ? Object.values(value).flatMap(strings)
          : [];

  it("every string is Arabic, with Western digits only", () => {
    for (const s of [...strings(STUDENT_COPY), ...strings(STUDENT_FILTER_LABELS), ...strings(STUDENT_STATUS_LABELS), ...strings(MEMBERSHIP_STATUS_LABELS), ...strings(MEMBERSHIP_FILTER_LABELS)]) {
      assert.match(s, /[؀-ۿ]/, s);
      assert.doesNotMatch(s.replace(/@/g, ""), /[A-Za-z]{2,}|[٠-٩]/, s);
    }
  });

  it("names the statuses plainly and explains the unclassified groups without inventing a subject", () => {
    assert.equal(STUDENT_STATUS_LABELS.approved, "نشط");
    assert.equal(STUDENT_STATUS_LABELS.suspended, "موقوف");
    assert.equal(STUDENT_COPY.details.unclassified, "غير مصنفة");
    assert.equal(STUDENT_COPY.details.deleteDisabled, "غير متاح — قيد قرار السياسة");
    assert.equal(MEMBERSHIP_STATUS_LABELS.pending, "معلّق");
  });

  it("the copy file has no runtime import (the unit tests load it directly)", () => {
    for (const line of read("features/admin/students-copy.ts").split("\n").filter((l) => l.startsWith("import "))) assert.match(line, /^import type /, line);
  });
});

describe("teacher counts: approved memberships vs every linked teacher", () => {
  it("the two labels are the agreed Arabic terms, distinct, and the second never claims to be only historical", () => {
    assert.equal(STUDENT_COPY.list.currentTeachers, "معلمون بعضوية معتمدة");
    assert.equal(STUDENT_COPY.list.linkedTeachers, "إجمالي المعلمين المرتبطين");
    assert.notEqual(STUDENT_COPY.list.currentTeachers, STUDENT_COPY.list.linkedTeachers);
    assert.doesNotMatch(STUDENT_COPY.list.linkedTeachers + STUDENT_COPY.list.linkedTeachersHint, /سابق|تاريخي|ماضي/);
    for (const status of ["المعلّقة", "المقبولة", "المرفوضة", "المُزالة"]) assert.ok(STUDENT_COPY.list.linkedTeachersHint.includes(status), status);
  });

  const list = read("features/admin/components/student-list-view.tsx");
  const details = read("features/admin/components/student-details-view.tsx");
  const types = read("features/admin/types.ts");

  it("the API contract carries both fields, and the UI never replaces one by the other", () => {
    assert.match(types, /teachersCount: number;/);
    assert.match(types, /currentTeachersCount: number;/);
    for (const [name, src] of [["list", list], ["details", details]] as const) {
      assert.ok(src.includes("currentTeachersCount"), name);
      assert.ok(src.includes("teachersCount"), name);
      // No fallback, no derivation, no arithmetic: each number is exactly what the server sent.
      assert.doesNotMatch(src, /currentTeachersCount\s*(\?\?|\|\||&&|[-+*/])/, name);
      assert.doesNotMatch(src, /(\?\?|\|\|)\s*student\.teachersCount/, name);
      assert.doesNotMatch(src, /Math\.(min|max)\(/, name);
    }
  });

  it("zero is shown as 0: the counts are rendered as numbers, never behind a truthiness test", () => {
    for (const src of [list, details]) {
      assert.doesNotMatch(src, /\{\s*student\.(currentTeachersCount|teachersCount)\s*(&&|\?)/);
      assert.match(src, /\{student\.currentTeachersCount\}/);
      assert.match(src, /\{student\.teachersCount\}/);
    }
  });

  it("the table and the mobile cards both show both counts (one shared component), and every membership stays visible", () => {
    assert.equal((list.match(/<TeacherCounts student=\{student\} \/>/g) ?? []).length, 2);
    assert.ok(list.includes("C.list.currentTeachers") && list.includes("C.list.linkedTeachers"));
    assert.ok(details.includes("MembershipsTable") && details.includes("MembershipsCards"));
    assert.ok(details.includes("MEMBERSHIP_FILTERS"));
    assert.match(details, /relations\.teachers\.map\(/);
  });

  it("the details page shows the two counts with their labels and the explanation, above the unchanged teacher list", () => {
    const counts = details.indexOf("C.teacherCountsLabel");
    const listStart = details.indexOf("relations.teachers.length === 0");
    assert.ok(counts > 0 && listStart > counts);
    assert.ok(details.includes("STUDENT_COPY.list.linkedTeachersHint"));
  });

  it("mixed statuses: the membership summary and the two counts are independent facts", () => {
    // Two approved teachers and one rejected teacher: 3 linked, 2 current, memberships listed by status.
    const row = { membershipsByStatus: { pending: 0, approved: 2, rejected: 1, removed: 0 }, teachersCount: 3, currentTeachersCount: 2 };
    assert.equal(membershipSummaryText(nonZeroMemberships(row.membershipsByStatus)), "مقبول 2 · مرفوض 1");
    assert.ok(row.currentTeachersCount <= row.teachersCount);
    assert.equal(totalMemberships(row.membershipsByStatus), 3);
  });
});

describe("structure of the screens (source checks)", () => {
  const list = read("features/admin/components/student-list-view.tsx");
  const details = read("features/admin/components/student-details-view.tsx");
  const api = code("features/admin/api.ts");

  it("both pages are static routes behind Suspense with a title", () => {
    for (const [page, view] of [["app/admin/students/page.tsx", "StudentListView"], ["app/admin/students/details/page.tsx", "StudentDetailsView"]] as const) {
      const src = read(page);
      assert.match(src, /<Suspense fallback=\{<PageSpinner/);
      assert.ok(src.includes(`<${view} />`), view);
      assert.match(src, /export const metadata/);
    }
  });

  it("both routes are admin-only in the client guard (the API authorises again)", () => {
    for (const path of ["/admin/students", "/admin/students/details"]) assert.deepEqual(requirementFor(path), { kind: "role", role: "admin", status: "approved" });
  });

  it("the list is answered by the server: the search is sent as `q`, nothing is filtered or sorted in the browser", () => {
    assert.match(list, /listStudents\(\{ filter, q, page \}/);
    assert.doesNotMatch(list, /\.filter\(\(?\s*\(?(s|student)\b/);
    assert.doesNotMatch(list, /\.sort\(|\.toLowerCase\(|\.includes\(\s*q\b|localeCompare/);
    assert.ok(list.includes("SEARCH_DEBOUNCE_MS"));
    assert.match(list, /router\.replace\(/);
    assert.match(list, /new AbortController\(\)/);
    assert.match(list, /controller\.abort\(\)/);
    assert.match(list, /loaded\?\.key === requestKey/);
  });

  it("the search field is real: a labelled search input inside a search landmark, with a visible hint and clear button", () => {
    assert.match(list, /role="search"/);
    assert.match(list, /<label htmlFor=\{searchId\}/);
    assert.match(list, /type="search"/);
    assert.match(list, /maxLength=\{SEARCH_MAX_LENGTH\}/);
    assert.match(list, /aria-label=\{C\.search\.clear\}/);
  });

  it("every state is handled: loading, empty, no results, error with retry, 503 for the name search, session expiry", () => {
    assert.ok(list.includes("<Spinner"));
    assert.ok(list.includes("C.list.noResults"));
    assert.ok(list.includes("C.search.unavailableTitle"));
    assert.ok(list.includes("reportApiError(error)"));
    assert.ok(details.includes("reportApiError(error)"));
    assert.ok(list.includes("setReloads((n) => n + 1)"));
    assert.ok(details.includes("setReloads((n) => n + 1)"));
  });

  it("a table on wide screens and cards on narrow ones, with a real caption and scoped headers", () => {
    assert.match(list, /hidden overflow-x-auto[^"]*md:block/);
    assert.match(list, /className="space-y-3 md:hidden"/);
    assert.match(list, /<caption/);
    assert.match(list, /scope="col"/);
    assert.match(list, /scope="row"/);
    assert.match(list, /min-h-11/);
  });

  it("emails and phones are shown in LTR islands", () => {
    assert.match(list, /dir="ltr"[^>]*>\{student\.email\}/);
    assert.match(details, /dir="ltr"[^>]*>\{student\.email\}/);
  });

  it("is READ ONLY: no student write exists in the API client and none is called by a screen", () => {
    const studentApi = api.slice(api.indexOf("export const listStudents"));
    assert.doesNotMatch(studentApi, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
    assert.equal((studentApi.match(/apiRequest</g) ?? []).length, 3);
    for (const [name, src] of [["list", list], ["details", details]] as const) {
      assert.doesNotMatch(code(`features/admin/components/student-${name}-view.tsx`), /method:\s*"(POST|PUT|PATCH|DELETE)"|\bsuspend|\breactivate|\bapprove|\banonymi[sz]e|deleteStudent|removeStudent/i, name);
      assert.ok(src.length > 0);
    }
  });

  it("deletion stays explicitly deferred: a disabled button that sends nothing", () => {
    assert.match(details, /<Button variant="outline" disabled aria-disabled="true"/);
    assert.ok(details.includes("C.deleteDisabled"));
    const block = details.slice(details.indexOf("C.deleteSection"), details.indexOf("function MembershipsSection"));
    assert.doesNotMatch(block, /onClick|apiRequest|fetch\(|ConfirmDialog/);
  });

  it("shows unclassified groups as such and never infers a subject", () => {
    assert.ok(details.includes("C.unclassified"));
    assert.ok(details.includes("row.subject ? "));
    assert.doesNotMatch(details, /inferSubject|guessSubject|teacherProfile\.subjects/);
  });

  it("teachers are linked to their existing page only when their account still exists", () => {
    assert.match(details, /\/admin\/teachers\/details\?id=/);
    assert.match(details, /teacher\.fullName !== null/);
  });

  it("no hard-coded student records and no fake statistics", () => {
    for (const src of [list, details, read("features/admin/students.ts"), read("features/admin/students-copy.ts")]) {
      assert.doesNotMatch(src, /example\.com|@gmail|\+20\d{8,}|Math\.random|faker/);
    }
  });

  it("stores nothing in the browser (no localStorage, sessionStorage, cookies or IndexedDB)", () => {
    for (const src of [list, details]) assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|document\.cookie/);
  });

  it("the admin shell links to the real directory only", () => {
    const shell = read("features/admin/shell.ts");
    assert.match(shell, /id: "students", href: ADMIN_STUDENTS_ROUTE/);
    assert.doesNotMatch(shell, /workspaces|subjects|classification/i);
    assert.doesNotMatch(read("features/admin/components/shell/admin-shell.tsx"), /workspace|classification/i);
  });
});

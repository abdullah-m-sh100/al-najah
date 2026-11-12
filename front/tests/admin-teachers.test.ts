import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ADMIN_COPY, FILTER_LABELS, TEACHER_STATUS_LABELS } from "../src/features/admin/copy.ts";
import {
  DEFAULT_FILTER,
  PAGE_SIZE,
  REASON_MAX_LENGTH,
  TEACHER_FILTERS,
  backToListHref,
  canDecide,
  checkReason,
  classifyFailure,
  detailsHref,
  filterHref,
  formatDate,
  formatDateTime,
  isTeacherId,
  listApiPath,
  listSearch,
  offersRetry,
  pageHref,
  parseListParams,
  reasonLength,
  reloadsAfter,
  retryAfterOf,
} from "../src/features/admin/teachers.ts";
import { API_ERROR_MESSAGES, fieldMessage } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";

/** S2-UNIFIED-04 — the pure decisions behind the admin teacher-management screens (no React, no network). */

const params = (query: string) => new URLSearchParams(query);
const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{2,}/;
const ID = "6745a1c2e4b0f3a1d2c3b4a5";

describe("list filters and the URL (scenarios 3–7)", () => {
  it("(3) no parameter = the pending queue, page 1", () => {
    assert.deepEqual(parseListParams(params("")), { filter: "pending_approval", page: 1 });
    assert.equal(DEFAULT_FILTER, "pending_approval");
    assert.equal(listApiPath({ filter: "pending_approval", page: 1 }), `/admin/teachers?status=pending_approval&page=1&pageSize=${PAGE_SIZE}`);
  });

  it("(4–6) approved, rejected and all use the exact API values; all sends no status", () => {
    assert.deepEqual([...TEACHER_FILTERS], ["pending_approval", "approved", "rejected", "all"]);
    assert.equal(listApiPath({ filter: "approved", page: 2 }), "/admin/teachers?status=approved&page=2&pageSize=20");
    assert.equal(listApiPath({ filter: "rejected", page: 1 }), "/admin/teachers?status=rejected&page=1&pageSize=20");
    assert.equal(listApiPath({ filter: "all", page: 3 }), "/admin/teachers?page=3&pageSize=20");
    for (const filter of TEACHER_FILTERS) assert.deepEqual(parseListParams(params(`status=${filter}`)).filter, filter);
  });

  it("(7) pagination keeps the filter; changing the filter resets to page 1; defaults stay out of the URL", () => {
    assert.equal(pageHref({ filter: "approved", page: 2 }), "/admin/teachers?status=approved&page=2");
    assert.equal(pageHref({ filter: "pending_approval", page: 3 }), "/admin/teachers?page=3");
    assert.equal(pageHref({ filter: "pending_approval", page: 1 }), "/admin/teachers");
    assert.equal(filterHref("rejected"), "/admin/teachers?status=rejected");
    assert.equal(filterHref("pending_approval"), "/admin/teachers");
    assert.equal(listSearch({ filter: "all", page: 1 }), "?status=all");
  });

  it("anything unexpected in the URL falls back to the defaults (never an unbounded or invalid request)", () => {
    for (const query of ["status=suspended", "status=pending_verification", "status=APPROVED", "status=", "status=%3Cscript%3E"]) {
      assert.equal(parseListParams(params(query)).filter, "pending_approval", query);
    }
    for (const query of ["page=0", "page=-1", "page=1.5", "page=abc", "page=01", "page=1001", "page=99999", "page="]) {
      assert.equal(parseListParams(params(query)).page, 1, query);
    }
    assert.equal(parseListParams(params("page=1000")).page, 1000);
    assert.equal(PAGE_SIZE, 20);
  });
});

describe("details links (scenario 10, 24)", () => {
  it("only a 24-hex id is requested; anything else is 'not found' without a request", () => {
    assert.equal(isTeacherId(ID), true);
    assert.equal(isTeacherId(ID.toUpperCase()), true);
    for (const bad of ["", "123", "zzzzzzzzzzzzzzzzzzzzzzzz", `${ID}0`, "../admin", "%24where"]) assert.equal(isTeacherId(bad), false, bad);
  });

  it("the details link remembers the list view, and 'back' can only ever lead to a list URL", () => {
    assert.equal(detailsHref(ID, { filter: "pending_approval", page: 1 }), `/admin/teachers/details?id=${ID}`);
    const href = detailsHref(ID, { filter: "approved", page: 2 });
    assert.equal(href, `/admin/teachers/details?id=${ID}&from=status%3Dapproved%26page%3D2`);
    assert.equal(new URL(href, "http://x").searchParams.get("id"), ID);
    const from = new URL(href, "http://x").searchParams.get("from");
    assert.equal(backToListHref(from), "/admin/teachers?status=approved&page=2");
    assert.equal(backToListHref(null), "/admin/teachers");
    for (const crafted of ["//evil.example", "https://evil.example", "status=x&page=-4", "javascript:alert(1)"]) {
      assert.match(backToListHref(crafted), /^\/admin\/teachers(\?|$)/, crafted);
    }
  });
});

describe("decisions (scenarios 11, 16, 17)", () => {
  it("(11) actions are offered only for pending teachers whose profile exists", () => {
    const profile = { subjects: ["الرياضيات"], gradeLevels: ["grade_10" as const], yearsOfExperience: 3, bio: "نبذة" };
    assert.equal(canDecide({ status: "pending_approval", teacherProfile: profile }), true);
    assert.equal(canDecide({ status: "pending_approval", teacherProfile: null }), false);
    for (const status of ["approved", "rejected", "suspended", "pending_verification"] as const) {
      assert.equal(canDecide({ status, teacherProfile: profile }), false, status);
    }
  });

  it("(16) the reason is optional: an empty or blank field means 'no reason' (nothing invented)", () => {
    assert.deepEqual(checkReason(""), { ok: true, reason: null });
    assert.deepEqual(checkReason("   \n\t  "), { ok: true, reason: null });
    assert.deepEqual(checkReason("  البيانات غير مكتملة\r\nيرجى التواصل  "), { ok: true, reason: "البيانات غير مكتملة\nيرجى التواصل" });
  });

  it("(17) the 500-character limit is enforced as the API counts it (characters, after trimming)", () => {
    assert.equal(REASON_MAX_LENGTH, 500);
    assert.deepEqual(checkReason("س".repeat(500)), { ok: true, reason: "س".repeat(500) });
    assert.deepEqual(checkReason("س".repeat(501)), { ok: false, code: "too_long" });
    assert.deepEqual(checkReason(`  ${"س".repeat(500)}  `).ok, true);
    assert.equal(reasonLength("  سبب  "), 3);
  });

  it("the reason must be Arabic plain text, as the API requires", () => {
    assert.deepEqual(checkReason("Incomplete data"), { ok: false, code: "invalid_format" });
    assert.deepEqual(checkReason("12345"), { ok: false, code: "invalid_format" });
    assert.deepEqual(checkReason(`سبب${String.fromCharCode(0)}ناقص`), { ok: false, code: "invalid_format" });
    assert.deepEqual(checkReason(`سبب${String.fromCharCode(9)}ناقص`), { ok: false, code: "invalid_format" });
    assert.equal(checkReason("السبب: Data incomplete").ok, true);
    for (const code of ["too_long", "invalid_format", "too_short"] as const) assert.match(fieldMessage("reason", code), ARABIC);
  });
});

describe("errors and concurrency (scenarios 21–26)", () => {
  it("(21) 409 TEACHER_STATUS_CONFLICT → reload from the server; profile missing and 404 too", () => {
    assert.equal(classifyFailure({ code: "TEACHER_STATUS_CONFLICT" }), "conflict");
    assert.equal(classifyFailure({ code: "TEACHER_PROFILE_MISSING" }), "profile_missing");
    assert.equal(classifyFailure({ code: "NOT_FOUND" }), "not_found");
    for (const kind of ["conflict", "profile_missing", "not_found"] as const) assert.equal(reloadsAfter(kind), true);
    for (const kind of ["network", "generic", "forbidden", "validation", "session"] as const) assert.equal(reloadsAfter(kind), false);
  });

  it("(22, 23) 401 and blocked accounts go to the auth provider; 403 FORBIDDEN is shown, not retried", () => {
    for (const code of ["UNAUTHENTICATED", "SESSION_EXPIRED", "ACCOUNT_REJECTED", "ACCOUNT_SUSPENDED", "ACCOUNT_NOT_APPROVED"] as const) {
      assert.equal(classifyFailure({ code }), "session", code);
    }
    assert.equal(classifyFailure({ code: "FORBIDDEN" }), "forbidden");
    assert.equal(offersRetry("forbidden"), false);
  });

  it("(25) a network failure or a server error of a LOAD offers retry; nothing is retried automatically", () => {
    assert.equal(classifyFailure({ code: "NETWORK_ERROR" }), "network");
    assert.equal(classifyFailure({ code: "INTERNAL_SERVER_ERROR" }), "generic");
    assert.equal(classifyFailure({ code: "RATE_LIMITED" }), "rate_limited"); // its own kind since S2-UNIFIED-06
    assert.equal(offersRetry("network"), true);
    assert.equal(offersRetry("generic"), true);
    assert.equal(offersRetry("conflict"), false);
  });

  it("(26) the two new API error codes are known to the client and have Arabic texts", () => {
    for (const code of ["TEACHER_STATUS_CONFLICT", "TEACHER_PROFILE_MISSING"] as const) {
      assert.ok((API_ERROR_CODES as readonly string[]).includes(code), code);
      assert.match(API_ERROR_MESSAGES[code], ARABIC, code);
      assert.doesNotMatch(API_ERROR_MESSAGES[code], LATIN_WORD, code);
    }
    assert.equal(API_ERROR_MESSAGES.TEACHER_STATUS_CONFLICT, "تم اتخاذ قرار بشأن هذا المعلم مسبقًا.");
    assert.ok(API_ERROR_CODES.includes("INTERNAL_SERVER_ERROR")); // the fallback for unknown codes is still there
  });
});

describe("access to the admin area (scenarios 1, 27–29) — the guard only decides what to show", () => {
  const admin = { status: "authenticated" as const, user: { role: "admin" as const, status: "approved" as const } };
  const paths = ["/admin", "/admin/teachers", `/admin/teachers/details?id=${ID}`, "/admin/teachers?status=approved"];

  it("(1) every admin page requires the admin role and renders for an admin", () => {
    for (const path of paths) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "admin", status: "approved" }, path);
      assert.deepEqual(decideAccess(admin, path), { action: "render" }, path);
    }
  });

  it("(27, 28) a teacher (approved or pending) and a student are sent to their own home", () => {
    for (const path of paths) {
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "teacher", status: "approved" } }, path), { action: "redirect", to: "/teacher" });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "teacher", status: "pending_approval" } }, path), { action: "redirect", to: "/teacher/pending-approval" });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "student", status: "approved" } }, path), { action: "redirect", to: "/student" });
    }
  });

  it("(29) signed out (logout) or expired → the login page, with the way back", () => {
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null, reason: "logged_out" }, "/admin/teachers"), { action: "redirect", to: "/login?next=%2Fadmin%2Fteachers" });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null, reason: "expired" }, "/admin/teachers"), {
      action: "redirect",
      to: "/login?reason=session_expired&next=%2Fadmin%2Fteachers",
    });
    assert.deepEqual(decideAccess({ status: "loading", user: null }, "/admin/teachers"), { action: "wait" });
  });
});

describe("(30) Arabic only", () => {
  function strings(value: unknown, path: string): Array<[string, string]> {
    if (typeof value === "string") return [[path, value]];
    if (typeof value === "function") return strings((value as (a: unknown, b: unknown) => unknown)("أحمد", 7), `${path}()`);
    if (typeof value === "object" && value !== null) return Object.entries(value).flatMap(([key, inner]) => strings(inner, `${path}.${key}`));
    return [];
  }
  const all = [...strings(ADMIN_COPY, "ADMIN_COPY"), ...strings(FILTER_LABELS, "FILTER_LABELS"), ...strings(TEACHER_STATUS_LABELS, "STATUS")];

  it("every admin string is Arabic and contains no Latin word", () => {
    assert.ok(all.length > 80, `only ${all.length} strings`);
    for (const [path, text] of all) {
      assert.match(text, ARABIC, path);
      assert.doesNotMatch(text, LATIN_WORD, path);
    }
  });

  it("the required labels are exactly the agreed Arabic texts", () => {
    assert.deepEqual(FILTER_LABELS, { pending_approval: "قيد المراجعة", approved: "معتمد", rejected: "مرفوض", all: "الكل" });
    assert.equal(ADMIN_COPY.nav.teachers, "إدارة المعلمين");
    assert.equal(ADMIN_COPY.approve.button, "اعتماد المعلم");
    assert.equal(ADMIN_COPY.approve.title, "هل أنت متأكد من اعتماد هذا المعلم؟");
    assert.equal(ADMIN_COPY.approve.success, "تم اعتماد المعلم بنجاح");
    assert.equal(ADMIN_COPY.reject.button, "رفض الطلب");
    assert.equal(ADMIN_COPY.reject.reasonHint, "سيتمكن المعلم من رؤية سبب الرفض.");
    assert.equal(ADMIN_COPY.reject.success, "تم رفض طلب المعلم");
  });

  it("dates are Arabic, Gregorian, with Western digits", () => {
    const date = formatDate("2026-11-10T09:15:00.000Z");
    assert.match(date, ARABIC);
    assert.match(date, /2026/);
    assert.match(formatDateTime("2026-11-10T09:15:00.000Z"), /2026/);
  });
});

describe("(S2-UNIFIED-07) decision notifications — what the admin is told", () => {
  it("both dialogs share one honest note: local outbox in development, no real delivery, a failure does not change the decision", () => {
    const note = ADMIN_COPY.notification.note;
    assert.match(note, /صندوق البريد المحلي/);
    assert.match(note, /لا يُرسل إلى بريده الإلكتروني الحقيقي/);
    assert.match(note, /تعذّر الإشعار لا يغيّر القرار/);
    assert.match(note, ARABIC);
    assert.doesNotMatch(note, LATIN_WORD);
  });

  it("no text claims an email was delivered, and the old 'no email' text is gone", () => {
    const everything = JSON.stringify(ADMIN_COPY);
    assert.doesNotMatch(everything, /تم إرسال البريد|وصل البريد|أُرسل إشعار|تم إرسال إشعار/);
    assert.doesNotMatch(everything, /لن يُرسل بريد إلكتروني إلى المعلم حاليًا/);
    assert.equal("noEmail" in ADMIN_COPY.reject, false);
  });

  it("the success messages are unchanged", () => {
    assert.equal(ADMIN_COPY.approve.success, "تم اعتماد المعلم بنجاح");
    assert.equal(ADMIN_COPY.reject.success, "تم رفض طلب المعلم");
  });
});

describe("(S2-UNIFIED-06) admin rate limit — 429 RATE_LIMITED", () => {
  it("is its own failure kind: a load offers a manual retry, a decision is never reloaded or retried automatically", () => {
    assert.equal(classifyFailure({ code: "RATE_LIMITED" }), "rate_limited");
    assert.equal(offersRetry("rate_limited"), true); // a button the admin presses, never a loop
    assert.equal(reloadsAfter("rate_limited"), false);
  });

  it("reads retryAfterSeconds only when it is a sane whole number of seconds", () => {
    assert.equal(retryAfterOf({ details: { retryAfterSeconds: 42 } }), 42);
    for (const bad of [0, -5, 1.5, 3601, "42", null, Number.NaN]) assert.equal(retryAfterOf({ details: { retryAfterSeconds: bad } }), null, String(bad));
    assert.equal(retryAfterOf({ details: undefined }), null);
    assert.equal(retryAfterOf({}), null);
  });

  it("(25) the Arabic message: the agreed sentence, with the wait when it is known", () => {
    assert.equal(ADMIN_COPY.errors.rateLimited(null), "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد قليل.");
    assert.equal(ADMIN_COPY.errors.rateLimited(30), "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد 30 ثانية.");
    for (const text of [ADMIN_COPY.errors.rateLimited(null), ADMIN_COPY.errors.rateLimited(9)]) {
      assert.match(text, ARABIC);
      assert.doesNotMatch(text, LATIN_WORD);
    }
  });
});

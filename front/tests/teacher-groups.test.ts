import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { API_ERROR_MESSAGES } from "../src/features/auth/messages.ts";
import { decideAccess, requirementFor } from "../src/features/auth/navigation.ts";
import { API_ERROR_CODES } from "../src/features/auth/types.ts";
import { GROUPS_COPY } from "../src/features/groups/copy.ts";
import {
  GROUP_PAGE_SIZE,
  GROUP_ROUTES,
  checkGroupForm,
  classifyGroupFailure,
  detailsHref,
  formatGroupCode,
  formatGroupDate,
  groupDescriptionLength,
  groupNameLength,
  isAmbiguousCreateFailure,
  isGroupId,
  listApiPath,
  listHref,
  offersRetry,
  parsePage,
  retryAfterOf,
} from "../src/features/groups/groups.ts";

/** S3-UNIFIED-02 — the pure decisions behind the teacher groups screens (no React, no network). */

const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{2,}/;
const ID = "6745a1c2e4b0f3a1d2c3b4a5";
const params = (q: string) => new URLSearchParams(q);

describe("routes and pagination (2, 5)", () => {
  it("one bounded page of 20 per request; the page lives in the URL and defaults to 1", () => {
    assert.equal(GROUP_PAGE_SIZE, 20);
    assert.equal(listApiPath(1), "/teacher/groups?page=1&pageSize=20");
    assert.equal(listApiPath(3), "/teacher/groups?page=3&pageSize=20");
    assert.equal(parsePage(params("")), 1);
    assert.equal(parsePage(params("page=4")), 4);
    for (const bad of ["page=0", "page=-1", "page=1.5", "page=abc", "page=01", "page=1001", "page="]) assert.equal(parsePage(params(bad)), 1, bad);
    assert.equal(listHref(1), "/teacher/groups");
    assert.equal(listHref(2), "/teacher/groups?page=2");
  });

  it("(6, 27) details use a static route with the id in the query; only 24-hex ids are requested", () => {
    assert.equal(detailsHref(ID), `/teacher/groups/details?id=${ID}`);
    assert.equal(isGroupId(ID), true);
    for (const bad of ["", "123", "../admin", `${ID}0`, "zzzzzzzzzzzzzzzzzzzzzzzz"]) assert.equal(isGroupId(bad), false, bad);
    assert.equal(GROUP_ROUTES.create, "/teacher/groups/new");
  });

  it("(15) codes are displayed as XXXX-XXXX (display only)", () => {
    assert.equal(formatGroupCode("K7M3QX9P"), "K7M3-QX9P");
    assert.equal(formatGroupCode("SHORT"), "SHORT");
  });
});

describe("the create form (8, 9, 10)", () => {
  it("(8) the name follows the server: trimmed, collapsed, 3–80 characters, no control characters", () => {
    assert.deepEqual(checkGroupForm("", ""), { ok: false, errors: { name: "required" } });
    assert.deepEqual(checkGroupForm("   ", ""), { ok: false, errors: { name: "required" } });
    assert.deepEqual(checkGroupForm("أب", ""), { ok: false, errors: { name: "too_short" } });
    assert.deepEqual(checkGroupForm("س".repeat(81), ""), { ok: false, errors: { name: "too_long" } });
    assert.deepEqual(checkGroupForm(`مجموعة${String.fromCharCode(7)}`, ""), { ok: false, errors: { name: "invalid_format" } });
    assert.equal(checkGroupForm("س".repeat(80), "").ok, true);
    assert.equal(groupNameLength("  الرياضيات   العاشر "), "الرياضيات العاشر".length);
  });

  it("(9) the description is optional, ≤ 500 characters, no control characters except a line feed", () => {
    assert.deepEqual(checkGroupForm("مجموعة", "س".repeat(501)), { ok: false, errors: { description: "too_long" } });
    assert.deepEqual(checkGroupForm("مجموعة", `وصف${String.fromCharCode(0)}`), { ok: false, errors: { description: "invalid_format" } });
    assert.equal(checkGroupForm("مجموعة", "سطر\nسطر").ok, true);
    assert.equal(groupDescriptionLength("  وصف  "), 3);
  });

  it("(10) the body carries the name and, only when not blank, the description — never an owner, a code, a role or a status", () => {
    assert.deepEqual(checkGroupForm("  رياضيات   العاشر ", "   "), { ok: true, body: { name: "رياضيات العاشر" } });
    assert.deepEqual(checkGroupForm("رياضيات", " وصف\r\nثانٍ "), { ok: true, body: { name: "رياضيات", description: "وصف\nثانٍ" } });
    const check = checkGroupForm("رياضيات", "وصف");
    assert.ok(check.ok);
    assert.deepEqual(Object.keys(check.body).sort(), ["description", "name"]);
  });
});

describe("errors (11, 13, 14, 18–22)", () => {
  it("maps every relevant code to its kind", () => {
    assert.equal(classifyGroupFailure({ code: "NOT_FOUND" }), "not_found");
    assert.equal(classifyGroupFailure({ code: "VALIDATION_ERROR" }), "validation");
    for (const code of ["UNAUTHENTICATED", "SESSION_EXPIRED", "ACCOUNT_REJECTED", "ACCOUNT_SUSPENDED", "ACCOUNT_NOT_APPROVED"] as const) assert.equal(classifyGroupFailure({ code }), "session", code);
    assert.equal(classifyGroupFailure({ code: "FORBIDDEN" }), "forbidden");
    assert.equal(classifyGroupFailure({ code: "RATE_LIMITED" }), "rate_limited");
    assert.equal(classifyGroupFailure({ code: "SERVICE_UNAVAILABLE" }), "unavailable");
    assert.equal(classifyGroupFailure({ code: "TEACHER_PROFILE_MISSING" }), "profile_missing");
    assert.equal(classifyGroupFailure({ code: "NETWORK_ERROR" }), "network");
    assert.equal(classifyGroupFailure({ code: "INTERNAL_SERVER_ERROR" }), "generic");
  });

  it("(13, 14) a create that fails on the network or the server is AMBIGUOUS: check the list first, never resubmit by itself", () => {
    assert.equal(isAmbiguousCreateFailure("network"), true);
    assert.equal(isAmbiguousCreateFailure("generic"), true);
    for (const kind of ["validation", "unavailable", "rate_limited", "forbidden", "session", "not_found", "profile_missing"] as const) assert.equal(isAmbiguousCreateFailure(kind), false, kind);
    assert.match(GROUPS_COPY.form.ambiguous, /راجع قائمة مجموعاتك/);
  });

  it("reads offer a manual retry for network/server/rate limit only", () => {
    for (const kind of ["network", "generic", "rate_limited"] as const) assert.equal(offersRetry(kind), true);
    for (const kind of ["not_found", "forbidden", "unavailable", "session"] as const) assert.equal(offersRetry(kind), false);
    assert.equal(retryAfterOf({ details: { retryAfterSeconds: 30 } }), 30);
    assert.equal(retryAfterOf({ details: { retryAfterSeconds: 0 } }), null);
  });

  it("(22) SERVICE_UNAVAILABLE is a known client code with Arabic texts (generic and groups-specific)", () => {
    assert.ok((API_ERROR_CODES as readonly string[]).includes("SERVICE_UNAVAILABLE"));
    assert.match(API_ERROR_MESSAGES.SERVICE_UNAVAILABLE, ARABIC);
    assert.equal(GROUPS_COPY.errors.unavailable, "خدمة المجموعات غير متاحة مؤقتًا. يرجى المحاولة لاحقًا.");
    assert.doesNotMatch(GROUPS_COPY.errors.unavailable, /index|mongo|npm|ensure/i);
  });
});

describe("access (1, 23–26) — the guard only decides what to show; the API decides", () => {
  const paths = ["/teacher/groups", "/teacher/groups/new", `/teacher/groups/details?id=${ID}`];
  it("every groups page requires an APPROVED teacher", () => {
    for (const path of paths) {
      assert.deepEqual(requirementFor(path), { kind: "role", role: "teacher", status: "approved" }, path);
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "teacher", status: "approved" } }, path), { action: "render" }, path);
    }
  });
  it("pending teacher → pending screen; admin → /admin; student → /student; anonymous → login with next", () => {
    for (const path of paths) {
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "teacher", status: "pending_approval" } }, path), { action: "redirect", to: "/teacher/pending-approval" });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "admin", status: "approved" } }, path), { action: "redirect", to: "/admin" });
      assert.deepEqual(decideAccess({ status: "authenticated", user: { role: "student", status: "approved" } }, path), { action: "redirect", to: "/student" });
      assert.equal((decideAccess({ status: "unauthenticated", user: null, reason: "logged_out" }, path) as { to: string }).to.startsWith("/login?next="), true);
    }
  });
});

describe("(28) Arabic only", () => {
  function strings(value: unknown, path: string): Array<[string, string]> {
    if (typeof value === "string") return [[path, value]];
    if (typeof value === "function") return strings((value as (a: unknown, b: unknown) => unknown)(7, 9), `${path}()`);
    if (typeof value === "object" && value !== null) return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
    return [];
  }
  const all = strings(GROUPS_COPY, "GROUPS_COPY");
  it("every string is Arabic, without a Latin word", () => {
    assert.ok(all.length > 60, `only ${all.length}`);
    for (const [path, text] of all) {
      assert.match(text, ARABIC, path);
      assert.doesNotMatch(text, LATIN_WORD, path);
    }
  });
  it("the agreed labels", () => {
    assert.equal(GROUPS_COPY.list.title, "مجموعاتي التعليمية");
    assert.equal(GROUPS_COPY.list.empty, "لم تنشئ أي مجموعة تعليمية بعد.");
    assert.equal(GROUPS_COPY.list.create, "إنشاء مجموعة");
    assert.equal(GROUPS_COPY.home.manage, "إدارة مجموعاتي");
    assert.equal(GROUPS_COPY.home.create, "إنشاء مجموعة جديدة");
    assert.equal(GROUPS_COPY.details.copy, "نسخ رمز الانضمام");
    assert.equal(GROUPS_COPY.details.copied, "تم نسخ رمز الانضمام");
    assert.equal(GROUPS_COPY.details.created, "تم إنشاء المجموعة بنجاح");
  });
  it("dates are Arabic, Gregorian, Western digits", () => {
    assert.match(formatGroupDate("2026-11-12T09:15:00.000Z"), /2026/);
    assert.match(formatGroupDate("2026-11-12T09:15:00.000Z"), ARABIC);
  });
});

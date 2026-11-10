import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  afterLogin,
  decideAccess,
  homeFor,
  homeOrLanding,
  loginUrl,
  requirementFor,
  safeNextPath,
  sessionExpiredUrl,
  type AccessState,
} from "../src/features/auth/navigation.ts";

const authed = (role: "admin" | "teacher" | "student", status: "approved" | "pending_approval"): AccessState => ({
  status: "authenticated",
  user: { role, status },
});
const loading: AccessState = { status: "loading", user: null };
const guest: AccessState = { status: "unauthenticated", user: null };

describe("requirementFor — the route table of §7.4", () => {
  it("classifies every contract route", () => {
    assert.deepEqual(requirementFor("/"), { kind: "public" });
    assert.deepEqual(requirementFor("/login"), { kind: "guest" });
    assert.deepEqual(requirementFor("/register/teacher"), { kind: "guest" });
    assert.deepEqual(requirementFor("/register/teacher/check-email"), { kind: "public" });
    assert.deepEqual(requirementFor("/verify-email"), { kind: "public" });
    assert.deepEqual(requirementFor("/teacher/pending-approval"), { kind: "role", role: "teacher", status: "pending_approval" });
    assert.deepEqual(requirementFor("/teacher"), { kind: "role", role: "teacher", status: "approved" });
    assert.deepEqual(requirementFor("/teacher/groups/1"), { kind: "role", role: "teacher", status: "approved" });
    assert.deepEqual(requirementFor("/admin"), { kind: "role", role: "admin", status: "approved" });
    assert.deepEqual(requirementFor("/student"), { kind: "role", role: "student", status: "approved" });
  });

  it("ignores query, hash and trailing slash, and matches whole segments only", () => {
    assert.deepEqual(requirementFor("/teacher/?a=1#x"), { kind: "role", role: "teacher", status: "approved" });
    assert.equal(requirementFor("/teachers"), null);
    assert.equal(requirementFor("/administrator"), null);
    assert.equal(requirementFor("/studentx"), null);
    assert.equal(requirementFor("/something-else"), null);
  });
});

describe("homeFor", () => {
  it("maps the defined role/status pairs", () => {
    assert.equal(homeFor({ role: "teacher", status: "approved" }), "/teacher");
    assert.equal(homeFor({ role: "teacher", status: "pending_approval" }), "/teacher/pending-approval");
    assert.equal(homeFor({ role: "admin", status: "approved" }), "/admin");
    assert.equal(homeFor({ role: "student", status: "approved" }), "/student");
  });

  it("returns null for pairs the contract does not define, and homeOrLanding falls back to /", () => {
    assert.equal(homeFor({ role: "student", status: "pending_approval" }), null);
    assert.equal(homeFor({ role: "teacher", status: "suspended" }), null);
    assert.equal(homeOrLanding({ role: "student", status: "pending_approval" }), "/");
  });
});

describe("decideAccess — expired sessions", () => {
  it("sends an expired session to /login with the session_expired notice and the path to come back to", () => {
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null, reason: "expired" }, "/teacher"), {
      action: "redirect",
      to: "/login?reason=session_expired&next=%2Fteacher",
    });
  });

  it("a plain anonymous visitor or a logged-out user gets no expiry notice", () => {
    assert.deepEqual(decideAccess(guest, "/teacher"), { action: "redirect", to: "/login?next=%2Fteacher" });
    assert.deepEqual(decideAccess({ status: "unauthenticated", user: null, reason: "logged_out" }, "/admin"), {
      action: "redirect",
      to: "/login?next=%2Fadmin",
    });
  });
});

describe("decideAccess — the guards of §7.4", () => {
  it("public and unknown routes always render, even while loading", () => {
    for (const path of ["/", "/verify-email", "/register/teacher/check-email", "/unknown"]) {
      assert.deepEqual(decideAccess(loading, path), { action: "render" });
      assert.deepEqual(decideAccess(guest, path), { action: "render" });
      assert.deepEqual(decideAccess(authed("teacher", "approved"), path), { action: "render" });
    }
  });

  it("waits for the first GET /auth/me before deciding on guarded routes", () => {
    for (const path of ["/login", "/teacher", "/admin", "/student", "/teacher/pending-approval"]) {
      assert.deepEqual(decideAccess(loading, path), { action: "wait" });
    }
  });

  it("not authenticated, protected route → /login?next=<path>", () => {
    assert.deepEqual(decideAccess(guest, "/teacher"), { action: "redirect", to: "/login?next=%2Fteacher" });
    assert.deepEqual(decideAccess(guest, "/admin/"), { action: "redirect", to: "/login?next=%2Fadmin" });
    assert.deepEqual(decideAccess(guest, "/teacher/pending-approval"), { action: "redirect", to: "/login?next=%2Fteacher%2Fpending-approval" });
  });

  it("guests may open login and registration", () => {
    assert.deepEqual(decideAccess(guest, "/login"), { action: "render" });
    assert.deepEqual(decideAccess(guest, "/register/teacher"), { action: "render" });
  });

  it("signed-in users are sent home from login and registration", () => {
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/login"), { action: "redirect", to: "/teacher" });
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/register/teacher"), { action: "redirect", to: "/teacher/pending-approval" });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/login"), { action: "redirect", to: "/admin" });
  });

  it("a pending teacher on /teacher/* goes to the pending screen", () => {
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/teacher"), { action: "redirect", to: "/teacher/pending-approval" });
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/teacher/groups"), { action: "redirect", to: "/teacher/pending-approval" });
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/teacher/pending-approval"), { action: "render" });
  });

  it("an approved teacher on the pending screen goes to /teacher", () => {
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/teacher/pending-approval"), { action: "redirect", to: "/teacher" });
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/teacher"), { action: "render" });
  });

  it("a user of another role is sent to their own home", () => {
    assert.deepEqual(decideAccess(authed("student", "approved"), "/teacher"), { action: "redirect", to: "/student" });
    assert.deepEqual(decideAccess(authed("student", "approved"), "/admin"), { action: "redirect", to: "/student" });
    assert.deepEqual(decideAccess(authed("admin", "approved"), "/teacher"), { action: "redirect", to: "/admin" });
    assert.deepEqual(decideAccess(authed("teacher", "approved"), "/admin"), { action: "redirect", to: "/teacher" });
    assert.deepEqual(decideAccess(authed("teacher", "pending_approval"), "/student"), { action: "redirect", to: "/teacher/pending-approval" });
  });

  it("never redirects to the page it is already on (no loops for undefined role/status pairs)", () => {
    // A student that is pending has no defined home → landing page, which is public, so no loop.
    assert.deepEqual(decideAccess(authed("student", "pending_approval"), "/student"), { action: "redirect", to: "/" });
    assert.deepEqual(decideAccess(authed("student", "pending_approval"), "/"), { action: "render" });
  });
});

describe("safeNextPath", () => {
  it("keeps a same-origin relative path", () => {
    assert.equal(safeNextPath("/teacher"), "/teacher");
    assert.equal(safeNextPath("/teacher/groups?tab=1"), "/teacher/groups?tab=1");
    assert.equal(safeNextPath("/teacher#frag"), "/teacher");
  });

  it("rejects everything that could leave the site or break out", () => {
    for (const bad of [
      "//evil.example", "///evil.example", "/\\evil.example", "\\\\evil.example", "http://evil.example", "https://evil.example/x",
      "javascript:alert(1)", "data:text/html,x", "evil.example", "", "teacher", " /teacher", "/te\nacher", "/te\u0000acher", "/\u007Fx",
      "/" + "a".repeat(2100),
    ]) {
      assert.equal(safeNextPath(bad), null, JSON.stringify(bad.slice(0, 40)));
    }
    assert.equal(safeNextPath(null), null);
    assert.equal(safeNextPath(undefined), null);
  });

  it("does not let an encoded double slash through", () => {
    // Parsed against our own origin it stays a path on that origin; it can never become another host.
    const result = safeNextPath("/%2F%2Fevil.example");
    assert.ok(result === null || result.startsWith("/"), String(result));
    assert.ok(result === null || !result.startsWith("//"));
  });
});

describe("afterLogin", () => {
  it("goes to the user's home by default", () => {
    assert.equal(afterLogin({ role: "teacher", status: "approved" }, null), "/teacher");
    assert.equal(afterLogin({ role: "teacher", status: "pending_approval" }, null), "/teacher/pending-approval");
    assert.equal(afterLogin({ role: "admin", status: "approved" }, undefined), "/admin");
    assert.equal(afterLogin({ role: "student", status: "approved" }, ""), "/student");
  });

  it("honours `next` only when it is a protected page the user may see", () => {
    assert.equal(afterLogin({ role: "teacher", status: "approved" }, "/teacher/groups"), "/teacher/groups");
    assert.equal(afterLogin({ role: "teacher", status: "pending_approval" }, "/teacher/pending-approval"), "/teacher/pending-approval");
  });

  it("ignores `next` for pages the user may not see, public pages, guest pages and unsafe values", () => {
    const teacher = { role: "teacher", status: "approved" } as const;
    assert.equal(afterLogin(teacher, "/admin"), "/teacher");
    assert.equal(afterLogin({ role: "teacher", status: "pending_approval" }, "/teacher"), "/teacher/pending-approval");
    assert.equal(afterLogin(teacher, "/login"), "/teacher");
    assert.equal(afterLogin(teacher, "/"), "/teacher");
    assert.equal(afterLogin(teacher, "//evil.example"), "/teacher");
    assert.equal(afterLogin(teacher, "https://evil.example"), "/teacher");
    assert.equal(afterLogin(teacher, "/unknown-page"), "/teacher");
  });
});

describe("URLs", () => {
  it("loginUrl", () => {
    assert.equal(loginUrl(), "/login");
    assert.equal(loginUrl("/teacher/x?y=1"), "/login?next=%2Fteacher%2Fx%3Fy%3D1");
  });

  it("sessionExpiredUrl adds next only for a protected page (§7.6)", () => {
    assert.equal(sessionExpiredUrl("/teacher"), "/login?reason=session_expired&next=%2Fteacher");
    assert.equal(sessionExpiredUrl("/teacher/pending-approval"), "/login?reason=session_expired&next=%2Fteacher%2Fpending-approval");
    assert.equal(sessionExpiredUrl("/"), "/login?reason=session_expired");
    assert.equal(sessionExpiredUrl("/verify-email"), "/login?reason=session_expired");
  });
});

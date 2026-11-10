import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { authReducer, initialAuthStore, type AuthStore } from "../src/features/auth/auth-state.ts";
import type { AuthUser } from "../src/features/auth/types.ts";

const user = (status: AuthUser["status"] = "approved", role: AuthUser["role"] = "teacher"): AuthUser => ({
  id: "1",
  fullName: "أحمد محمود علي",
  email: "ahmed@example.com",
  phone: "+201012345678",
  role,
  status,
  emailVerified: true,
  createdAt: "2026-11-09T18:10:01.269Z",
  lastLoginAt: null,
});

describe("authReducer", () => {
  it("starts in `loading` with nothing else set", () => {
    assert.deepEqual(initialAuthStore, { state: { status: "loading", user: null }, connectionError: false, blockedNotice: null });
  });

  it("a 200 from /auth/me authenticates the user", () => {
    const next = authReducer(initialAuthStore, { type: "me/success", user: user() });
    assert.equal(next.state.status, "authenticated");
    assert.equal(next.state.user?.email, "ahmed@example.com");
  });

  it("401 → unauthenticated; `expired` only for SESSION_EXPIRED", () => {
    assert.deepEqual(authReducer(initialAuthStore, { type: "me/unauthenticated", expired: false }).state, { status: "unauthenticated", user: null });
    assert.deepEqual(authReducer(initialAuthStore, { type: "me/unauthenticated", expired: true }).state, { status: "unauthenticated", user: null, reason: "expired" });
  });

  it("403 REJECTED/SUSPENDED → unauthenticated with a notice that carries the reason", () => {
    const next = authReducer(initialAuthStore, { type: "me/blocked", notice: { status: "rejected", reason: "لم نتمكن من التحقق" } });
    assert.equal(next.state.status, "unauthenticated");
    assert.deepEqual(next.blockedNotice, { status: "rejected", reason: "لم نتمكن من التحقق" });
  });

  it("a failed FIRST answer is a connection error, and the user is treated as signed out", () => {
    const next = authReducer(initialAuthStore, { type: "me/connection-error" });
    assert.equal(next.connectionError, true);
    assert.equal(next.state.status, "unauthenticated");
  });

  it("a connection error later on never signs a user out", () => {
    const signedIn: AuthStore = authReducer(initialAuthStore, { type: "me/success", user: user() });
    assert.equal(authReducer(signedIn, { type: "me/connection-error" }), signedIn);
  });

  it("a successful answer clears an earlier connection error", () => {
    const failed = authReducer(initialAuthStore, { type: "me/connection-error" });
    const ok = authReducer(failed, { type: "me/success", user: user("pending_approval") });
    assert.equal(ok.connectionError, false);
    assert.equal(ok.state.user?.status, "pending_approval");
  });

  it("login success authenticates and clears any blocked notice", () => {
    const blocked = authReducer(initialAuthStore, { type: "me/blocked", notice: { status: "suspended", reason: null } });
    const next = authReducer(blocked, { type: "login/success", user: user() });
    assert.equal(next.state.status, "authenticated");
    assert.equal(next.blockedNotice, null);
  });

  it("logout and session expiry leave no user behind and record the reason", () => {
    const signedIn = authReducer(initialAuthStore, { type: "me/success", user: user() });
    assert.deepEqual(authReducer(signedIn, { type: "logout" }).state, { status: "unauthenticated", user: null, reason: "logged_out" });
    assert.deepEqual(authReducer(signedIn, { type: "session/expired" }).state, { status: "unauthenticated", user: null, reason: "expired" });
  });

  it("notice/clear removes only the notice (and returns the same object when there is none)", () => {
    const blocked = authReducer(initialAuthStore, { type: "me/blocked", notice: { status: "rejected", reason: null } });
    assert.equal(authReducer(blocked, { type: "notice/clear" }).blockedNotice, null);
    assert.equal(authReducer(initialAuthStore, { type: "notice/clear" }), initialAuthStore);
  });

  it("never keeps a password or a token anywhere in the store", () => {
    const next = authReducer(initialAuthStore, { type: "me/success", user: user() });
    assert.doesNotMatch(JSON.stringify(next), /password|token|passwordHash/i);
  });
});

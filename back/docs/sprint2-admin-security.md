# Sprint 2 — Admin security controls (S2-UNIFIED-06)

_Scope: OD-09b (admin password policy, MFA, last-admin protection) and OD-05 (rate limits) for the admin area. Contracts: Sprint 1 Auth v0.4 (frozen), Sprint 2 teacher approval (decision TA-D-12 added)._

Labels: **IMPLEMENTED** (code exists) · **TESTED** (automated evidence) · **DOCUMENTED** (decision only) · **DEFERRED** (not built, planned) · **PRODUCTION BLOCKER** (must exist before any deployment).

## 1. Existing architecture (audited, unchanged)

| Control | Where | State |
| --- | --- | --- |
| Opaque MongoDB sessions, HttpOnly + SameSite=Lax cookie, idle/absolute expiry, revocation | `session.service.ts`, `cookies.ts` | IMPLEMENTED · TESTED (Sprint 1) |
| User reloaded on every request; role and status from the database (S-6) | `requireAuth` | IMPLEMENTED · TESTED |
| Admin API behind `requireAuth → requireRole("admin") → requireApproved` | `admin.routes.ts` | IMPLEMENTED · TESTED |
| Origin check on every unsafe request; JSON-only writes; 16 kB bodies; `no-store` | `security.ts`, `body-parsers.ts`, `app.ts` | IMPLEMENTED · TESTED |
| Argon2id (OWASP parameters), NFKC, `passwordHash` `select: false`, never logged or returned | `password-hasher.ts`, `user.model.ts` | IMPLEMENTED · TESTED |
| Login throttles: 20 failures / 15 min per IP; 5 failures / 15 min per (email, IP) | `rate-limit.ts` | IMPLEMENTED · TESTED (Sprint 1) |
| No public admin registration; registration rejects `role` / `status` | `auth.schemas.ts`; only `admin:create` (CLI) inserts an admin | IMPLEMENTED · TESTED |
| First admin: hidden-prompt CLI, insert-only, reserved `_id` (one first admin even under concurrency) | `src/maintenance/admin-*.ts` | IMPLEMENTED · TESTED (S2-UNIFIED-01/02) |

## 2. Admin password policy (OD-09b — partly open)

**Decision for the MVP.** The first admin chose a permanent password personally through the interactive bootstrap CLI. **No forced password change is imposed on that account**; no password, `passwordChangedAt`, session or user document was modified by this task.

Audit results: Argon2id hashes (`$argon2id$…`); hashes never selected by default, never in a response or a log line; the bootstrap refuses passwords as arguments and env passwords on non-test databases; the registration password policy (8–128, a letter and a digit, not the email's local part) also applies to the admin; failed logins are throttled; sessions are revalidated on every request.

**Future policy (DOCUMENTED · DEFERRED).** An admin whose credentials were set by someone else — a temporary password, a reset, an operator recovery — must change the password before any sensitive action. Implementation needs: a `mustChangePassword` marker (or an equivalent credential-origin record), a change-password endpoint with re-authentication, revocation of other sessions on change, and an exception list of routes allowed meanwhile (`/auth/me`, logout, the change itself). It is **not** built until password reset and account recovery are specified, because those are the only flows that create such credentials.

## 3. Admin MFA (DOCUMENTED · DEFERRED · PRODUCTION BLOCKER)

Required before production, deferred for local development because there is no production mail provider, no recovery mechanism, no trusted enrollment flow, no backup-code lifecycle and no MFA contract. No library was installed.

**Recommended design for the future milestone:**

1. **TOTP** (RFC 6238, 30 s, 6 digits, SHA-1 for authenticator compatibility; ±1 step drift), secret generated server-side, stored encrypted with a key outside the database, never returned after enrollment.
2. **Enrollment** while already signed in with password + a fresh re-authentication; QR code shown once; enrollment confirmed only by a valid code.
3. **Recovery codes**: 10 single-use codes, shown once, stored as hashes (Argon2id), regenerable (old ones revoked).
4. **Challenge flow**: login with password returns a short-lived, single-use "MFA pending" state (no full session); the full session is created only after a valid TOTP or recovery code; attempts rate-limited per user and per IP; generic errors.
5. **Device replacement / disabling**: requires password + a valid code or a recovery code; disabling MFA on an admin requires another admin or an operator procedure; every change revokes the user's other sessions and is logged by ids.
6. **Policy**: MFA mandatory for every admin in production.

**Acceptance criteria (future):** an admin without MFA cannot reach admin routes in production; a stolen password alone yields no session; a TOTP code cannot be replayed within its window; recovery codes work once; lost-device recovery is possible without database edits; brute force of codes is throttled; no secret appears in responses or logs.

## 4. Last-admin protection (IMPLEMENTED by absence · TESTED)

Policy: the last active admin must never be removed or lose admin access through normal management actions.

**Audit of every reachable operation (S2-UNIFIED-06):**

| Operation | Exists? | Evidence |
| --- | --- | --- |
| Delete a user | No | No `DELETE` route; no `User.deleteOne/deleteMany/findOneAndDelete` anywhere in `src/`; the cleanup command never writes `users` |
| Change a role | No | `role` is `immutable` in the model (an update that tries is stripped — tested); no route accepts a role |
| Change an admin's status / suspend / deactivate | No | The only status write is the teacher decision, filtered by `role: "teacher"`; an admin id on approve/reject is `404` (tested, with the admin as the only admin) |
| Revoke an admin's sessions by someone else | No | Only logout (own session) and the teacher rejection (the teacher's sessions) revoke |
| `PUT` / `PATCH` routes | None | Route-table scan (tested) |

The invariant is therefore preserved **by the absence of these operations**; no protection code was invented for endpoints that do not exist. Regression tests fail if a `DELETE/PUT/PATCH` route, a user delete, or an admin-targetable decision appears. **Whoever adds admin management later** (suspension, demotion, deletion, more admins) must add the guard in the same change: a single conditional update that refuses when it would leave zero approved admins — e.g. a counter document or a reserved-id pattern updated atomically — with concurrent tests (two demotions at once must not both succeed). A read-then-write count is not acceptable.

## 5. Admin API rate limits (TA-D-12 — IMPLEMENTED · TESTED)

| Budget | Routes | Limit | Key |
| --- | --- | --- | --- |
| `admin-read` | `GET`/`HEAD` `/admin/teachers`, `/admin/teachers/:id` | **120 per minute** | the authenticated admin's id |
| `admin-write` | `POST …/approve`, `POST …/reject` | **10 per minute** (approve and reject share it; every attempt counts, whatever its outcome) | the authenticated admin's id |

- Mounted **after** `requireAuth → requireRole("admin") → requireApproved`: anonymous → `401`, students/teachers → `403`; they never reach or consume an admin budget. The key comes from the session validated against the database; headers (`X-Forwarded-For`, `X-Admin-Id`, …), query and body cannot choose or reset it.
- Exceeded: `429 RATE_LIMITED`, the standard envelope, `details.retryAfterSeconds`, a `Retry-After` header (seconds), `Cache-Control: no-store`; no internal detail. A limited request changes nothing.
- Fixed one-minute windows, in memory, per process (the existing limiter): they reset on restart and are **not** shared between instances. **PRODUCTION BLOCKER (OD-05):** a multi-instance deployment needs a shared store (for example Redis) for these and the Sprint 1 limits. No Redis was introduced.
- Atomic decisions are unaffected: of 15 parallel approvals by one admin, exactly one succeeds, 9 get `409`, 5 get `429`.
- Normal use (filters, pagination, refreshes) stays far below: 70 typical reads in a row are never limited (tested); the browser E2E ran against the real limiters without hitting them.

**Frontend.** `429` is its own failure kind: "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد قليل." (with "بعد N ثانية" when `retryAfterSeconds` is a sane whole number 1–3600). A limited list offers a manual "إعادة المحاولة"; a limited decision shows the message inside the dialog. No automatic retry, no polling.

## 6. Evidence

| Suite | Result |
| --- | --- |
| `tests/admin-security.test.ts` | 17 tests: read/write boundaries, 429 envelope and `Retry-After`, expiry on an injected clock, separate budgets, independent admins, spoofed headers, 401/403 before the limiter, CSRF/Origin/JSON before the limiter, concurrency under the limiter, normal use, no DELETE/PUT/PATCH, admin not targetable, immutable role, no public admin registration, Argon2id + login, non-approved admin refused |
| Mutation checks | limiter before the role check → 1 failure; key by IP → 2; write limit 11 → 5 (all reverted) |
| Frontend unit | 3 tests for `rate_limited`, `retryAfterOf`, the Arabic message |
| Chromium E2E (isolated, `alnajah_test`) | 73/73, including a limited decision (one request, no retry) and a limited list |

## 7. Status summary

| Item | State |
| --- | --- |
| Admin API rate limits | IMPLEMENTED · TESTED |
| Last-admin invariant | IMPLEMENTED (by absence) · TESTED |
| Password policy for the existing admin | DOCUMENTED (no forced change) |
| Forced change for temporary/reset credentials | DEFERRED (needs reset/recovery) |
| Admin MFA | DEFERRED · PRODUCTION BLOCKER |
| Shared (distributed) rate-limit store | DEFERRED · PRODUCTION BLOCKER |
| Account recovery / password reset | DEFERRED · PRODUCTION BLOCKER |

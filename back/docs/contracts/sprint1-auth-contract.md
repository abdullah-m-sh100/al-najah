# Sprint 1 — Authentication API Contract (S1-CONTRACT-01)

| | |
| --- | --- |
| **Status** | **v0.4 — Email-First Registration** (S1-UNIFIED-03, 2026-11-10). Supersedes v0.3 for teacher registration only: release blocker **RB-1 (account pre-hijacking) is resolved by design (D-21)** — see [§2.9](#29-registration-flow-email-first-consistency-and-email-ownership--decided--d-21-supersedes-d-16-for-teachers-resolves-rb-1) and the attack criteria of §8.2c. Everything else of v0.3 stands. Login, logout and `GET /auth/me` are not implemented yet. Readiness and the remaining gates: [§11.6](#116-readiness). |
| **Audience** | Backend and Frontend engineers. This is the single source of truth: if code and this document disagree, fix one of them in the same change. |
| **Scope** | Teacher registration, email verification, login, logout, current user. Students register in Sprint 3; admin approval endpoints belong to Sprint 2. |
| **Base URL** | `{API_BASE}` = `http://localhost:4000/api/v1` (Frontend: `NEXT_PUBLIC_API_BASE_URL`) |

**How to read decision markers** — three different things, never mixed (full registers in [§11](#11-decisions-register-consistency-review-and-readiness)):

- **[Decided]** (`D-n`) follows directly from the Sprint 1 requirements, from the existing foundation, or was decided by the owner. Implemented as written.
- **[Assumption · A-n]** is a tunable default this document needed in order to be testable. **Nobody has decided it**; changing it means editing a value and its tests, not redesigning.
- **[Proposed · OD-nn]** is a deferred decision that belongs to the owner. A default applies until it is decided, and each one has a **gate** saying what it blocks.

**Changes in v0.4 (S1-UNIFIED-03 — email-first registration, resolves RB-1)**

- **Release blocker RB-1 resolved by design (D-21):** registration is **email-first**. `POST /auth/teacher/register` now takes **only an email**. It creates a *pending registration* (a hashed single-use token, no password, no profile) and sends the verification email. The teacher opens the link, the Frontend shows the full form, and **`POST /auth/teacher/complete-registration`** (new) creates the final `users` and `teacherProfiles` documents **only after email ownership is proven by the token** — with the password and profile chosen by the person who controls the mailbox. No authenticatable user, no password and no profile exist before that proof (§2.9, §4).
- **§4.1–§4.3 rewritten, §4.3a added:** register (request, `202`), verify-email (**check** the token, non-consuming, `200 { email, role }`), resend-verification (same operation as register, `200`), complete-registration (`201`, status `pending_approval`).
- **§6.3a new:** the `pendingRegistrations` collection and its three indexes (`email` unique, `tokenHash` unique, TTL cleanup on `expiresAt`). `users`, `teacherProfiles` and `sessions` are unchanged; `users.emailVerification.*` and the `pending_verification` status stay in the schema for the student flow (Sprint 3) and legacy data, and are **not used by the teacher flow**.
- **§2.2, §2.5, §2.10:** the `pending_verification` → `pending_approval` transition for teachers is replaced by "completed registration → `pending_approval`"; the 72 h unverified-account expiry no longer applies to teachers (pending records expire with their token, 24 h, and are cleaned by the database TTL index); the new endpoint has its own IP limit.
- **§7:** new Frontend DTOs, routes and Arabic states (§7.1, §7.4, §7.5). No new error code: all of v0.3's codes are reused.
- **§8.1/§8.2 rewritten;** §8.2c adds the RB-1 attack criteria; **§9, §11** updated (decision D-21, OD-12 and OD-19 resolved, T-8 re-opened and re-done as T-8b).
- Login, logout, `GET /auth/me`, sessions, the password hasher and every other part of v0.3 are unchanged.

**Changes in v0.3 (S1-DEC-01 — blocking decisions finalised)**

- **OD-01 resolved (D-13):** MongoDB-backed opaque server-side sessions, no JWT; requirements S-1 … S-8 (§2.3, §2.4).
- **OD-02 resolved (D-14):** Argon2id with `argon2@0.45.2`, OWASP minimum parameters, NFKC normalisation, the `PasswordHasher` interface, and the compatibility evidence for Node 24 (§2.7). The runtime proof is AC-PWD-01.
- **OD-09 resolved (D-15):** the initial admin is created by a secure CLI script in **Sprint 2**; public admin registration is prohibited (§2.8).
- **Email ownership (D-16, withdraws the v0.2 "replace" rule):** an unverified account is never overwritten; unverified accounts expire after 72 hours (§2.9).
- **Clarifications C-1 … C-7 reconciled:** pipeline order and two rate-limit classes (§2.10, §2.11.2), Express 5 behaviour (§2.11.5), development topology, optional proxy, `TRUST_PROXY` and client headers (§2.14), `ResendVerificationResponse` (§7.1).
- **Existing data (D-18):** safety rules for the pre-existing `alnajah_dev.users`; `schemaVersion` marker on every document; `alnajah_test` only for automated tests (§6.5).
- **Arabic-only product (D-19):** new normative §12; mail templates are Arabic (task T-14).
- §8 gains AC-PWD, AC-DB, AC-LANG, AC-RL and AC-DEV criteria; §9 now lists task states and two code follow-ups (F-5, F-6); §11 is a full decisions register with a consistency review (14 contradictions found and fixed, none blocking).

**Changes in v0.2 (final review)**

- §2.6.1 *new*: normative per-request session enforcement. Idle and absolute expiry are checked on the server on every authenticated request; the database TTL is cleanup only (§8.8).
- §2.11 *rewritten*: Origin/Referer decision table, safe-method rules, the single documented renewal exception for `GET`, and the limits of SameSite and CORS (§8.9).
- §2.9 *rewritten*: registration write order changed to *profile first, then user*; behaviour when the compensating delete fails; orphan sweeper; replacing an unverified account is now delete-then-create; replica-set note without assuming any production setup.
- §9 *rewritten*: foundation tasks F-1 … F-4 with acceptance criteria and feature tasks T-1 … T-13 with what blocks each.
- §11 *rewritten*: decided / assumed / deferred separated, gates, analysis of the six decisions that look blocking, and the readiness recommendation.
- Removed any reference that could look like a chosen production product or domain.

**Contents**

1. [Review of the existing foundation](#1-review-of-the-existing-foundation)
2. [Authentication architecture](#2-authentication-architecture)
3. [Conventions](#3-conventions)
4. [Endpoints](#4-endpoints)
5. [Access control](#5-access-control)
6. [Data model](#6-data-model)
7. [Frontend integration contract](#7-frontend-integration-contract)
8. [Acceptance criteria](#8-acceptance-criteria)
9. [Implementation plan and required changes](#9-implementation-plan-and-required-changes-to-the-existing-foundation)
10. [Out of scope](#10-out-of-scope)
11. [Decisions register, consistency review and readiness](#11-decisions-register-consistency-review-and-readiness)
12. [Language, localisation and presentation](#12-language-localisation-and-presentation-normative--decided--d-19)

---

## 1. Review of the existing foundation

Reviewed on branch `development` at commit `6458e4f` (working tree clean). **Update in v0.3:** since this review the foundation tasks F-1 … F-4, T-1 … T-4 and the test-database guard were implemented (the "cookie parsing", "CORS", "validation codes", "body limit" and "environment" gaps below are closed; see `docs/sprint1-implementation-status.md`). The table is kept as the baseline the contract was written against.

| Area | What exists today | Consequence for this contract |
| --- | --- | --- |
| Success envelope | `{ "success": true, "data": …, "message": "Success" }` via `sendSuccess` | Kept as is. Every endpoint below returns it; `message` is a short English string. |
| Error envelope | `{ "success": false, "error": { "code", "message", "details?" } }` via `sendError` / `errorHandler` | Kept as is. New error codes are added (§3.3). |
| Existing error codes | `NOT_FOUND` 404, `INVALID_JSON` 400, `VALIDATION_ERROR` 400, `PAYLOAD_TOO_LARGE` 413, `INTERNAL_SERVER_ERROR` 500 (plus `AppError` with any code) | Reused unchanged. |
| Validation errors | `ZodError` → 400 `VALIDATION_ERROR`, `details: [{ path, message }]` (English Zod text, **no per-field `code`**) | The Frontend needs stable per-field codes to show Arabic messages. Additive change required: §9, item 1. |
| CORS | One allowed origin (`FRONTEND_URL`), `credentials: true`, methods list; no `allowedHeaders`, no `exposedHeaders` | Already suitable for cookie auth. Small additions: §9, item 2. |
| Cookies | No cookie parsing; Express 5 does not parse cookies by default | Needed to read the session cookie: §9, item 3. |
| Body limit | `express.json({ limit: "1mb" })` | Auth endpoints should use a much smaller limit: §9, item 6. |
| Environment | `PORT`, `NODE_ENV`, `MONGODB_URI`, `FRONTEND_URL`, validated by Zod in `config/env.ts` | New variables listed in §9, item 5. |
| Frontend API base URL | `http://localhost:4000/api/v1` (fixed in INT-01) | Matches this contract. |
| Conventions | ES modules with `.js` import suffixes, `strict` TypeScript, one folder per feature in `src/modules/`, `AppError` for expected errors | The auth feature lives in `src/modules/auth/` (and `users`, `sessions` as needed). |
| Database | Local MongoDB `alnajah_dev`. **It is a standalone server (no replica set), so multi-document transactions are not available locally.** | The design must not depend on transactions (§2.9, §6). `alnajah_dev` **already contains a `users` collection** that this project did not create: §6.5 governs how it must be treated. |
| Same-site check | Frontend `localhost:3000`, API `localhost:4000` | Same *site* (cookies ignore ports), different *origin* → CORS with credentials is required, SameSite cookies work. |

---

## 2. Authentication architecture

### 2.1 Roles

| Role | Created by | Notes |
| --- | --- | --- |
| `admin` | **Never through the public API.** Created by an operator-run bootstrap command (§2.8). | Always `approved`. |
| `teacher` | `POST /auth/teacher/register` | Requires email verification **and** Admin approval. |
| `student` | Sprint 3, with a group code | A student can belong to **many** groups. Membership is **not** stored on the user (a `groupMembers` collection arrives in Sprint 3), so the `users` schema needs no change for it. |

The role is **immutable** after creation and is **never** accepted from request bodies.

### 2.2 Account status lifecycle — [Decided]

`status` lives on `users` and is the single source of truth.

| Status | Meaning | Can obtain a session? |
| --- | --- | --- |
| `pending_verification` | Registered, email not yet verified | **No** (login → `403 EMAIL_NOT_VERIFIED`) |
| `pending_approval` | Email verified, waiting for Admin (teachers only) | **Yes**, restricted: only `/auth/me`, `/auth/logout` and non-feature endpoints (OD-18) |
| `approved` | Full access for the role | **Yes** |
| `rejected` | Admin rejected the teacher | **No** (login → `403 ACCOUNT_REJECTED`, with optional reason) |
| `suspended` | Admin suspended an approved account | **No** (login → `403 ACCOUNT_SUSPENDED`) |

Allowed transitions (anything else is a bug):

| From | To | Triggered by |
| --- | --- | --- |
| *(completed registration)* | `pending_approval` | Teacher registration **completed after the mailbox was proven** (§2.9, v0.4). `pending_verification` is created only by the student flow (Sprint 3) and may exist as legacy data |
| `pending_verification` | `pending_approval` | *Not used for teachers since v0.4* (a teacher user is created directly in `pending_approval`) |
| `pending_verification` | `approved` | Successful email verification, **role = student** (group approval is separate — Sprint 3) |
| `pending_approval` | `approved` or `rejected` | Admin (Sprint 2) |
| `approved` | `suspended` | Admin (Sprint 2) |
| `suspended` | `approved` | Admin (Sprint 2) |
| `rejected` | `pending_approval` | Admin re-opens the review (Sprint 2) — see OD-08 |

Side effect rule: **entering `rejected` or `suspended` revokes every session of that user** (§2.6).

Under v0.4 a teacher is **never** in `pending_verification`: until the email is proven only a `pendingRegistrations` record exists (§6.3a), and it expires with its token (`EMAIL_VERIFICATION_TTL_HOURS`). Should a `pending_verification` user exist (student flow in Sprint 3, legacy data) the v0.3 rule applies to it: it is removed, with its profile, after `UNVERIFIED_ACCOUNT_TTL_HOURS` by the sweeper. No other status expires.

Protected teacher features require `role = teacher` **and** `status = approved`. A `pending_approval` teacher is authenticated but not authorised for them; the server answers `403 ACCOUNT_NOT_APPROVED` (§5).

### 2.3 Session strategy — [Decided · D-13, resolves OD-01]

**Decision (owner, S1-DEC-01):** MongoDB-backed **opaque server-side sessions**. **No JWT in the MVP.**

Normative requirements:

- **S-1 Token.** 32 bytes from a cryptographically secure generator (`crypto.randomBytes(32)`), encoded base64url (43 characters). Never derived from user data, time or a counter.
- **S-2 Storage.** Only `SHA-256(token)` (hex) is stored, in `sessions.tokenHash` (unique index, §6.3). The raw token exists only in the `Set-Cookie` header of the login response and in the browser's cookie jar. It is never put in a response body, a log line, an error, a URL or a database field. A database leak therefore cannot be replayed as cookies.
- **S-3 Cookie.** `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`, `Secure` in production (§2.4). JavaScript can never read it.
- **S-4 Expiry.** Idle and absolute expiry are enforced by the server on every authenticated request (§2.5, §2.6.1). The database TTL index only cleans up.
- **S-5 Revocation.** A session is revoked on logout, on login rotation, when an admin rejects or suspends the user, on password change/reset and when the user is deleted (§2.6). Revocation is a field on the session (`revokedAt`), checked on every request.
- **S-6 Permissions are revalidated on the server on every request.** Each authenticated request loads the session **and the user** and checks status and role (§2.6.1 step 4, §5.2). The session stores only `userId`; no role, status or permission is ever cached in the cookie or in the session document, so an approval, rejection or suspension takes effect on the very next request.
- **S-7 One session per login.** Concurrent sessions are not capped in the MVP (OD-14 to confirm).
- **S-8 No JWT, no refresh tokens, no tokens in `localStorage`/`sessionStorage`.** A bearer-token design would be reconsidered only if a non-browser client (for example a mobile app) needs it, through a new decision.

Why not JWT: the platform needs instant revocation (approval and suspension changes, "log out everywhere"), has a single backend and gains nothing from stateless tokens. JWT would need a denylist or very short access tokens plus a rotating refresh-token store — server state anyway — with more moving parts and classic pitfalls (`alg` confusion, key rotation, token theft from storage).

### 2.4 Cookie specification — [Decided]

| Attribute | Value |
| --- | --- |
| Name | `SESSION_COOKIE_NAME`, default `alnajah_sid`. Recommended in production: `__Host-alnajah_sid` (forces `Secure`, `Path=/`, no `Domain`) |
| `HttpOnly` | always |
| `Secure` | `true` when `NODE_ENV=production`; `false` otherwise (plain `http://localhost` in development) |
| `SameSite` | `Lax` |
| `Path` | `/` |
| `Domain` | never set (host-only cookie) |
| `Max-Age` | at login and at every renewal: `min(idle lifetime, seconds until absoluteExpiresAt)`. Default idle lifetime 7 days = `604800` |
| Value | opaque random token (§2.3), never a user id or JSON; alphabet `A–Z a–z 0–9 _ -`, at most 512 characters |

- Clearing the cookie (logout, expired or unknown session): same name, `Path`, `HttpOnly`, `SameSite` and `Secure`, with `Max-Age=0` and an `Expires` in the past.
- All auth responses carry `Cache-Control: no-store`.
- **Production must use HTTPS** (directly or behind a TLS-terminating proxy). `Secure` follows `NODE_ENV`, not `req.secure`, so a TLS-terminating proxy needs no special handling. Serving production over plain HTTP is unsupported: browsers discard `Secure` cookies and nobody could log in. Transport-security headers such as HSTS belong to OD-15.
- **`__Host-` rule:** a cookie name starting with `__Host-` is only valid together with `Secure`; configuration must therefore refuse such a name unless `NODE_ENV=production` (task T-1b).
- Cookie consistency: the same constants (name, `Path`, `SameSite`, `HttpOnly`, `Secure`) produce the set header and the clearing header — see `src/utils/cookies.ts` and F3-AC2/AC3.

> **Production constraint (OD-04):** `SameSite=Lax` cookies are sent on cross-origin `fetch` only between origins of the **same site** (same registrable domain; no production domain has been specified or is assumed). If the Frontend and API end up on unrelated domains, the cookie strategy and the CSRF section must be revisited before launch.

### 2.5 Lifetimes and expiry — [Assumption · A-1, A-12]

| Item | Default | Rule |
| --- | --- | --- |
| Email verification token | **24 hours** | Single use. A new token (resend) invalidates the previous one. Stored hashed. |
| Pending registration | **`EMAIL_VERIFICATION_TTL_HOURS`** (24 h) | An open email-first request; valid until its token expires; cleaned by the database TTL index (cleanup only). The 72 h `UNVERIFIED_ACCOUNT_TTL_HOURS` of v0.3 applies only to `pending_verification` *users* (student flow, legacy) |
| Session idle timeout | **7 days** | Sliding: renewed on use by Frontend-originated requests; the database write is throttled to once per hour per session (§2.6.1 step 5). Enforced by the server on every authenticated request. |
| Session absolute lifetime | **30 days** | Never extended; the user must log in again. |
| Login throttling window | 15 minutes | See §2.10. |
| Resend-verification cooldown | 60 seconds per account | See §4.3. |

### 2.6 Session invalidation and server-side expiry — [Decided]

| Event | Effect |
| --- | --- |
| Logout | The current session gets `revokedAt`; cookie cleared. |
| Login | A new session is created; any session presented in the request cookie is revoked (no session fixation — tokens are never accepted from clients before login). |
| Idle or absolute expiry | Session rejected with `401 SESSION_EXPIRED` — **checked by the server on every authenticated request** (§2.6.1), never delegated to the cookie or to the database's TTL cleanup. |
| Admin rejects or suspends the user | **All** sessions of the user are revoked (Sprint 2 action; the revocation helper is built in Sprint 1). |
| Password change / reset (future) | All sessions of the user are revoked. `users.passwordChangedAt` exists so sessions created before it are also rejected (§2.6.1 step 4). |
| User deleted | Sessions deleted/revoked. |

#### 2.6.1 Per-request enforcement (normative)

Every request that goes through `requireAuth` — including `GET /auth/me` — runs these steps **in this order, on the server, against server time `now`**. Nothing the browser holds (cookie `Max-Age`, cookie expiry) is trusted: a client that keeps sending an old cookie is judged only by the stored session.

| Step | Check | Failure |
| --- | --- | --- |
| 1 | Read the session cookie with the cookie helper (F-3). Absent, empty, duplicated, longer than 512 characters or containing characters outside `A–Z a–z 0–9 _ -` | `401 UNAUTHENTICATED` |
| 2 | `tokenHash = SHA-256(value)`; find the session by `tokenHash` | not found → `401 UNAUTHENTICATED` (cookie cleared) |
| 3 | **Revoked:** `revokedAt != null`. **Idle expiry:** `now >= expiresAt`. **Absolute expiry:** `now >= absoluteExpiresAt`. All three use the stored values and apply **even if the document still exists** | `401 SESSION_EXPIRED` (cookie cleared) |
| 4 | Load the user by `session.userId`. Missing → `401 UNAUTHENTICATED` (session deleted). `passwordChangedAt > session.createdAt` → revoke, `401 SESSION_EXPIRED`. Status `rejected` / `suspended` → revoke, `403 ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED`. Status `pending_verification` (should never have a session) → revoke, `401 SESSION_EXPIRED` | as listed |
| 5 | **Renewal** (only after steps 1–4 passed): if `now - lastUsedAt >= 1 hour` **and** the request is Frontend-originated (§2.11.3) → `lastUsedAt = now`, `expiresAt = min(now + idleTtl, absoluteExpiresAt)`, re-send the cookie with `Max-Age = seconds until expiresAt`. Otherwise **no write** | — |
| 6 | Attach the user to the request and continue to the route | — |

Consequences, stated explicitly:

- **TTL is cleanup only.** The MongoDB TTL index on `sessions.expiresAt` (`expireAfterSeconds: 86400`) exists only to delete dead documents. MongoDB's TTL monitor runs about once a minute and may lag, so a document being present never makes a session valid. If the index is missing or the document was already purged, the only observable difference is the error code (`UNAUTHENTICATED` instead of `SESSION_EXPIRED`).
- **Idle precision.** Because renewal writes are throttled to one per hour, the effective idle limit is "idle TTL after the last renewal write": between *idle TTL minus 1 hour* and *idle TTL* after the user's last real activity. It is never longer than the configured idle TTL and never beyond `absoluteExpiresAt`.
- **Absolute cap.** Renewal can never push `expiresAt` past `absoluteExpiresAt`; near the end of the 30 days the cookie's `Max-Age` shrinks accordingly.
- **Cost.** An authenticated request costs two reads (session, user) and, at most hourly, one write. A suspension therefore takes effect on the next request.
- **Testability requirement.** The session service takes an injectable clock (`now()`); production code never calls `Date.now()` directly inside it, so expiry boundaries can be tested without sleeping (§8.8).
- **Several instances:** all use their own system clock; they must be time-synchronised (NTP). A skew of seconds is irrelevant against day-scale lifetimes.

Endpoints that do **not** enforce expiry: `POST /auth/logout` only looks the session up in order to revoke it, and answers `200` for missing, expired or revoked sessions alike.

### 2.7 Password hashing and policy — [Decided · D-14, resolves OD-02]

**Decision (owner, S1-DEC-01):** Argon2id, through a maintained Node.js package. Nothing in this section selects or assumes a fallback algorithm.

#### 2.7.1 Library and compatibility evidence

| Item | Finding (npm registry and package contents read on 2026-11-09; **nothing was installed**) |
| --- | --- |
| Package | `argon2` (project `ranisalt/node-argon2`), MIT licence, one maintainer |
| Version to use | **`0.45.2`**, pinned exactly in `package.json` and the lock file (latest stable, published 2026-11-03; a `1.0.0-alpha.1` exists and is **not** to be used). Upgrades are deliberate and reviewed |
| Activity | six releases since July 2026; about 3.6 million downloads in the last week |
| Node support | `engines.node >= 16.17.0`; its README states it is tested against Node ≥ 22; the project runs Node 24.20 |
| Native binary | N-API based (`napi_versions: [8]`; Node 24.20 provides N-API 10, and N-API is ABI-stable). The tarball ships prebuilt binaries including **`win32-x64`** (the development machine is Windows, x64), `linux-x64` (glibc and musl), `linux-arm64`, `darwin-arm64` and others |
| Install script | `node-gyp-build` (with `cross-env`). It only compiles from source when no matching prebuilt binary exists; at run time the prebuilt binary is loaded even if install scripts were skipped. Compiling from source needs a C/C++ toolchain |
| Runtime proof | **Not yet obtained** — packages may not be installed in this task. The first acceptance criterion of T-6 (AC-PWD-01) is a hash/verify round-trip on the development machine under Node 24. If it fails, implementation stops and the owner decides (no silent fallback) |
| Aside | Node 24.20 also has a built-in `crypto.argon2()` (verified present). It returns raw bytes without PHC encoding and the `argon2` package's own README says it intends to bridge to it in the future. Because hashing sits behind the `PasswordHasher` interface below, switching later is a one-file change; it is **not** the chosen implementation |

#### 2.7.2 Parameters (OWASP-aligned)

| Setting | Value | Note |
| --- | --- | --- |
| Algorithm | `argon2id` (explicit `type`, never the library default) | |
| `memoryCost` | **19456** KiB (19 MiB) | OWASP Password Storage Cheat Sheet minimum for Argon2id |
| `timeCost` | **2** | idem |
| `parallelism` | **1** | idem |
| Salt | 16 random bytes generated by the library per hash | never supplied by our code |
| Output | 32 bytes, encoded as a PHC string `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>` | this string is the whole value of `users.passwordHash` |

Rules: the values live in one module as constants — **no environment override**, so configuration can never weaken them. They may be raised (after measuring on the target hardware), never lowered below the OWASP minimum; AC-PWD-09 enforces the floor. The hashing time on the development machine is measured during T-6 and recorded in the status document. The IP and per-email rate limits (§2.10) bound how many hashes can run at once (each uses about 19 MiB).

#### 2.7.3 `PasswordHasher` interface (backend, `src/modules/auth/`)

```ts
export interface PasswordHasher {
  /** Hashes a password (after NFKC normalisation) with the current parameters. Returns the PHC string. */
  hash(plain: string): Promise<string>;

  /**
   * True only if `plain` (after NFKC normalisation) matches `encodedHash`.
   * Wrong password → false. A malformed, empty or non-Argon2id hash (legacy data) → false.
   * Never throws for bad input and never includes the password or the hash in an error.
   */
  verify(encodedHash: string, plain: string): Promise<boolean>;

  /** True when the stored hash was made with weaker parameters (or another type) than the current ones. */
  needsRehash(encodedHash: string): boolean;

  /**
   * Burns the same work as a real verification against a fixed dummy hash and returns nothing.
   * Used when the email is unknown, so response time does not reveal which emails exist.
   */
  verifyDummy(plain: string): Promise<void>;
}
```

Behaviour:

- **Normalisation.** The password is normalised to Unicode **NFKC** before hashing and before verifying (NIST SP 800-63B recommendation). The audience is Arabic-speaking: the same visible Arabic text can be produced as different code points (for example presentation forms such as `ﻻ` U+FEFB, which NFKC maps to `لا`). The choice is made now because it cannot be changed later without invalidating every stored hash.
- **Length.** The 8–128 limit (below) is checked on the submitted string before any hashing, so oversized input cannot be used as a CPU or memory attack.
- **Dummy hash.** Computed once at start-up from random bytes with the current parameters and kept only in memory.
- **Rehash.** After a successful login, if `needsRehash(hash)` is true the password is hashed again with the current parameters and stored (T-9).
- **Fail fast.** If the native module cannot be loaded at start-up the process exits with a clear message. There is no fallback to another algorithm.
- **Secrecy.** Plaintext passwords are never stored, logged, returned or put in an error. `passwordHash` is `select: false`, is excluded by the DTO mapper (§6.4) and never appears in any API response.
- No pepper is used in the MVP (it can be added later behind the same interface).

#### 2.7.4 Policy

- **Registration (and future reset/change):** 8–128 characters, at least one letter (Unicode `\p{L}`, Arabic letters count) and one digit; must not equal the email's local part or the phone number's digits. Not trimmed. Breached-password checks are deferred (OD-13).
- **Login does not apply the policy** (only "present, string, ≤128 characters"), so old passwords keep working and the policy is not leaked.
- **Timing:** unknown email → `verifyDummy` (§2.7.3).

### 2.8 Admin accounts — [Decided · D-15, resolves the direction of OD-09]

**Decision (owner, S1-DEC-01):** the initial Admin account is created by a **secure CLI script in Sprint 2**. **Public Admin registration is prohibited.** Implementation is deferred to Sprint 2; nothing is built in Sprint 1.

- No public endpoint creates an admin. `POST /auth/teacher/register` hard-codes `role = teacher`, and unknown body fields (including `role`, `status`) are **rejected**, not ignored (AC-REG-08).
- The CLI script (task T-11, **Sprint 2**) must satisfy at least:
  - runs only on the server, started by an operator; it is not reachable over HTTP;
  - reads the password through a **non-echoing prompt** (or a one-time environment variable that is cleared afterwards) — **never** as a command-line argument, never from a file in the repository, never printed or logged;
  - hashes it with the same `PasswordHasher`, enforcing the same policy;
  - creates the account as `role = admin`, `status = approved`, `emailVerifiedAt` set, `schemaVersion` set, using an **insert only**: if the email already exists in any form (including a legacy document) it stops with an error and changes nothing (§6.5);
  - refuses to run when `NODE_ENV=production` unless an explicit confirmation flag is given, and prints only the new account's `id` and email.
- Admins log in through the same `POST /auth/login`.
- Sprint 1 tests create admin fixtures directly in the test database (T-12); they do not depend on the CLI.
- **Still deferred to Sprint 2 (OD-09b):** forced first-login password change, two-factor authentication, protection of the last admin.

### 2.9 Registration flow: email-first, consistency and email ownership — [Decided · D-21, supersedes D-16 for teachers; resolves RB-1]

**Fact.** The local development database is a **standalone** `mongod`. A standalone server rejects multi-document transactions. How production is deployed has **not been specified** (OD-16). This contract is therefore correct **without** transactions: single-document writes are atomic and are the only atomicity it relies on.

**The threat this section removes (RB-1, "account pre-hijacking").** In v0.3 the registrant chose the password and the profile *before* proving control of the mailbox. Anyone could therefore create an unverified account bound to **someone else's email** with credentials they knew; if the mailbox owner followed the unsolicited link, the owner activated an account the attacker could log in to, and could not register that address. v0.4 makes that impossible: **credentials and profile data are accepted only from the holder of a valid verification token**, i.e. from the person who controls the mailbox.

**Principles**

1. **No authenticatable user before ownership is proven.** The request step stores only the email, the token's hash and bookkeeping, in `pendingRegistrations` (§6.3a). It never stores a password, a name, a phone number or any profile data — and the request endpoint **rejects** such fields (`unrecognized_key`), so there is nothing to trust and nothing to leak.
2. **The token is the capability.** It is random (256 bit), stored only as a SHA-256 hash, emailed once, expires after `EMAIL_VERIFICATION_TTL_HOURS` (24 h), is replaced by a resend, and is consumed only by a successful completion. It travels in a `POST` body, never in a `GET` that mutates state.
3. **Existing accounts are never overwritten or reserved against.** The request step does nothing when *any* user (any status, current or legacy, any letter case) already has the email. Completion is insert-only, and the unique index on `users.email` is the final guard.
4. **A pending request never reserves an address.** A later request for the same email simply replaces the pending token (invalidating the older link). An expired record is ignored by every operation and overwritten by the next request; the database TTL index only removes dead documents later.
5. **Registration never logs anyone in.** No session, no `Set-Cookie`, at any step.

**Flow**

1. *Request* — `POST /auth/teacher/register { email }` → validate and normalise the email → if any user has it: stop (no email, same response) → otherwise create or rotate the pending registration subject to the per-email limits (§4.3 rules) → send the Arabic email (best effort) → `202 { accepted: true }`. The answer is identical for every well-formed email.
2. *Open the link* — the Frontend page `/verify-email?token=…` reads the token once, removes it from the address bar, and calls `POST /auth/verify-email { token }`. This **checks** the token without consuming it and returns the email, so the form can say whom it is for and an expired link is reported before the person types anything.
3. *Complete* — `POST /auth/teacher/complete-registration { token, fullName, phone, password, subjects, gradeLevels, yearsOfExperience, bio }`:
   1. validate and normalise the body (nothing touches the database yet);
   2. look the token up (`VERIFICATION_TOKEN_INVALID` / `VERIFICATION_TOKEN_EXPIRED`); a token whose email now belongs to a user is `INVALID`;
   3. policy checks that need the email (the password must not equal the email's local part or the phone's digits);
   4. hash the password (Argon2id, §2.7);
   5. pre-generate `userId`; **insert the `teacherProfiles` document**; failure → `500`, nothing exists, **the token is still valid** (safe retry);
   6. **insert the `users` document** (`role = teacher`, `status = pending_approval`, `emailVerifiedAt = now`, `schemaVersion`); a duplicate-key error (a race, or an account created meanwhile) → *Compensation* → `409 EMAIL_ALREADY_REGISTERED`; any other failure → *Compensation* → `500`, **the token is still valid**;
   7. **consume the token** by deleting the pending record (conditional on its hash); a failure here is logged (`auth.register.pending_cleanup_failed`, ids only) and does **not** change the response — the record is harmless: its email now belongs to a user, so the token answers `INVALID` and no second account can be created;
   8. `201 { user }`.

**Compensation** (delete the profile written in step 3.5): `deleteOne({ userId })` on `teacherProfiles`, retried up to **2 more times, 100 ms apart**. If it fails on every attempt: the client still receives the **original** outcome (`409` or `500`); one event `auth.register.compensation_failed` is logged with the profile id and user id only (no email, name, phone, password or token); the leftover is an **orphan profile** — unreachable through the API, it holds no email, and it blocks nothing (the token is still valid, so a retry creates a fresh user id and profile). The orphan sweeper (T-10) deletes profiles older than 24 hours whose `userId` has no user, and reports (never deletes) a `teacher` user without a profile.

**Concurrency.** Two simultaneous requests for one new email: both may try to insert the pending record; the unique index lets one succeed and the other re-reads and obeys the cooldown, so **one** email is sent. Simultaneous completions with one token: the unique index on `users.email` lets exactly one insert succeed; the others run compensation and answer `409 EMAIL_ALREADY_REGISTERED` (or `400 VERIFICATION_TOKEN_INVALID` if the winner already consumed the token). Simultaneous resends: an optimistic condition on `lastSentAt` allows one rotation.

**Why the old risk is gone — attack analysis**

| Attack | Result in v0.4 |
| --- | --- |
| Attacker requests registration for the victim's email | Only a pending record exists (email, token hash). No user, no profile, no password: nothing the attacker can log in to or complete. The token is delivered only to the victim's mailbox |
| Attacker submits a password or profile with the request | Rejected: `unrecognized_key`; never stored |
| Attacker tries to complete without the token, or guesses one | `VERIFICATION_TOKEN_INVALID`; 256-bit tokens, `20/h/IP` limit, nothing is created |
| Victim follows the unsolicited link | Sees the form; nothing exists until the victim submits their **own** password and profile — the account then belongs to the mailbox owner |
| Victim ignores the email | Nothing is created; the pending record expires after 24 h |
| Attacker re-requests repeatedly so that the victim's link keeps being replaced | Availability nuisance only (no confidentiality or integrity impact): bounded by 60 s between sends, 5 sends per 24 h per email and 5 requests per hour per IP (§2.10). Every link goes to the victim's own mailbox, so the newest email always works; at worst the victim must use that newest one, or wait for the 24 h window to reopen before asking for another |
| Attacker floods the victim with emails | Same bounds; the email states it can be ignored |
| Attacker completes while the victim also completes | Whoever holds the token wins; the token exists only in the victim's mailbox |
| Attacker targets an email that already has an account (any status, legacy included) | The request does nothing; completion answers `409`; the existing document is byte-identical |

**Residual, accepted:** whoever controls the mailbox controls the registration (the same trust model as any email-verified service). A compromised mailbox is outside this contract; password reset is Sprint 2.

**Invariants**

- **I-1** From the moment a `teacher` user document exists, its profile exists.
- **I-2** At most one user per email (unique index).
- **I-3** No user, no profile and no credential exists for an email until its owner has presented a valid token; nothing an unverified requester sends is ever stored.
- **I-4** A pending record never blocks, replaces or modifies a user.

**Account enumeration.** Request and resend answer identically for every well-formed email and never reveal whether an account exists. `verify-email` and `complete-registration` answer `INVALID` the same way for an unknown, a used and a superseded token. The only place a registered address is disclosed is `409` on completion, which requires a valid token, i.e. proof of mailbox control. (This resolves OD-12.)

**Replica sets.** If production is a replica set (OD-16) completion *may* wrap steps 5–7 in one transaction behind the same service function; the compensation path and the sweeper must remain.

### 2.10 Rate limiting — [Decided structure · D-17; numbers are Assumption A-2]

Exceeding a limit returns `429 RATE_LIMITED` with `details: { retryAfterSeconds }` and a `Retry-After` header. Limits are in-memory, per process (OD-05).

**Two classes, in two places** (this resolves clarification C-1):

| Class | Runs | Key | Why there |
| --- | --- | --- | --- |
| **IP-level** | **before** body parsing (§2.11.2) | client IP (`req.ip`) | needs nothing from the body, so oversized or malformed bodies are throttled too |
| **Email-level** | **after** body parsing, inside the route chain, before the handler | normalised email **and** IP | the key is the `email` field of the parsed body |

| Endpoint | IP-level (A-2) | Email-level (A-2) |
| --- | --- | --- |
| `POST /auth/teacher/register` | 5 requests per hour | — |
| `POST /auth/login` | **20 failed attempts** (HTTP 401) per 15 minutes. Successes and the 403 status gates are **not** counted | **5 failed attempts** (HTTP 401) per 15 minutes per (email, IP) |
| `POST /auth/verify-email` | 20 requests per hour | — |
| `POST /auth/teacher/complete-registration` | 20 requests per hour (each valid attempt hashes a password) | — |
| `POST /auth/resend-verification` | 5 requests per hour; plus the per-account rules of §4.3 (≥60 s between sends, max 5 per 24 h; silent) | — |
| `GET /auth/me` | 120 requests per minute (own counter) | — |
| `POST /auth/logout` | 120 requests per minute (own counter) | — |

Rules:

- **Why failures only for login.** Institutions share an IP address (a teaching centre, a school network). Counting every login would lock a whole classroom out. Counting failures only throttles guessing without punishing normal use.
- A failed attempt is counted when the request arrives and the slot is given back if the answer is not a failure, so a burst of parallel guesses is counted before any answer exists (implemented by the limiter's `countOn: "failure"` mode).
- Requests rejected earlier by the origin guard, the content-type guard or the body-size limit never consume a budget.
- Per-account lockout is deliberately **not** used (it lets an attacker lock a victim out).
- The client IP is the socket address unless `TRUST_PROXY` is configured (§2.14.3). Without it, behind a proxy every client would share one bucket.

### 2.11 CSRF and request guards — [Decided]

Cookie authentication needs explicit CSRF defence. Everything below is normative and has a matching acceptance criterion in §8.9.

#### 2.11.1 Defence layers (all required)

1. **`SameSite=Lax`** session cookie: browsers do not attach it to cross-site POST/PUT/PATCH/DELETE or to cross-site sub-resource requests.
2. **Strict CORS allow-list** (§2.12): only `FRONTEND_URL` may read responses; never `*` while `credentials: true`.
3. **JSON-only writes under `/api/v1/auth/*`:** every `POST/PUT/PATCH/DELETE` there must send `Content-Type: application/json` (parameters such as `; charset=utf-8` are fine), otherwise `415 UNSUPPORTED_MEDIA_TYPE`. This applies to body-less calls too (logout sends `{}`): a cross-site HTML form cannot send that type, and a cross-site `fetch` with it triggers a preflight that fails. Other modules declare their own content types (for example file uploads in a later sprint); the origin guard (4) applies to **every** unsafe request regardless.
4. **Origin / Referer verification** for unsafe methods on every path (decision table below).
5. **Safe methods are side-effect free** (§2.11.3): verification and logout are `POST`; no link in any email changes state on `GET`.

#### 2.11.2 Execution order and the Origin / Referer decision table

**Execution order of the application pipeline (normative; resolves C-1):**

| # | Step | Applies to |
| --- | --- | --- |
| 1 | CORS (answers preflights; adds headers for the allowed origin) | all |
| 2 | `Cache-Control: no-store` | `/api/v1/auth/*` |
| 3 | **Origin check** (table below) | every unsafe method, any path |
| 4 | **JSON content-type check** → `415` | unsafe methods under `/api/v1/auth/*` |
| 5 | **IP-level rate limits** (§2.10) | the auth endpoints |
| 6 | **Body parsing**: 16 KB limit under `/api/v1/auth/*`, 1 MB elsewhere → `413` / `INVALID_JSON` | all |
| 7 | **Email-level rate limit** (per email and IP, §2.10) | login |
| 8 | Route handler (validation with `parseBody`, then the service) | — |
| 9 | Not-found handler, then the central error handler | — |

A request rejected by an earlier step has no side effects (no database write, no email, no cookie, no budget consumed). `OPTIONS` preflights are answered in step 1 and are not subject to steps 3–5.

`allowed` = `FRONTEND_URL` (a bare origin such as `http://localhost:3000`). Comparison of `Origin` is an **exact string match** — no prefix, suffix, substring or case-insensitive matching, and scheme and port must match. "Session cookie present" means the `Cookie` header contains the configured session cookie name, valid or not. Rows are evaluated top to bottom; the first match decides.

| # | `Origin` header | `Referer` header | Session cookie present | Result |
| --- | --- | --- | --- | --- |
| 1 | equals `allowed` | any | any | continue |
| 2 | present but not equal (including the literal `null`, an empty value, another scheme/host/port, or several values) | any | any | `403 ORIGIN_NOT_ALLOWED` — **even without a cookie**, so login CSRF is blocked too |
| 3 | absent | its origin equals `allowed` (parsed as a URL) | any | continue |
| 4 | absent | present, different origin or not a parsable URL | any | `403 ORIGIN_NOT_ALLOWED` |
| 5 | absent | absent | **yes** | `403 ORIGIN_NOT_ALLOWED` |
| 6 | absent | absent | no | continue (non-browser clients on the public endpoints) |

#### 2.11.3 Method rules

- **S-1** `GET`/`HEAD`/`OPTIONS` handlers must not create, update or delete `users`, `teacherProfiles`, verification tokens or sessions, and must not revoke anything.
- **S-2 (the only exception)** Session renewal (§2.6.1 step 5) may write the *caller's own* `lastUsedAt` / `expiresAt` and re-send the cookie on an authenticated `GET /auth/me`. It happens **only for Frontend-initiated requests**, defined by the pure function `isFrontendInitiated(request)`:
  - `Origin` equals `allowed` (direct cross-origin topology, §2.14.1); **or**
  - `Origin` is absent **and** `Sec-Fetch-Site` is `same-origin` **and** the `Referer`'s origin equals `allowed` (same-origin development proxy, §2.14.2, where browsers omit `Origin` on same-origin GETs).

  A cross-site `<img>`, link or top-level navigation never renews a session (they carry neither a matching `Origin` nor `Sec-Fetch-Site: same-origin`). Even a forged renewal could only extend the caller's own session within `absoluteExpiresAt`.
- **S-3** The GET/HEAD *routes* of this API are an explicit **allow-list**: `GET /api/v1/health` and `GET /api/v1/auth/me`. In the test (AC-CSRF-09) a route is identified by the signature `<nesting depth>:<path relative to its router>`, because Express 5 layers keep no mount-path string. Today the list is `["2:/"]` (health); with T-9 it becomes exactly `["2:/", "2:/me"]` (`/me` defined directly on the auth router that the v1 router mounts). Adding any other GET route requires updating this document and the test. Rate limiters, guards and parsers are mounted with `app.use`, so they are middleware, not routes, and never appear in the list.
- **S-4** No `X-HTTP-Method-Override` / `_method` handling; every state-changing path answers `404 NOT_FOUND` to `GET`.

#### 2.11.4 What SameSite and CORS do **not** give you

- **CORS is not CSRF protection.** It restricts who may *read* a response; a cross-site "simple" request is still *sent*. That is why layers 3 and 4 exist.
- **`SameSite=Lax` still sends the cookie on cross-site top-level `GET` navigations**, so a GET that changed state would be exploitable — hence S-1.
- **`SameSite` is "same site", not "same origin".** Any other host under the same registrable domain (a sibling or compromised subdomain) is *same-site* and can send the cookie. The Origin check (row 2) is what stops it. A host-only cookie (no `Domain`) plus the `__Host-` name prefix in production also prevents a sibling subdomain from planting or overwriting the session cookie.
- **Old browsers without SameSite support** rely on layers 2–4.
- **The `Origin` header cannot be forged by page JavaScript**; non-browser clients can set anything, but they do not hold a victim's cookie. Row 5 closes the "no Origin, but with a cookie" gap.
- **XSS on the Frontend defeats all of this** (the attacker's script runs *as* the Frontend). HttpOnly stops cookie theft but not actions performed by the script; a Content-Security-Policy is tracked as OD-15.
- **Single allowed origin.** If a second Frontend origin is ever needed, `FRONTEND_URL` must become a list and rows 1–4 compare against the list.
- A separate CSRF token (double-submit) is **not** used in Sprint 1; it becomes necessary if the cookie ever needs `SameSite=None` (OD-04).

#### 2.11.5 Express 5 behaviour these rules depend on (resolves C-2)

- **Routing is case-insensitive and tolerant of a trailing slash by default.** Guards, limiters and body parsers are therefore attached with `app.use("<mount path>", …)` — Express's own matching — and never by comparing the path string, otherwise `/API/V1/AUTH/login` could bypass them while still reaching the route. Inside such a mount `req.path === "/"` means "the exact path".
- Middleware that must not count as a route (limiters, guards) is mounted with `app.use`; routes are declared on routers.
- **Async handlers:** Express 5 forwards a rejected promise or a thrown error from an `async` handler to the error handler; no wrapper is needed. Handlers must still not swallow errors.
- **Routes cannot be listed with their full path** (no mount-path string on layers); see S-3 for the signature method.
- Route patterns use path-to-regexp v8 syntax (named parameters, no bare `*`); the auth routes are literal paths, so this is not exercised in Sprint 1.

### 2.12 CORS — [Decided]

| Setting | Value |
| --- | --- |
| Allowed origin | exactly `FRONTEND_URL` (one origin); others receive **no** CORS headers (implemented) |
| `credentials` | `true` |
| Methods | `GET, POST, OPTIONS` are what auth needs (the implemented list is a superset) |
| `allowedHeaders` | `Content-Type` (implemented) |
| `exposedHeaders` | `Retry-After` (implemented; confirmed readable in a real browser) |
| `maxAge` | 600 s (implemented) |
| Frontend requirement | every call uses `credentials: "include"` |

Note: `http://127.0.0.1:3000` is a *different origin* from `http://localhost:3000` and will be rejected. Developers must use `localhost`. With the optional same-origin development proxy (§2.14.2) CORS is not involved at all.

### 2.13 Logging and privacy — [Decided]

Never log passwords, password hashes, session tokens, verification tokens, cookies or full request bodies of auth routes. In development the mail stub may print the verification link; this must be disabled when `NODE_ENV=production`. Logs may contain user ids and event names (`auth.login.success`, `auth.login.failed`, `auth.register.compensation_failed`, `auth.integrity.missing_profile`, `auth.legacy_user_encountered`, …). Events about legacy or corrupted data carry ids and counts only, never field values.

### 2.14 Local development topology, proxy and client headers — [Decided · D-20]

#### 2.14.1 Default: direct, cross-origin (the tested topology)

Frontend `http://localhost:3000`, API `http://localhost:4000/api/v1`, CORS with credentials, `NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1`, `TRUST_PROXY` unset. Cookies ignore ports, so the two ports are the same *site* and `SameSite=Lax` works. The app must be opened through `localhost`, never `127.0.0.1`.

#### 2.14.2 Optional: same-origin development proxy (Next.js rewrites)

Not required. If a developer prefers it, these constraints keep every rule of this contract valid:

- Frontend `NEXT_PUBLIC_API_BASE_URL=/api/v1` (relative) and a Next.js rewrite from `/api/v1/:path*` to `http://localhost:4000/api/v1/:path*`.
- Backend `FRONTEND_URL` stays `http://localhost:3000` (the origin of the page in the browser) and `TRUST_PROXY=loopback` (§2.14.3).
- The proxy must pass `Origin`, `Referer`, `Cookie` and `Sec-Fetch-Site` through unchanged, return `Set-Cookie` to the browser and add `X-Forwarded-For`. **This is not assumed**; it is checked by AC-DEV-01 before the proxy is used.
- Effects: no CORS preflights; unsafe requests carry `Origin: http://localhost:3000` (guard row 1); `GET /auth/me` carries no `Origin`, so renewal relies on the second clause of `isFrontendInitiated` (§2.11.3 S-2); the session cookie is identical.
- This says nothing about production; the production topology is OD-04.

#### 2.14.3 `TRUST_PROXY` (resolves C-7)

Environment variable, **unset by default** = the API is not behind a proxy: `req.ip` is the socket address and `X-Forwarded-For` is ignored. Accepted values: `loopback` (trust a proxy on the same machine only) or a positive integer *N* (the number of trusted proxy hops). **Refused:** `true`, `*`, address lists and anything else, because trusting arbitrary proxies lets a client forge its IP and walk around the IP rate limits. The production value depends on how production is fronted, which is not specified (OD-04, OD-16) and not assumed. Task T-1b.

#### 2.14.4 Client request headers (resolves C-6)

The Frontend sends `Accept: application/json` on every request and `Content-Type: application/json` **only on requests that carry a body** (every unsafe request; the body is `{}` when there is nothing to send). A `GET` therefore carries no `Content-Type`, stays a CORS "simple" request and needs no preflight. §7.2 is updated accordingly; the current client still sets the header on `GET` and is corrected by task F-6.

---

## 3. Conventions

### 3.1 General

- JSON only; UTF-8. Field names `camelCase`. Dates are ISO-8601 UTC strings (`2026-11-09T18:10:01.269Z`). Ids are 24-char hex strings exposed as `id` (never `_id`).
- Emails are trimmed and lowercased before validation/storage/lookup. No provider-specific rewriting (e.g. Gmail dots).
- Request bodies are validated with a **strict** Zod schema: unknown keys → `400 VALIDATION_ERROR`, issue code `unrecognized_key`.
- `message` strings are **English** and for developers/logs; the Frontend shows Arabic text chosen by `error.code` and field-issue `code` (§7.7).
- All auth responses: `Cache-Control: no-store`.

### 3.2 Envelopes

```json
{ "success": true, "data": { }, "message": "Human readable English" }
```

```json
{ "success": false, "error": { "code": "SOME_CODE", "message": "English message", "details": { } } }
```

### 3.3 Validation error details (extends the existing handler)

`error.code = "VALIDATION_ERROR"`, HTTP 400, `details` is an array of field issues:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [
      { "path": "email", "code": "invalid_email", "message": "Invalid email address" },
      { "path": "subjects", "code": "too_few_items", "message": "At least 1 subject is required" }
    ]
  }
}
```

`path` uses dots and indexes (`subjects.2`). Field-issue `code` values (stable, the Frontend maps these to Arabic):

`required`, `invalid_type`, `too_short`, `too_long`, `invalid_format`, `invalid_email`, `invalid_phone`, `weak_password`, `invalid_enum`, `too_few_items`, `too_many_items`, `out_of_range`, `unrecognized_key`.

### 3.4 Error code registry

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Body failed validation (details = field issues) |
| `INVALID_JSON` | 400 | Malformed JSON *(existing)* |
| `VERIFICATION_TOKEN_INVALID` | 400 | Verification token unknown, malformed or already used |
| `VERIFICATION_TOKEN_EXPIRED` | 400 | Verification token past its 24 h lifetime |
| `UNAUTHENTICATED` | 401 | No session cookie, or it matches no session |
| `SESSION_EXPIRED` | 401 | Session found but expired or revoked |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password (identical for both) |
| `EMAIL_NOT_VERIFIED` | 403 | Correct credentials, account is `pending_verification` |
| `ACCOUNT_REJECTED` | 403 | Account is `rejected` (`details.reason` may be set) |
| `ACCOUNT_SUSPENDED` | 403 | Account is `suspended` (`details.reason` may be set) |
| `ACCOUNT_NOT_APPROVED` | 403 | Valid session, account is `pending_approval`, endpoint needs `approved` |
| `FORBIDDEN` | 403 | Valid session, wrong role |
| `ORIGIN_NOT_ALLOWED` | 403 | CSRF origin check failed |
| `NOT_FOUND` | 404 | Unknown route *(existing)* |
| `EMAIL_ALREADY_REGISTERED` | 409 | An account with this email already exists, in **any** status (including `pending_verification`); nothing is modified |
| `PAYLOAD_TOO_LARGE` | 413 | Body over the limit *(existing)* |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Write request without `Content-Type: application/json` |
| `RATE_LIMITED` | 429 | Rate limit hit (`details.retryAfterSeconds`) |
| `INTERNAL_SERVER_ERROR` | 500 | Unexpected failure *(existing; generic message)* |

---

## 4. Endpoints

Shared object — **AuthUser** (the only user shape ever returned; see §6.4 for what is excluded):

```json
{
  "id": "665f1c2e8b3a4d0012a1b2c3",
  "fullName": "Ahmed Mahmoud Ali",
  "email": "ahmed@example.com",
  "phone": "+201012345678",
  "role": "teacher",
  "status": "pending_approval",
  "emailVerified": true,
  "createdAt": "2026-11-09T18:10:01.269Z",
  "lastLoginAt": null,
  "teacherProfile": {
    "subjects": ["Mathematics", "Physics"],
    "gradeLevels": ["grade_10", "grade_11", "grade_12"],
    "yearsOfExperience": 8,
    "bio": "Secondary-school mathematics teacher focused on exam preparation."
  }
}
```

`teacherProfile` is present only when `role = teacher`; `phone` may be `null` for accounts that never provided one.

### 4.1 `POST /api/v1/auth/teacher/register` — request an email verification

| | |
| --- | --- |
| **Purpose** | Start a teacher registration: prove control of an email address. Creates a *pending registration* and emails a verification link. Creates **no user, no profile and no credential** (§2.9). |
| **Access** | Public. CSRF/origin check, JSON content type and rate limit apply. |
| **Auth required** | No session. If the request carries a session cookie it is ignored. |
| **Cookies** | None set. |

**Request body** (the only field; **no others allowed** — a password, name, role or any other field is `unrecognized_key`)

| Field | Type | Rules |
| --- | --- | --- |
| `email` | string | Trim + lowercase. Valid email, ≤ 254 characters. |

```json
{ "email": "ahmed@example.com" }
```

**Processing order:** the guard pipeline of §2.11.2 (origin → content type → IP rate limit → body parsing) → strict validation (`parseBody`) → *request step* of §2.9: if **any** user has the email (any status, legacy included, any case) do nothing; otherwise create or rotate the pending registration — only when the per-email limits allow (≥ 60 s since the last send, ≤ 5 sends per 24 h) — and send the Arabic email (best effort; a delivery failure is logged and does not change the response) → respond.

**Success — `202 Accepted`** (identical for every well-formed email, whether or not an account exists, a request is pending, or the limits stopped the send)

```json
{
  "success": true,
  "data": { "accepted": true },
  "message": "If this email can be used for registration, a verification email has been sent."
}
```

The Frontend therefore runs its own 60 s countdown on the resend button and never states that an email *was* sent unconditionally (§7.5).

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body; invalid email; any other field present (`unrecognized_key`) |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed |
| 413 | `PAYLOAD_TOO_LARGE` | Body over the auth limit |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong content type |
| 429 | `RATE_LIMITED` | Too many requests from this IP |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected failure |

There is **no** `409` here: a registered address is not disclosed (§2.9).

### 4.2 `POST /api/v1/auth/verify-email` — check the token (does not consume it)

| | |
| --- | --- |
| **Purpose** | Confirm that the token from the verification email is currently valid and tell the Frontend which email it belongs to, so the registration form can be shown. **Read-only: the token is not consumed and nothing is created.** |
| **Access** | Public. |
| **Auth required** | No. Does **not** create a session. |

The email contains `{FRONTEND_URL}/verify-email?token=<token>`. That Frontend page reads the token, removes it from the address bar, keeps it in memory only, and calls this endpoint with `POST` (never a `GET` link that mutates state).

**Request body**

| Field | Type | Rules |
| --- | --- | --- |
| `token` | string | Required, non-empty string. Any string that is not a currently valid token yields `VERIFICATION_TOKEN_INVALID`. |

```json
{ "token": "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE" }
```

**Behaviour:** hash the token → find the pending registration by `tokenHash` → none, **or a user now owns the email**: `VERIFICATION_TOKEN_INVALID`; `expiresAt` not in the future: `VERIFICATION_TOKEN_EXPIRED`; otherwise respond with the email. May be called repeatedly while the token is valid.

**Success — `200 OK`**

```json
{
  "success": true,
  "data": { "email": "ahmed@example.com", "role": "teacher" },
  "message": "Email verified. Complete your registration."
}
```

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body or `token` missing / not a string / empty / extra fields |
| 400 | `VERIFICATION_TOKEN_INVALID` | Unknown, malformed, superseded (a newer link was sent) or already used token |
| 400 | `VERIFICATION_TOKEN_EXPIRED` | Token older than 24 h |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong content type |
| 429 | `RATE_LIMITED` | Too many attempts from this IP |

Example — expired, `400`:

```json
{
  "success": false,
  "error": { "code": "VERIFICATION_TOKEN_EXPIRED", "message": "The verification link has expired. Request a new one." }
}
```

### 4.3 `POST /api/v1/auth/resend-verification` — send a new link

| | |
| --- | --- |
| **Purpose** | Send a new verification email for an email that has an open (or expired) registration request. It is the same operation as §4.1, with the answer `200`. |
| **Access** | Public. |
| **Auth required** | No. |

**Request body**

| Field | Type | Rules |
| --- | --- | --- |
| `email` | string | Trim + lowercase, valid email, ≤ 254 characters. No other field. |

```json
{ "email": "ahmed@example.com" }
```

**Behaviour (anti-enumeration):** the response is **always** the same `200` for any well-formed email. The server creates or rotates the pending registration (invalidating the previous token) and sends an email only when **no user has the email** and the per-email limits allow it (≥ 60 s since the last send, ≤ 5 sends per 24 h; the first request counts as the first send). The Frontend runs its own 60 s countdown on the button.

**Success — `200 OK`**

```json
{
  "success": true,
  "data": { "accepted": true },
  "message": "If this email can be used for registration, a verification email has been sent."
}
```

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body / invalid email / extra fields |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong content type |
| 429 | `RATE_LIMITED` | Per-IP limit exceeded (the per-email limit never produces an error) |

### 4.3a `POST /api/v1/auth/teacher/complete-registration` — create the account (new in v0.4)

| | |
| --- | --- |
| **Purpose** | Create the final `users` and `teacherProfiles` documents from the teacher's own data, after the mailbox was proven by the token (§2.9). Status becomes `pending_approval`. |
| **Access** | Public, but only a holder of a valid token can succeed. |
| **Auth required** | No session. Does **not** create one. |
| **Cookies** | None set. |

**Request body** (all fields required, no others allowed; the email is **not** a field: it comes from the token)

| Field | Type | Rules |
| --- | --- | --- |
| `token` | string | The verification token (non-empty string). |
| `fullName` | string | Trim and collapse inner whitespace. 3–100 characters, **at least two words**, only Unicode letters/marks, spaces, `.`, `'`, `-`. |
| `phone` | string | E.164: `+` then 8–15 digits, first digit 1–9 (`^\+[1-9]\d{7,14}$`). Not required to be unique. |
| `password` | string | 8–128 characters, ≥1 letter and ≥1 digit, not equal to the email's local part / the phone's digits (§2.7). Not trimmed. |
| `subjects` | string[] | 1–10 items after normalisation; each trimmed/whitespace-collapsed, 2–50 characters, letters/digits/space/`-`/`&`/`+`. Case-insensitive duplicates are removed silently. Free text for now (OD-07). |
| `gradeLevels` | string[] | 1–13 items, each one of `grade_1` … `grade_12`, `university`. Duplicates removed silently. |
| `yearsOfExperience` | integer | 0–60. Numeric strings are rejected (`invalid_type`). |
| `bio` | string | Trimmed, 20–500 characters, plain text (control characters other than newline are rejected). |

**Processing order:** the guard pipeline of §2.11.2 → strict validation → the *completion steps* of §2.9 (token lookup → email-owned check → policy checks → hash → insert profile → insert user → consume token). A validation error never consumes the token.

**Success — `201 Created`**

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "665f1c2e8b3a4d0012a1b2c3",
      "fullName": "Ahmed Mahmoud Ali",
      "email": "ahmed@example.com",
      "phone": "+201012345678",
      "role": "teacher",
      "status": "pending_approval",
      "emailVerified": true,
      "createdAt": "2026-11-09T18:10:01.269Z",
      "lastLoginAt": null,
      "teacherProfile": {
        "subjects": ["Mathematics", "Physics"],
        "gradeLevels": ["grade_10", "grade_11", "grade_12"],
        "yearsOfExperience": 8,
        "bio": "Secondary-school mathematics teacher focused on exam preparation."
      }
    }
  },
  "message": "Registration completed. Your account is waiting for approval."
}
```

`201` always means a **new** account was created; no session is created and no cookie is set. The teacher logs in afterwards (T-9) and lands on the pending-approval screen.

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body; any rule above (including `email`, `role`, `status` or any unknown key: `unrecognized_key`) |
| 400 | `VERIFICATION_TOKEN_INVALID` | Unknown, superseded, already used, or its email now belongs to a user |
| 400 | `VERIFICATION_TOKEN_EXPIRED` | Token older than 24 h |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed |
| 409 | `EMAIL_ALREADY_REGISTERED` | An account for this email was created meanwhile (race or earlier completion); nothing is modified |
| 413 / 415 | `PAYLOAD_TOO_LARGE` / `UNSUPPORTED_MEDIA_TYPE` | Transport |
| 429 | `RATE_LIMITED` | Per-IP limit exceeded |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected failure (including a profile or user insert failure, §2.9); **the token stays valid, so the same submission can be retried** |

### 4.4 `POST /api/v1/auth/login`

| | |
| --- | --- |
| **Purpose** | Authenticate with email and password and start a session. |
| **Access** | Public. |
| **Auth required** | No. Any session cookie in the request is revoked and replaced. |
| **Cookies** | Sets the session cookie (§2.4) on success only. |

**Request body**

| Field | Type | Rules |
| --- | --- | --- |
| `email` | string | Trim + lowercase, valid email, ≤ 254 characters. |
| `password` | string | Required string, 1–128 characters. No policy check. |

```json
{ "email": "ahmed@example.com", "password": "Correct-Horse-9" }
```

**Check order** (status is revealed only after the password is proven correct):
1. validate → 2. look up user by email (if absent, run a dummy hash verify) → 3. verify password → `INVALID_CREDENTIALS` for unknown email **or** wrong password (identical status, code, message, body) → 4. status gate: `pending_verification` → `EMAIL_NOT_VERIFIED`; `rejected` → `ACCOUNT_REJECTED`; `suspended` → `ACCOUNT_SUSPENDED`; `pending_approval` or `approved` → continue → 5. create session, update `lastLoginAt`, rehash password if parameters are outdated → 6. respond.

**Success — `200 OK`**, header `Set-Cookie: alnajah_sid=<opaque>; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800` (plus `Secure` in production)

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "665f1c2e8b3a4d0012a1b2c3",
      "fullName": "Ahmed Mahmoud Ali",
      "email": "ahmed@example.com",
      "phone": "+201012345678",
      "role": "teacher",
      "status": "pending_approval",
      "emailVerified": true,
      "createdAt": "2026-11-09T18:10:01.269Z",
      "lastLoginAt": "2026-11-09T19:00:00.000Z",
      "teacherProfile": {
        "subjects": ["Mathematics", "Physics"],
        "gradeLevels": ["grade_10", "grade_11", "grade_12"],
        "yearsOfExperience": 8,
        "bio": "Secondary-school mathematics teacher focused on exam preparation."
      }
    }
  },
  "message": "Logged in successfully"
}
```

A `pending_approval` teacher **does** get a session (so the Frontend can show the pending-approval screen), but it cannot use approved-only features (§5).

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` / `VALIDATION_ERROR` | Malformed body / missing or invalid fields |
| 401 | `INVALID_CREDENTIALS` | Unknown email or wrong password |
| 403 | `EMAIL_NOT_VERIFIED` | Credentials correct, account `pending_verification` |
| 403 | `ACCOUNT_REJECTED` | Credentials correct, account `rejected`; `details: { "reason": string \| null }` |
| 403 | `ACCOUNT_SUSPENDED` | Credentials correct, account `suspended`; `details: { "reason": string \| null }` |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed (also stops login CSRF) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong content type |
| 429 | `RATE_LIMITED` | Login throttle exceeded; `details: { "retryAfterSeconds": n }` |

Examples:

```json
{ "success": false, "error": { "code": "INVALID_CREDENTIALS", "message": "Invalid email or password" } }
```

```json
{
  "success": false,
  "error": {
    "code": "ACCOUNT_REJECTED",
    "message": "Your account application was not approved",
    "details": { "reason": "Could not verify teaching credentials." }
  }
}
```

`details.reason` is text written by an admin **for the user to read** (the admin UI must say so; OD-08).

### 4.5 `POST /api/v1/auth/logout`

| | |
| --- | --- |
| **Purpose** | End the current session. Idempotent. |
| **Access** | Works with or without a session. CSRF/origin check and JSON content type apply. |
| **Auth required** | No (a missing, expired or already-revoked session still gets `200` and a cleared cookie). |

**Request body:** `{}` (an empty object; the content-type header is mandatory, §2.11).

**Behaviour:** if the cookie matches a session, set `revokedAt`. Always send the clearing `Set-Cookie` (`Max-Age=0`).

**Success — `200 OK`**

```json
{ "success": true, "data": null, "message": "Logged out" }
```

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Malformed body |
| 403 | `ORIGIN_NOT_ALLOWED` | Origin check failed |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | Wrong content type |
| 429 | `RATE_LIMITED` | Per-IP limit exceeded |

### 4.6 `GET /api/v1/auth/me`

| | |
| --- | --- |
| **Purpose** | Return the authenticated user. Used by the Frontend at start-up and to refresh account status. |
| **Access** | Any valid session whose account is `pending_approval` or `approved`. |
| **Auth required** | Yes — session cookie. No request body. |

**Success — `200 OK`** (the session may be renewed and the cookie re-sent — only for Frontend-originated requests, §2.6.1 step 5 and §2.11.3 S-2)

```json
{
  "success": true,
  "data": {
    "user": {
      "id": "665f1c2e8b3a4d0012a1b2c3",
      "fullName": "Ahmed Mahmoud Ali",
      "email": "ahmed@example.com",
      "phone": "+201012345678",
      "role": "teacher",
      "status": "approved",
      "emailVerified": true,
      "createdAt": "2026-11-09T18:10:01.269Z",
      "lastLoginAt": "2026-11-09T19:00:00.000Z",
      "teacherProfile": {
        "subjects": ["Mathematics", "Physics"],
        "gradeLevels": ["grade_10", "grade_11", "grade_12"],
        "yearsOfExperience": 8,
        "bio": "Secondary-school mathematics teacher focused on exam preparation."
      }
    }
  },
  "message": "Success"
}
```

**Errors**

| HTTP | `error.code` | Condition |
| --- | --- | --- |
| 401 | `UNAUTHENTICATED` | No cookie, or the token matches no session. The cookie is cleared if present. |
| 401 | `SESSION_EXPIRED` | Session expired or revoked. The cookie is cleared. |
| 403 | `ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED` | The status changed since login. The server revokes the session and clears the cookie. |
| 429 | `RATE_LIMITED` | Per-IP limit exceeded |

Example — `401`:

```json
{ "success": false, "error": { "code": "SESSION_EXPIRED", "message": "Your session has expired. Please log in again." } }
```

---

## 5. Access control

### 5.1 Endpoint access summary

| Endpoint | Public | Session (`pending_approval` or `approved`) | Roles |
| --- | :---: | :---: | --- |
| `POST /auth/teacher/register` | ✅ | | — |
| `POST /auth/verify-email` | ✅ | | — |
| `POST /auth/resend-verification` | ✅ | | — |
| `POST /auth/teacher/complete-registration` | ✅ (needs a valid token) | | — |
| `POST /auth/login` | ✅ | | — |
| `POST /auth/logout` | ✅ (idempotent) | | — |
| `GET /auth/me` | | ✅ | any |

### 5.2 Reusable middleware semantics (for every later sprint)

Applied in this order; the first failing check answers.

| Middleware | Passes when | Otherwise |
| --- | --- | --- |
| `requireAuth` | The checks of §2.6.1 pass on **every** request: cookie shape, session found, not revoked, idle and absolute expiry, user exists, `passwordChangedAt`, and status `pending_approval` or `approved` (a user found `rejected`/`suspended` gets `403` and the session is revoked) | `401 UNAUTHENTICATED` / `401 SESSION_EXPIRED` |
| `requireRole(...roles)` | `user.role` is in the list | `403 FORBIDDEN` |
| `requireApproved` | `user.status === "approved"` | `403 ACCOUNT_NOT_APPROVED`, `details: { "status": "pending_approval" }` |

Typical stacks:

- Teacher feature: `requireAuth → requireRole("teacher") → requireApproved`
- Student feature: `requireAuth → requireRole("student") → requireApproved` (+ group-membership checks in Sprint 3)
- Admin feature: `requireAuth → requireRole("admin")` (admins are always `approved`)

**Server enforcement is the source of truth.** Frontend route guards (§7.4) only improve the experience.

---

## 6. Data model

Naming: collection names are explicit (`users`, `teacherProfiles`, `sessions`) — set them in the Mongoose schema options, because Mongoose would otherwise name the second one `teacherprofiles`. Timestamps (`createdAt`, `updatedAt`) are enabled on all three. **No models are created in this task.**

### 6.1 `users`

| Field | Type | Required | Notes |
| --- | --- | :---: | --- |
| `_id` | ObjectId | ✅ | |
| `fullName` | string | ✅ | Normalised (§4.1) |
| `email` | string | ✅ | Lowercased, ≤254. **Unique index.** |
| `phone` | string \| null | teacher: ✅ | E.164. Required for teachers (service + validator); optional for other roles. Not unique (OD-06). |
| `passwordHash` | string | ✅ | Argon2id encoded string. `select: false`. **Never returned.** |
| `passwordChangedAt` | Date | ✅ | Set at creation and on every password change; sessions older than this are invalid. |
| `role` | enum | ✅ | `admin` \| `teacher` \| `student`. **Immutable.** |
| `status` | enum | ✅ | `pending_verification` \| `pending_approval` \| `approved` \| `rejected` \| `suspended` |
| `statusReason` | string \| null | | Admin-written text shown to the user for `rejected`/`suspended`; max 500 chars |
| `statusChangedAt` | Date \| null | | |
| `statusChangedBy` | ObjectId \| null | | Admin user id (ref `users`). **Never returned.** |
| `emailVerifiedAt` | Date \| null | | `null` until verified |
| `emailVerification.tokenHash` | string \| null | | SHA-256 hex of the token. `select: false`. Cleared after use. |
| `emailVerification.expiresAt` | Date \| null | | `now + 24 h` when issued |
| `emailVerification.lastSentAt` | Date \| null | | For the 60 s cooldown |
| `emailVerification.sendCount` | number | | Sends inside the current 24 h window |
| `emailVerification.windowStartedAt` | Date \| null | | Start of the 24 h window |
| `lastLoginAt` | Date \| null | | |
| `schemaVersion` | number | ✅ | Always `1` for documents written by the Sprint 1 models. It is the marker that separates them from the pre-existing `users` data (§6.5); every update, sweep and delete is restricted to documents that carry it. **Never returned.** |
| `createdAt`, `updatedAt` | Date | ✅ | Automatic |

**Indexes**

| Index | Options | Purpose |
| --- | --- | --- |
| `{ email: 1 }` | **unique** | Duplicate-email guard (race-safe), login lookup |
| `{ "emailVerification.tokenHash": 1 }` | unique, partial: only where `tokenHash` is a string | Token lookup |
| `{ role: 1, status: 1, createdAt: -1 }` | | Admin "pending teachers" queue (Sprint 2) |

Embedding the verification state in `users` avoids a fourth collection; only one token is valid at a time by design.

### 6.2 `teacherProfiles`

| Field | Type | Required | Notes |
| --- | --- | :---: | --- |
| `_id` | ObjectId | ✅ | |
| `userId` | ObjectId (ref `users`) | ✅ | One-to-one with a `teacher` user. **Unique index.** |
| `subjects` | string[] | ✅ | 1–10, normalised, de-duplicated |
| `gradeLevels` | enum[] | ✅ | 1–13 of `grade_1`…`grade_12`, `university`; unique |
| `yearsOfExperience` | number (int) | ✅ | 0–60 |
| `bio` | string | ✅ | 20–500 characters, plain text |
| `schemaVersion` | number | ✅ | Always `1` (same purpose as on `users`, §6.5). **Never returned.** |
| `createdAt`, `updatedAt` | Date | ✅ | Automatic |

**Indexes:** `{ userId: 1 }` unique. No search indexes yet (added with the feature that needs them).

Approval state is **not** duplicated here; it is `users.status`.

### 6.3 `sessions` (required by the session strategy, D-13)

| Field | Type | Required | Notes |
| --- | --- | :---: | --- |
| `_id` | ObjectId | ✅ | |
| `userId` | ObjectId (ref `users`) | ✅ | |
| `tokenHash` | string | ✅ | SHA-256 hex of the cookie token. **Unique index.** Never returned. |
| `createdAt` | Date | ✅ | |
| `lastUsedAt` | Date | ✅ | Updated at most once per hour |
| `expiresAt` | Date | ✅ | Idle expiry (`lastUsedAt + 7 d`, capped by `absoluteExpiresAt`). **Authoritative:** compared with the server clock on every authenticated request (§2.6.1); the TTL index only deletes dead documents |
| `absoluteExpiresAt` | Date | ✅ | `createdAt + 30 d`, never extended |
| `revokedAt` | Date \| null | | Set on logout/admin action |
| `userAgent` | string \| null | | Truncated to 256 characters |
| `ip` | string \| null | | Last-seen IP for security review; retention = session lifetime (privacy note in OD-14) |

**Indexes:** `{ tokenHash: 1 }` unique; `{ userId: 1 }`; TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 86400` (**cleanup only** — never used to decide whether a session is valid, §2.6.1).

### 6.3a `pendingRegistrations` (new in v0.4, decision D-21)

An email-ownership challenge that has not been completed. It is **not a user**: it cannot log in, has no password and no profile.

| Field | Type | Required | Notes |
| --- | --- | :---: | --- |
| `_id` | ObjectId | ✅ | |
| `email` | string | ✅ | Lowercased, ≤254. **Unique index.** At most one open request per email |
| `role` | enum | ✅ | `teacher` (the student flow arrives in Sprint 3) |
| `tokenHash` | string | ✅ | SHA-256 hex of the emailed token. **Unique index.** `select: false`. Never returned |
| `expiresAt` | Date | ✅ | `now + EMAIL_VERIFICATION_TTL_HOURS` when the token is issued. **Authoritative:** compared with the server clock on every use; the TTL index only deletes dead documents |
| `lastSentAt` | Date | ✅ | For the 60 s cooldown |
| `sendCount` | number | ✅ | Sends inside the current 24 h window (the first send counts) |
| `windowStartedAt` | Date | ✅ | Start of the 24 h window |
| `schemaVersion` | number | ✅ | Always `1`. Every update and delete is restricted to documents that carry it (§6.5). **Never returned** |
| `createdAt`, `updatedAt` | Date | ✅ | Automatic |

There is **deliberately no** `passwordHash`, `fullName`, `phone`, profile field or user reference (I-3).

**Indexes** (all created only by `db:ensure-indexes`, §6.5 R-DB4)

| Index | Options | Purpose |
| --- | --- | --- |
| `{ email: 1 }` | **unique** | One open request per email; race-safe create |
| `{ tokenHash: 1 }` | **unique** | Token lookup; no two requests share a token |
| `{ expiresAt: 1 }` | TTL `expireAfterSeconds: 86400` | **Cleanup only**; never used to decide validity |

### 6.4 Fields that must never reach the Frontend

| Source | Never returned |
| --- | --- |
| `users` | `passwordHash`, `passwordChangedAt`, `emailVerification.*` (token hash, expiry, counters), `statusChangedBy`, `statusChangedAt`, `statusReason` (except as `details.reason` in the `ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED` login/me error), `schemaVersion`, `updatedAt`, `__v`, `_id` (exposed as `id`) |
| `teacherProfiles` | `_id`, `userId`, `schemaVersion`, `updatedAt`, `__v` (the profile is returned only as the nested `teacherProfile` summary) |
| `sessions` | the whole document: `tokenHash`, `ip`, `userAgent`, expiry fields |
| `pendingRegistrations` | the whole document: `tokenHash`, `schemaVersion`, expiry and counters (the email is shown to the holder of the token only, by `verify-email`) |
| anywhere | the raw session token, the raw verification token (it exists only in the email), password hashes and plaintext passwords, stack traces, database error text |

Rules: responses are produced by an explicit **allow-list mapper** (`toAuthUser`), never by serialising a Mongoose document; sensitive schema paths use `select: false`; `phone` and `email` are returned only to the account owner.

### 6.5 Existing data and database safety — [Decided · D-18]

**Fact (2026-11-09).** The local development database is `alnajah_dev`, and it **already contains a collection named `users`** that was not created by this project's code; its contents and indexes are unknown (they have never been read by this project). Every implementation task that touches the database must follow the rules below. They exist so that the work cannot damage data it does not own.

**R-DB1 — Inspect first, read-only.** Before any model is used against `alnajah_dev`, a read-only inspection (task T-5a) reports: the document count; every index (name, keys, options such as `unique`, `partialFilterExpression`, `collation`); a census of **field names and value types** over a bounded sample (at most 20 documents) — **never field values**, because they may be personal data; and conflicts with the indexes this contract needs (§6.1). Typical conflicts: an existing unique index on another field (documents without that field would all collide on `null`), or an existing `email` index with different options. The report is reviewed by the owner before R-DB4.

**R-DB2 — Never delete automatically.** No code path may `drop` the collection, drop an index, call `deleteMany` over it, call Mongoose's `syncIndexes()` (it drops indexes that are not in the schema) or recreate the collection. A maintenance command may delete only individual documents that carry the Sprint 1 marker (R-DB3) and match its narrow criteria (§2.9).

**R-DB3 — Never overwrite existing users.** Registration is an **insert only** (no upsert, no `replaceOne`, no update keyed by email). Updates are by `_id` and only on documents with `schemaVersion = 1`, the marker every document written by the Sprint 1 models carries (§6.1, §6.2). Documents without it are **legacy**: they are never modified, deleted or returned to a client. A legacy document with the same email blocks that email (registration → `409`); a login that finds one answers `401 INVALID_CREDENTIALS` without crashing on missing fields and logs `auth.legacy_user_encountered` (id and count only, no values).

**R-DB4 — Create indexes safely.** Automatic index building is disabled outside the test environment for the three collections. Required indexes are created by one explicit, idempotent command (`npm run db:ensure-indexes`, T-5a) that only **creates missing indexes**: it never drops or alters one, and it aborts with a clear report — changing nothing — when a required index already exists with different options or when creating a unique index fails because of duplicates. It runs only after the owner has reviewed the R-DB1 report. A local export of `alnajah_dev` before the first run is recommended.

**R-DB5 — Test and development databases are separate.** Automated tests use only `alnajah_test`; the guard (T-12) refuses any other name. `alnajah_dev` is never used by automated tests. Starting the development server against `alnajah_dev` with the new models is allowed only after R-DB1 – R-DB4.

**R-DB6 — Plain ASCII identifiers.** Database, collection, index and field names and environment variable names use only `A–Z a–z 0–9 _` (database names may also contain `-`). No zero-width or bidirectional-control characters (U+200B–U+200F, U+202A–U+202E, U+2060–U+2069, U+FEFF, U+00AD, U+061C) may appear inside or next to them. The test-database guard already enforces `^[A-Za-z0-9][A-Za-z0-9_-]*_test$`; AC-DB-07 scans the repository. A scan of the current repository (63 files) found none.

---

## 7. Frontend integration contract

### 7.1 TypeScript interfaces

Place in `front/src/features/auth/types.ts` (suggested). They mirror this document 1:1.

```ts
export type UserRole = "admin" | "teacher" | "student";

export type AccountStatus =
  | "pending_verification"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "suspended";

/** Every status can occur on a teacher account; the alias lets teacher-only UI import a teacher-named type. */
export type TeacherApprovalStatus = AccountStatus;

export type GradeLevel =
  | `grade_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`
  | "university";

/** POST /auth/teacher/register — the ONLY field (§4.1). */
export interface RegisterTeacherRequest {
  email: string;
}

/** data of register (202) and resend-verification (200): always { accepted: true } (§4.1, §4.3). */
export interface RegisterTeacherResponse {
  accepted: boolean;
}

/** POST /auth/teacher/complete-registration (§4.3a). The email is not a field: it comes from the token. */
export interface CompleteTeacherRegistrationRequest {
  token: string;
  fullName: string;
  phone: string; // E.164, e.g. "+201012345678"
  password: string;
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number; // integer 0–60
  bio: string; // 20–500 chars, plain text
}
// data of complete-registration (201) is AuthResponse: status "pending_approval", emailVerified true.

export interface LoginRequest {
  email: string;
  password: string;
}

export interface VerifyEmailRequest {
  token: string;
}

export interface ResendVerificationRequest {
  email: string;
}

export interface TeacherProfileSummary {
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string; // ISO-8601
  lastLoginAt: string | null;
  teacherProfile?: TeacherProfileSummary; // only when role === "teacher"
}

/** `data` of register, login and me responses. */
export interface AuthResponse {
  user: AuthUser;
}

/** data of verify-email (§4.2): the email the token was sent to. The token is NOT consumed. */
export interface VerifyEmailResponse {
  email: string;
  role: "teacher";
}

/** `data` of the resend-verification response (§4.3): always `{ accepted: true }` (same shape as `RegisterTeacherResponse`). */
export interface ResendVerificationResponse {
  accepted: boolean;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  message: string;
}

export type FieldIssueCode =
  | "required" | "invalid_type" | "too_short" | "too_long" | "invalid_format"
  | "invalid_email" | "invalid_phone" | "weak_password" | "invalid_enum"
  | "too_few_items" | "too_many_items" | "out_of_range" | "unrecognized_key";

export interface ApiFieldIssue {
  path: string; // "email", "subjects.2"
  code: FieldIssueCode;
  message: string; // English, for logs only
}

export type ApiErrorCode =
  | "VALIDATION_ERROR" | "INVALID_JSON" | "VERIFICATION_TOKEN_INVALID"
  | "VERIFICATION_TOKEN_EXPIRED" | "UNAUTHENTICATED" | "SESSION_EXPIRED"
  | "INVALID_CREDENTIALS" | "EMAIL_NOT_VERIFIED" | "ACCOUNT_REJECTED"
  | "ACCOUNT_SUSPENDED" | "ACCOUNT_NOT_APPROVED" | "FORBIDDEN"
  | "ORIGIN_NOT_ALLOWED" | "NOT_FOUND" | "EMAIL_ALREADY_REGISTERED"
  | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "RATE_LIMITED"
  | "INTERNAL_SERVER_ERROR"
  | "NETWORK_ERROR"; // client-side only: fetch rejected / no response

/** Wire format of every error response. */
export interface ApiErrorResponse {
  success: false;
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

/** What the API client throws. */
export interface ApiError {
  status: number; // HTTP status, 0 for NETWORK_ERROR
  code: ApiErrorCode;
  message: string;
  details?: ApiFieldIssue[] | AccountBlockedDetails | RateLimitedDetails | NotApprovedDetails;
}

export interface AccountBlockedDetails { reason: string | null }
export interface RateLimitedDetails { retryAfterSeconds: number }
export interface NotApprovedDetails { status: AccountStatus }
```

### 7.2 API client rules

- Base URL is `env.apiBaseUrl` (`NEXT_PUBLIC_API_BASE_URL`, default `http://localhost:4000/api/v1`; a relative `/api/v1` is valid with the optional development proxy, §2.14.2).
- Every request: `credentials: "include"` and `Accept: application/json`. **`Content-Type: application/json` is sent on requests that carry a body** — every write request, whose body is `{}` when there is nothing to send (§2.14.4). A `GET` carries no body and no `Content-Type`, so it stays a CORS simple request. Never store tokens in `localStorage`/`sessionStorage` — there is nothing to store.
- Parse the envelope; on `success: false` throw `ApiError`; on a rejected `fetch` throw `ApiError` with `code: "NETWORK_ERROR"`, `status: 0`.
- Open the app via `http://localhost:3000` (not `127.0.0.1`).
- All text shown to the user comes from the Arabic message catalogue (§12); the server's English `message` is never displayed.

### 7.3 Authentication state

```ts
type AuthState =
  | { status: "loading"; user: null }                       // first GET /auth/me in flight
  | { status: "unauthenticated"; user: null; reason?: "expired" | "logged_out" }
  | { status: "authenticated"; user: AuthUser };            // status is pending_approval or approved
```

- On app start call `GET /auth/me` once. `200` → `authenticated`; `401` → `unauthenticated` (reason `expired` only for `SESSION_EXPIRED`).
- `rejected`, `suspended` and `pending_verification` users never reach `authenticated` — they have no session.
- State lives in one provider (React context); screens read it through a `useAuth()` hook. Refresh the user with `GET /auth/me` on window focus and after any `403 ACCOUNT_NOT_APPROVED` (an admin may have approved the teacher meanwhile).

### 7.4 Routes, guards and post-login redirects

Proposed Frontend routes (names are part of the contract so emails and redirects agree):

| Route | Purpose | Who may see it |
| --- | --- | --- |
| `/login` | Login form | Anyone; authenticated users are redirected to their home |
| `/register/teacher` | Teacher registration, step 1: **email form only** (v0.4) | Anyone not authenticated |
| `/register/teacher/check-email` | "Check your email" after registration (receives the email from router state) | Anyone |
| `/verify-email` | Landing page for the emailed link (`?token=`): checks the token, then shows the **complete-registration form** (v0.4) | Anyone |
| `/teacher/pending-approval` | Waiting-for-approval screen | `teacher` + `pending_approval` |
| `/teacher` | Teacher home (placeholder in Sprint 1) | `teacher` + `approved` |
| `/admin`, `/student` | Role homes (placeholders; real content in later sprints) | `admin` / `student` + `approved` |

**Where login sends the user** (`next` is honoured only if it is a same-origin relative path starting with a single `/`, and the user is allowed to see it; otherwise ignored):

| Result of `POST /auth/login` | Destination / UI |
| --- | --- |
| `200`, `teacher` + `approved` | `/teacher` |
| `200`, `teacher` + `pending_approval` | `/teacher/pending-approval` |
| `200`, `admin` | `/admin` |
| `200`, `student` + `approved` | `/student` |
| `403 EMAIL_NOT_VERIFIED` | Stay on `/login`, show the **pending-verification notice** (§7.5) |
| `403 ACCOUNT_REJECTED` | Stay on `/login`, show the **rejected notice** |
| `403 ACCOUNT_SUSPENDED` | Stay on `/login`, show the **suspended notice** |
| `401 INVALID_CREDENTIALS` | Stay on `/login`, form-level error |

**Guards** (client side, mirror of §5.2):

| Situation | Action |
| --- | --- |
| Not authenticated, protected route | Redirect to `/login?next=<path>` |
| `teacher` + `pending_approval` opens `/teacher/*` | Redirect to `/teacher/pending-approval` |
| Authenticated user opens a route of another role | Redirect to own home |
| `approved` teacher opens `/teacher/pending-approval` | Redirect to `/teacher` |

### 7.4a Email-first registration screens (v0.4)

| Route | Content | States |
| --- | --- | --- |
| `/register/teacher` | **Email form only** (one field). No password, no profile fields | idle, submitting, field error (Arabic), rate limited (countdown), network error |
| `/register/teacher/check-email` | "Check your email" with the address held in memory only, and the resend button (60 s countdown, starts cooling) | the address unknown after a reload → asks for it |
| `/verify-email?token=…` | Reads the token once, removes it from the address bar (`history.replaceState`), calls `POST /auth/verify-email`; on success shows the **complete registration form** for the email returned (read-only, `dir="ltr"`) | `loading`, `form`, `submitting`, `field errors`, `done` (pending approval), `expired` (+ resend form), `invalid` (+ link to start again and to login), `exists` (`409`: "log in"), `rate limited`, `network` |

The complete-registration form holds: full name, phone, password, password confirmation, subjects, grade levels, years of experience, biography. The token is kept **in memory only** (never in `localStorage`, `sessionStorage`, a cookie, a URL or a log); a reload loses it and the person opens the emailed link again. On `201` the page shows the pending-approval message and a link to `/login`; it does **not** pretend the person is logged in.

### 7.5 Status screens (Arabic copy is a suggestion for the designers)

| UI | Shown when | Content |
| --- | --- | --- |
| **Request your link** (`/register/teacher`) | Start of registration | One field: "البريد الإلكتروني" and "إرسال رابط التفعيل". Text: "سنرسل إلى بريدك رابطًا لإكمال التسجيل." |
| **Check your email** (`/register/teacher/check-email`) | After `202` from register | "تحقق من بريدك الإلكتروني. إن كان بإمكان استخدام `{email}` للتسجيل فقد أرسلنا إليه رابطًا لإكمال التسجيل. إن كان لديك حساب فسجّل الدخول." + "إعادة إرسال" button (60 s countdown). Never states unconditionally that an email was sent |
| **Verify and complete** (`/verify-email`) | Landing page | `loading` while checking; success → "تم التحقق من بريدك `{email}`. أكمل بياناتك لإنشاء حسابك." + the form; `VERIFICATION_TOKEN_EXPIRED` → "انتهت صلاحية الرابط" + a form asking for the email to request a new link; `VERIFICATION_TOKEN_INVALID` → "الرابط غير صالح أو سبق استخدامه. اطلب رابطًا جديدًا، أو سجّل الدخول إن كان لديك حساب." |
| **Registration done** (`/verify-email`, after `201`) | Completion succeeded | "تم إنشاء حسابك. حسابك الآن قيد مراجعة الإدارة. يمكنك تسجيل الدخول لمتابعة حالة طلبك." + "تسجيل الدخول" link |
| **Already registered** (`409` on completion) | An account exists for the email | "لديك حساب بهذا البريد بالفعل. سجّل الدخول." |
| **Pending verification notice** (on `/login`) | `403 EMAIL_NOT_VERIFIED` (students and legacy data only; teachers are never in this state) | "لم يتم تفعيل بريدك الإلكتروني بعد." |
| **Pending approval** (`/teacher/pending-approval`) | `teacher` + `pending_approval` | "حسابك قيد مراجعة الإدارة. سنتيح لك الميزات فور الموافقة." + a "تحديث الحالة" button (calls `GET /auth/me`) + logout |
| **Rejected notice** (on `/login`) | `403 ACCOUNT_REJECTED` | "لم تتم الموافقة على طلب انضمامك." + `details.reason` if not `null` + support contact. No re-apply action until OD-08 is decided. |
| **Suspended notice** (on `/login`) | `403 ACCOUNT_SUSPENDED` | "تم إيقاف حسابك مؤقتًا." + reason if present + support contact |

### 7.6 Session expiration behaviour

- Any API response `401 SESSION_EXPIRED` or `401 UNAUTHENTICATED` (except from `POST /auth/login` and the initial `GET /auth/me`) → clear the auth state, redirect to `/login?reason=session_expired&next=<current path>`, show a one-time message "انتهت جلستك، يرجى تسجيل الدخول مرة أخرى". No automatic retry of the failed request.
- `403 ACCOUNT_SUSPENDED` / `ACCOUNT_REJECTED` on an authenticated call → clear state, go to `/login` and show the matching notice.
- `403 ACCOUNT_NOT_APPROVED` → refresh via `GET /auth/me`, then apply the guards (§7.4).
- Logging out in one tab is noticed by other tabs on their next request (a `BroadcastChannel` is optional polish, not required).
- A form the user was filling is not preserved across an expired session in Sprint 1.

### 7.7 Loading and error states

| Situation | Behaviour |
| --- | --- |
| Initial `GET /auth/me` | Full-page `Spinner`; render nothing role-specific until resolved (avoids a flash of the wrong screen) |
| Form submit in flight | Submit button `loading` (disabled, spinner), inputs read-only; prevent double submit |
| `VALIDATION_ERROR` | Map each `details[].path` to its field and show the Arabic text for `details[].code`; focus the first invalid field. Client-side validation must follow the same rules, but the server result always wins |
| `EMAIL_ALREADY_REGISTERED` | Field error on `email` with two actions: a link to `/login`, and "لم يصلك رابط التفعيل؟ أعد الإرسال" which calls resend-verification for that email (the mailbox owner's way forward when the existing account is still unverified, §2.9) |
| `INVALID_CREDENTIALS` | One form-level message ("البريد الإلكتروني أو كلمة المرور غير صحيحة"); never say which one is wrong |
| `RATE_LIMITED` | Disable the submit button and show a countdown from `details.retryAfterSeconds` |
| `NETWORK_ERROR` | Banner "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى" + retry; keep form values |
| `INTERNAL_SERVER_ERROR` / unknown | Generic banner "حدث خطأ غير متوقع"; never display `error.message` from the server |
| Success after register / resend | Navigate to or show the check-your-email state; success banners auto-dismiss, errors do not |

Message catalogue: keep one file (suggested `front/src/features/auth/messages.ts`) mapping `ApiErrorCode` and `FieldIssueCode` to Arabic strings. The server's English `message` is never shown to users.

Security notes for the Frontend: render `fullName`, `bio` and `subjects` as text only (no `dangerouslySetInnerHTML`); on `/verify-email` strip the token from the URL with `history.replaceState` right after reading it and send `Referrer-Policy: no-referrer` for that page.

---

## 8. Acceptance criteria

Each item must become an automated test (Supertest + Vitest) unless marked **[manual]**. "DB" means an assertion on the stored document. Auth tests need a database: they run **only** against the dedicated local database `alnajah_test` (§6.5, D-18; the guard is task T-12) and never against `alnajah_dev`.

### 8.1 Registration request (v0.4)

- **AC-REG-01 Success.** *Given* a valid `{ email }`, *when* `POST /auth/teacher/register`, *then* `202 { accepted: true }` and **no** `Set-Cookie`. DB: exactly one `pendingRegistrations` document (`email`, a SHA-256 `tokenHash`, `expiresAt`, `lastSentAt`, `sendCount = 1`, `windowStartedAt`, `schemaVersion = 1`); **no** `users`, **no** `teacherProfiles`, **no** `sessions`; one verification email was handed to the mailer; the response contains none of the token, its hash or any user field.
- **AC-REG-02 Normalisation.** `"  Ahmed@Example.COM "` is stored as `ahmed@example.com`.
- **AC-REG-03 Generic answer (enumeration).** The status, headers and body are byte-identical for: a new email, an email with an open request (inside its cooldown), and an email of an existing user in **every** status and of a legacy document (any letter case). For the last group no email is sent, nothing is created, and the existing document is byte-identical afterwards.
- **AC-REG-04 Per-email limits.** A second request within 60 s answers `202` and sends nothing; the 6th send within 24 h sends nothing; after 24 h the window reopens; a send after 60 s replaces the token (the older link stops working).
- **AC-REG-05 Concurrency.** Several simultaneous requests for one new email produce exactly one pending document and exactly one email.
- **AC-REG-06 Validation.** `email` missing → `required`; `"not-an-email"` → `invalid_email`; 255 characters → `too_long`; **any other field** — `password`, `fullName`, `phone`, `role`, `status`, … — → `400 VALIDATION_ERROR` with `unrecognized_key` at that key, and **nothing is created or stored** (a password sent here is never persisted or logged).
- **AC-REG-07 Transport rules.** Wrong `Content-Type` → `415`; `Origin: http://evil.example` → `403 ORIGIN_NOT_ALLOWED`; malformed JSON → `400 INVALID_JSON`; the 6th request from one IP within an hour → `429 RATE_LIMITED` with `details.retryAfterSeconds`.
- **AC-REG-08 Mail failure.** If the mailer throws, the response is still `202` and the failure is logged without the token, the address or the link; a later resend recovers.
- **AC-REG-09 A pending request never reserves an address.** After `expiresAt`, a new request for the same email succeeds (a new token replaces the record) and the old token answers `VERIFICATION_TOKEN_EXPIRED` or `INVALID`; a user is never blocked, replaced or modified by a pending record.
- **AC-REG-10 Failure of the pending write.** If the pending insert fails for a non-duplicate reason the response is `500`, nothing exists and nothing is sent; a duplicate-key error (race) is handled as "an open request exists".
- **AC-REG-12 Orphan sweeper (T-10).** *Given* an orphan profile older than 24 h, one younger than 24 h, and a profile with a user: the command deletes only the first; running it twice is harmless; a `teacher` user without a profile is **reported and not deleted**; output contains counts and ids only.
- **AC-REG-13 Corrupted teacher.** A `teacher` user with no profile that logs in with the correct password → `500 INTERNAL_SERVER_ERROR` and a log event `auth.integrity.missing_profile`; no session is created.
- **AC-REG-14 Cleanup is only cleanup.** The TTL index on `pendingRegistrations.expiresAt` exists with `expireAfterSeconds: 86400` and is not used to decide validity: an expired document that still exists answers `VERIFICATION_TOKEN_EXPIRED`.

### 8.2 Email verification check (v0.4)

- **AC-VER-01 Success.** *Given* an open request and its token, `POST /auth/verify-email` → `200 { email, role: "teacher" }`; no `Set-Cookie`; the database is **byte-identical** afterwards (the token is not consumed) and the same call succeeds again.
- **AC-VER-02 Invalid.** A random 43-character string, a malformed string, a very long string, a token superseded by a newer link, the stored hash presented as a token, and a token whose email now belongs to a user → `400 VERIFICATION_TOKEN_INVALID`, no change.
- **AC-VER-03 Expired.** A token whose `expiresAt` is not in the future (boundary: valid 1 ms before, expired at the instant) → `400 VERIFICATION_TOKEN_EXPIRED`, no change.
- **AC-VER-04 Validation.** Missing / non-string / empty `token`, or any extra field → `400 VALIDATION_ERROR`.
- **AC-VER-05 Token storage.** The stored value is the SHA-256 of the emailed token, never the token; the raw token is in no document, response or log line.
- **AC-VER-06 Never by GET.** `GET /auth/verify-email` (with or without `?token=`, with a method-override header) → `404 NOT_FOUND`, no change; a token in the query string of the `POST` is ignored.
- **AC-VER-07 No session.** Nothing in verification creates a session or a cookie.
- **AC-VER-08 Resend.** For an email with an open request the endpoint answers `200`, a new email is sent after the cooldown, the old token stops working and the new one works; the `200` is byte-identical for an unknown email, an email of an existing user and an open request; no email for the first two; a second resend within 60 s sends none; the 6th send within 24 h sends none; the 6th request from one IP within an hour → `429`; simultaneous resends send one email; the email attempt is not awaited (the response does not wait for the mailer).

### 8.2b Completion (v0.4)

- **AC-CMP-01 Success.** *Given* a valid token and a valid body, `201`; `user.role = "teacher"`, `status = "pending_approval"`, `emailVerified = true`, the profile fields; **no** `Set-Cookie`, no session. DB: one `users` and one `teacherProfiles` document linked by `userId`; the pending record is deleted; `emailVerifiedAt` is set; the response contains none of `passwordHash`, `emailVerification`, `_id`, the token or its hash.
- **AC-CMP-02 Credentials come from the completer.** The stored `passwordHash` is an Argon2id string of the password **submitted at completion**, does not contain the plaintext, and two completions with the same password produce different hashes; `email` is taken from the token, never from the body.
- **AC-CMP-03 Normalisation.** Names are whitespace-collapsed, `subjects` (case-insensitive) and `gradeLevels` are stored once; the email is the lower-cased one of the token.
- **AC-CMP-04 Invalid fields** (each returns `400 VALIDATION_ERROR` with the listed `path` and `code`, creates nothing and **does not consume the token**):

  | Input | `path` | `code` |
  | --- | --- | --- |
  | `token` missing | `token` | `required` |
  | `fullName` missing | `fullName` | `required` |
  | `fullName` one word / 2 chars / 101 chars / contains digits | `fullName` | `invalid_format` / `too_short` / `too_long` / `invalid_format` |
  | `phone` = `"0101234567"` (no `+`) | `phone` | `invalid_phone` |
  | `password` = `"short1"` / `"allletters"` / 129 chars | `password` | `too_short` / `weak_password` / `too_long` |
  | `password` equal to the email's local part | `password` | `weak_password` |
  | `subjects` = `[]` / 11 items | `subjects` | `too_few_items` / `too_many_items` |
  | `gradeLevels` contains `"grade_13"` | `gradeLevels.0` | `invalid_enum` |
  | `yearsOfExperience` = `-1` / `61` / `"5"` / `2.5` | `yearsOfExperience` | `out_of_range` / `out_of_range` / `invalid_type` / `invalid_type` |
  | `bio` 19 chars / 501 chars | `bio` | `too_short` / `too_long` |
  | `email`, `role`, `status` or any unknown key | that key | `unrecognized_key` |

- **AC-CMP-05 Token errors.** Unknown / used / superseded token → `400 VERIFICATION_TOKEN_INVALID`; expired → `400 VERIFICATION_TOKEN_EXPIRED`; nothing is created, nothing is hashed (the hasher is not called for a bad token or a bad body).
- **AC-CMP-06 Single use.** After a success the same token answers `INVALID` on both `verify-email` and `complete-registration`; a second completion creates nothing.
- **AC-CMP-07 Concurrency.** N simultaneous completions with one token produce exactly one `201`; every other answer is `409 EMAIL_ALREADY_REGISTERED` or `400 VERIFICATION_TOKEN_INVALID`; exactly one user and one profile exist.
- **AC-CMP-08 Existing account.** When a user (any status, or a legacy document, any case) owns the email, completion answers `409 EMAIL_ALREADY_REGISTERED` (or `INVALID` when the token is checked first), creates nothing and leaves the existing document byte-identical.
- **AC-CMP-09 Failure handling without transactions (§2.9).** With fault injection on the standalone test database:
  - **(a)** the profile insert fails → `500`; no profile, no user; **the same token then completes successfully**;
  - **(b)** the user insert fails for a non-duplicate reason → the compensating delete runs, `500`, no profile and no user remain; **the same token then completes successfully**;
  - **(c)** as (b) and the compensating delete fails on all three attempts → still `500`, exactly one `auth.register.compensation_failed` event with the profile id and user id and **none** of email, name, phone, password or token; an orphan profile remains; the same token then completes successfully (a fresh user id and profile);
  - **(d)** a duplicate-key error on the user insert → compensation runs, `409`, no extra profile;
  - **(e)** the pending-record deletion fails after the user was created → still `201`; the token then answers `INVALID` and no second user can be created.
  In every case invariant I-1 holds.
- **AC-CMP-10 Transport rules.** Wrong `Content-Type` → `415`; foreign `Origin` → `403`; malformed JSON → `400`; a body over 16 KB → `413`; the 21st request from one IP within an hour → `429`.
- **AC-CMP-11 Sensitive data.** No response, header or log line contains a password, a token, its hash, a verification link or a cookie; log events carry ids and class names only.

### 8.2c RB-1 — attack criteria (the proof that the blocker is resolved)

- **AC-RB1-01 Attacker requests the victim's email.** After the request: no `users` document, no `teacherProfiles` document and no `sessions` document exists for that email; the only stored data is the pending record (email, token hash, bookkeeping); the response is the generic `202`.
- **AC-RB1-02 The attacker cannot choose credentials in advance.** The request endpoint rejects `password` and every profile field (`unrecognized_key`) and stores none of them; a password the attacker typed anywhere before verification is not in the database (scan of every collection) and not in any log.
- **AC-RB1-03 No authenticatable account.** Until completion, the attacker's chosen email has no user: the credentials the attacker would try (any password) cannot log in (`401 INVALID_CREDENTIALS` once T-9 exists; today: no user document exists to authenticate).
- **AC-RB1-04 The attacker cannot complete.** Completing with a guessed, an old or a missing token → `INVALID`/`VALIDATION_ERROR`, nothing created.
- **AC-RB1-05 The victim sets their own credentials.** The victim opens the emailed link, the check returns the victim's email, the victim completes with their own password and profile → `201`; the stored hash verifies the **victim's** password and does **not** verify any password the attacker used anywhere; the profile is the victim's.
- **AC-RB1-06 The attacker cannot take the address afterwards.** After the victim's completion, a new request by the attacker for the same email is a no-op (generic `202`, no email, no change); completion with any token answers `INVALID`/`409`.
- **AC-RB1-07 The attacker cannot overwrite or reserve.** A pending record never changes or blocks an existing user; an expired record is overwritten by the next request; a rotation invalidates the old token but never creates a user.
- **AC-RB1-08 Griefing is bounded and cannot lock the victim out.** An attacker re-requesting for the victim's email cannot make the server send more than 5 emails per 24 h to it, nor more than 1 per 60 s, nor accept more than 5 requests per hour from one IP; all links go to the victim's mailbox and the newest one completes the registration for the victim.

### 8.3 Login and logout

- **AC-LOG-01 Approved login.** *Given* an `approved` teacher, *when* login with correct credentials, *then* `200`, body `user.status = "approved"`, and `Set-Cookie` has `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=604800`, name = configured cookie name, no `Domain`; `Secure` present when `NODE_ENV=production`. DB: a session exists whose `tokenHash` is the SHA-256 of the cookie value; `lastLoginAt` updated.
- **AC-LOG-02 Pending-approval login.** A `pending_approval` teacher gets `200` with `user.status = "pending_approval"` and a session.
- **AC-LOG-03 Bad credentials are indistinguishable.** Wrong password and unknown email return the same status, code, message and body shape (`401 INVALID_CREDENTIALS`) and set no cookie.
- **AC-LOG-04 Status gates.** Correct password with `pending_verification` → `403 EMAIL_NOT_VERIFIED`; `rejected` → `403 ACCOUNT_REJECTED` with `details.reason`; `suspended` → `403 ACCOUNT_SUSPENDED`; none set a cookie. Wrong password on such accounts → `401 INVALID_CREDENTIALS` (status not leaked).
- **AC-LOG-05 Throttling.** The 6th failed login for one (email, IP) within 15 minutes → `429 RATE_LIMITED`; the account itself is not locked (a request from a different IP succeeds). The IP-level limit counts failures only (AC-RL-01 … 03).
- **AC-LOG-06 Validation.** Missing email/password or non-string values → `400 VALIDATION_ERROR`; a 129-character password → `400`; an old weak password still logs in if correct.
- **AC-LOG-07 Session rotation.** Logging in while presenting an existing session cookie revokes that session and issues a different token.
- **AC-LOG-08 Logout.** *Given* a session, *when* `POST /auth/logout`, *then* `200`, response clears the cookie (`Max-Age=0`), the session has `revokedAt`, and a following `GET /auth/me` with the old cookie → `401 SESSION_EXPIRED`.
- **AC-LOG-09 Logout is idempotent.** Logout without a cookie, or twice, returns `200` both times.
- **AC-LOG-10 Logout CSRF.** `POST /auth/logout` with a foreign `Origin`, or without `Content-Type: application/json` while a session cookie is sent → `403 ORIGIN_NOT_ALLOWED` / `415`; the session stays valid.

### 8.4 Current user and unauthorised access

- **AC-ME-01** With a valid session `GET /auth/me` → `200` with the same `AuthUser` shape; no `passwordHash`, `emailVerification`, `_id`, `statusChangedBy`.
- **AC-ME-02 No cookie** → `401 UNAUTHENTICATED`.
- **AC-ME-03 Garbage cookie** → `401 UNAUTHENTICATED`; the response clears the cookie.
- **AC-ME-04 Expired sessions.** Idle-expired, absolute-expired, and revoked sessions → `401 SESSION_EXPIRED` and the cookie is cleared, **while the session document still exists** (the exhaustive cases are AC-SES-01 … 06).
- **AC-ME-05 Sliding renewal.** Renewal, its one-hour write throttle, the absolute cap and the Frontend-origin rule are specified and tested in AC-SES-07 … 09.
- **AC-ME-06 Status change mid-session.** *Given* a live session, *when* the user's status becomes `suspended` (or `rejected`), *then* the next `GET /auth/me` → `403 ACCOUNT_SUSPENDED` (or `ACCOUNT_REJECTED`) and the session is revoked.
- **AC-ME-07 User deleted** while a session exists → `401 UNAUTHENTICATED`.

### 8.5 Role and status restrictions (middleware contract)

These are tested with throw-away test routes mounted only in the test app.

- **AC-RBAC-01** Route behind `requireAuth` without a session → `401 UNAUTHENTICATED`.
- **AC-RBAC-02 Pending teacher.** `teacher` + `pending_approval` on a route behind `requireAuth → requireRole("teacher") → requireApproved` → `403 ACCOUNT_NOT_APPROVED` with `details.status = "pending_approval"`; the same teacher can still call `GET /auth/me` and `POST /auth/logout`.
- **AC-RBAC-03 Approved teacher** passes the same route (`200`).
- **AC-RBAC-04 Wrong role.** `student` (and `admin`) on a teacher-only route → `403 FORBIDDEN`; `teacher` on an admin-only route → `403 FORBIDDEN`.
- **AC-RBAC-05 Order.** A `pending_approval` teacher calling a *student-only* route gets `403 FORBIDDEN` (role is checked before approval).
- **AC-RBAC-06 Admin.** An `approved` admin passes `requireRole("admin")`; there is no code path in `POST /auth/teacher/register` that can create one (covered by AC-REG-08).

### 8.6 CORS and cookies

- **AC-CORS-01** A request with `Origin: http://localhost:3000` gets `Access-Control-Allow-Origin: http://localhost:3000` and `Access-Control-Allow-Credentials: true`; the preflight for `POST /auth/login` with `Content-Type` returns `204` with those headers and `Access-Control-Allow-Headers` including `content-type`.
- **AC-CORS-02** Any other origin (including `http://127.0.0.1:3000`) gets no `Access-Control-Allow-*` headers.
- **AC-CORS-03** A `429` response is readable by the browser: `Retry-After` is listed in `Access-Control-Expose-Headers`.

### 8.7 Manual / cross-cutting

- **AC-MAN-01 [manual]** In a real browser on `http://localhost:3000`: register → email link (printed by the dev mailer) → verify → login → `/teacher/pending-approval` → reload keeps the session → logout; the session cookie is invisible to `document.cookie`.
- **AC-MAN-02 [manual]** Expired-session redirect and message (§7.6) behave as described.
- **AC-MAN-03 [manual]** The registration, login and verify pages render correctly RTL at 375 / 768 / 1440 px with Cairo, with error and loading states from §7.7.
- **AC-SEC-01** No log line produced during the tests contains a password, a session token, a verification token or a cookie value.

### 8.8 Server-side session expiry (§2.6.1)

All of these run through `requireAuth` (parametrised over `GET /auth/me` and a test route behind `requireAuth`). The session service uses an injected clock; tests move time instead of sleeping.

- **AC-SES-01 Idle expiry by code.** A session document with `expiresAt = now − 1 s` that **still exists** → `401 SESSION_EXPIRED`, cookie cleared, no user data in the response.
- **AC-SES-02 Absolute expiry.** `expiresAt` in the future but `absoluteExpiresAt` in the past → `401 SESSION_EXPIRED`.
- **AC-SES-03 Boundary.** Accepted at `expiresAt − 1 ms`, rejected at exactly `expiresAt` (same for `absoluteExpiresAt`).
- **AC-SES-04 TTL independence.** With the TTL index dropped from the test collection, AC-SES-01 and AC-SES-02 give the same result. Separately, the created index has key `{ expiresAt: 1 }` and `expireAfterSeconds: 86400`, and **no request-path code reads it** (documented in code review).
- **AC-SES-05 Revoked** (`revokedAt` set) → `401 SESSION_EXPIRED`.
- **AC-SES-06 Cookie lifetime is not trusted.** A request that presents a cookie whose server-side session is expired is rejected regardless of the cookie's own `Max-Age`.
- **AC-SES-07 Renewal and absolute cap.** Frontend-originated request, `now − lastUsedAt ≥ 1 h` → `expiresAt = min(now + 7 d, absoluteExpiresAt)` and a re-sent cookie. A session 20 minutes before `absoluteExpiresAt` gets `expiresAt == absoluteExpiresAt` and `Max-Age ≤ 1200`.
- **AC-SES-08 Throttle.** A second request within the hour causes **no** database write to `sessions` and no `Set-Cookie`.
- **AC-SES-09 Renewal origin rule (S-2).** `GET /auth/me` with a valid session that is due for renewal: with `Origin: http://localhost:3000` → renewed; with **no** `Origin` or a foreign `Origin` → `200` (or no CORS headers) but `lastUsedAt` and `expiresAt` are unchanged.
- **AC-SES-10 Check order.** An *expired* session of a suspended user → `401 SESSION_EXPIRED` (step 3 before step 4); a *valid* session of a suspended user → `403 ACCOUNT_SUSPENDED` and the session is revoked.
- **AC-SES-11 Password change.** `passwordChangedAt` later than `session.createdAt` → `401 SESSION_EXPIRED` and the session is revoked.
- **AC-SES-12 Cookie shape.** Duplicate session-cookie names in one `Cookie` header, a value longer than 512 characters, an empty value, or characters outside the token alphabet → `401 UNAUTHENTICATED`.
- **AC-SES-13 Logout tolerance.** `POST /auth/logout` with an expired, revoked or unknown session → `200`.

### 8.9 CSRF (§2.11)

"Unsafe endpoints" = register, verify-email, resend-verification, login, logout. "No side effects" = the database snapshot is identical, no email handed to the mailer, no `Set-Cookie`.

- **AC-CSRF-01 Foreign origin.** For **each** unsafe endpoint, `Origin: http://evil.example` → `403 ORIGIN_NOT_ALLOWED` with no side effects — **with and without** a session cookie (login CSRF).
- **AC-CSRF-02 Exact match.** Each of these `Origin` values → `403`: `null`, an empty string, `http://localhost:3001`, `https://localhost:3000`, `http://localhost:3000.evil.example`, `http://localhost:3000/`, `HTTP://LOCALHOST:3000`, and two `Origin` headers.
- **AC-CSRF-03 Referer fallback.** No `Origin`, `Referer: http://localhost:3000/login` → passes the guard. No `Origin`, `Referer: http://evil.example/` or `Referer: not a url` → `403`.
- **AC-CSRF-04 No headers.** No `Origin`, no `Referer`: with the session cookie → `403`; without any cookie → passes the guard.
- **AC-CSRF-05 Other cookies.** No `Origin`/`Referer` and a cookie with a different name only → passes the guard.
- **AC-CSRF-06 Content type.** For each unsafe endpoint (including body-less logout) a missing `Content-Type`, `text/plain`, `application/x-www-form-urlencoded` and `multipart/form-data` → `415`; `application/json; charset=utf-8` is accepted.
- **AC-CSRF-07 Guard order.** Foreign `Origin` with a wrong content type → `403` (not `415`); allowed `Origin` with a wrong content type → `415`; neither has side effects.
- **AC-CSRF-08 Preflight.** `OPTIONS` from the allowed origin is answered by CORS without cookie or origin-guard requirements; from a foreign origin it carries no `Access-Control-*` headers.
- **AC-CSRF-09 GET allow-list (S-3).** A test enumerates every registered `GET`/`HEAD` route by its signature `<nesting depth>:<path relative to its router>` (Express 5 keeps no mount path). The list must equal exactly `["2:/"]` today (`GET /api/v1/health`) and `["2:/", "2:/me"]` once `GET /api/v1/auth/me` exists (T-9). Any other GET route fails the test until this document and the list are updated.
- **AC-CSRF-10 GET has no side effects (S-1).** Snapshots of `users`, `teacherProfiles` and `sessions` are identical before and after `GET /health` and `GET /auth/me` with an allowed, a foreign and no `Origin` (the single permitted difference is the renewal in AC-SES-09).
- **AC-CSRF-11 No GET aliases (S-4).** `GET` on each unsafe path (e.g. `/api/v1/auth/logout`, `/api/v1/auth/verify-email`) → `404 NOT_FOUND`, no side effects; `X-HTTP-Method-Override` has no effect.
- **AC-CSRF-12 Cookie flags.** The session cookie is `HttpOnly; SameSite=Lax; Path=/` with no `Domain` (asserted in AC-LOG-01).
- **AC-CSRF-13 [manual]** A page served from a different local origin (for example `http://localhost:3001`) that submits a form and calls `fetch` against login, logout and register cannot change anything: every attempt is blocked by CORS or answered with `403`/`415`, and an existing session stays valid.

### 8.10 Password hashing (§2.7)

All run in `tests/` against the real `argon2` package; none needs a database.

- **AC-PWD-01 Native module loads (first test of T-6).** On the development machine (Windows, x64, Node 24) `hash()` then `verify()` round-trips. This is the runtime proof that §2.7.1 could not obtain without installing. If it fails, T-6 stops and the owner decides; there is no fallback.
- **AC-PWD-02 Output format.** The hash starts with `$argon2id$v=19$m=19456,t=2,p=1$`, does not contain the plaintext, and two hashes of the same password differ (random salt).
- **AC-PWD-03 Verification.** Correct password → `true`; wrong → `false`; empty string → `false`; a malformed hash, an empty hash, a bcrypt-style `$2b$…` string and an `argon2i`/`argon2d` string → `false` **without throwing**.
- **AC-PWD-04 NFKC.** A hash made from `"ﻻ123"` (lam-alef presentation form) verifies against `"لا123"` and the reverse; a composed and a decomposed form of the same Latin letter are interchangeable.
- **AC-PWD-05 `needsRehash`.** `false` for a hash made with the current parameters; `true` for lower memory, lower time cost, different parallelism, another Argon2 type, and for a malformed string.
- **AC-PWD-06 `verifyDummy`.** Resolves to `undefined`, performs one real Argon2 verification (spied), and never throws for any input.
- **AC-PWD-07 Length before hashing.** A password longer than 128 characters is rejected by validation with `too_long` and the hasher is **not called** (spied).
- **AC-PWD-08 No leakage.** No error thrown by the hasher contains the password or the hash; `passwordHash` is absent from every response DTO (AC-REG-01, AC-ME-01) and from logs (AC-SEC-01).
- **AC-PWD-09 Parameter floor.** A unit test asserts the constants are ≥ the OWASP minimum (`memoryCost ≥ 19456`, `timeCost ≥ 2`, `parallelism ≥ 1`) and that no environment variable can change them.
- **AC-PWD-10 Fail fast.** If the native module cannot be loaded, start-up exits non-zero with a clear message and no other algorithm is used.
- **AC-PWD-11 Timing recorded (informational).** The hashing time on the development machine is measured and written to the status document.

### 8.11 Database safety (§6.5)

Run against `alnajah_test` with seeded "legacy" documents (no `schemaVersion`).

- **AC-DB-01 Inspection is read-only.** After running the T-5a inspection the collection's documents and indexes are byte-identical; the report lists counts, index specifications and field **names and types**, and none of the seeded values appear in it.
- **AC-DB-02 Conflict detection.** With a seeded conflicting index (for example a unique index on another field, or an `email` index with other options) the report flags it and `db:ensure-indexes` aborts **without changing anything**.
- **AC-DB-03 Safe, idempotent index creation.** On a clean collection `db:ensure-indexes` creates exactly the indexes of §6.1–§6.3; a second run does nothing; it never drops or alters an index.
- **AC-DB-04 No destructive calls.** A test scans `src/` (non-test code) and fails on `syncIndexes`, `dropIndex`, `dropIndexes`, `dropCollection`, `.drop(` and `deleteMany({})` over `users`.
- **AC-DB-05 Legacy documents are untouched.** With legacy user documents present: registration, verification, login, logout, the sweeper and the T-5a command leave them byte-identical; registering a legacy email → `409`; logging in with a legacy email → `401 INVALID_CREDENTIALS` with no crash, plus one `auth.legacy_user_encountered` event without values.
- **AC-DB-06 Index building is off outside tests.** Mongoose `autoIndex` is `false` unless `NODE_ENV=test`.
- **AC-DB-07 ASCII identifiers.** A test scans `back/` and `front/src` and fails if any of U+200B–U+200F, U+202A–U+202E, U+2060–U+2069, U+FEFF, U+00AD, U+061C appears inside or next to an `alnajah_*` name.
- **AC-DB-08 Test database only.** Covered by the existing guard tests (`tests/test-db.test.ts`): anything not named `*_test` is refused.

### 8.12 Arabic-only product (§12)

- **AC-LANG-01 Catalogues are exhaustive.** The Frontend message catalogue is a `Record` over the full `ApiErrorCode` and `FieldIssueCode` unions, so the build fails when a code lacks an Arabic text; every value contains Arabic letters (checked by the smoke script today, by a test when a Frontend test runner exists — OD-20).
- **AC-LANG-02 No English UI text.** A review checklist is run for every Frontend task: labels, placeholders, buttons, titles, validation, errors, empty states, notifications and dashboards are Arabic; `lang="ar" dir="rtl"`; Cairo applied. **[manual]**
- **AC-LANG-03 Arabic verification email (T-14).** The rendered message has an Arabic subject, an HTML body with `lang="ar" dir="rtl"`, a plain-text alternative, contains the verification link exactly once with `dir="ltr"` around it, the sentence that it can be ignored if the recipient did not sign up, and **no** English sentence; the token is not in the subject; nothing is logged in production.
- **AC-LANG-04 LTR islands.** Emails, phone numbers, URLs and group codes render with `dir="ltr"` inside the RTL layout. **[manual]**
- **AC-LANG-05 English identifiers.** API paths, JSON fields, enum values, error and field codes and TypeScript names contain no Arabic (a scan over `back/src` and `front/src/**/types.ts`); Arabic appears only in message catalogues, templates and UI.

### 8.13 Rate limits, pipeline order and development topology

- **AC-RL-01 Login counts failures only (§2.10).** 25 successful logins from one IP within 15 minutes never produce `429`; the 21st **failed** attempt from one IP within 15 minutes does.
- **AC-RL-02 NAT scenario.** 30 different accounts each logging in successfully from one IP are never throttled.
- **AC-RL-03 Email-level limiter after parsing (C-1).** The per-(email, IP) limiter runs after body parsing: an unparsable body is never counted; five failed logins for one (email, IP) → the sixth is `429`; the same email from another IP, and another email from the same IP, are not throttled.
- **AC-RL-04 Pipeline order.** An integration test sends requests that each fail at one step (foreign origin, wrong content type, rate-limited, oversized, malformed JSON, invalid fields) and asserts the response of the **earliest** failing step and that no later step ran (no budget consumed, no database call).
- **AC-RL-05 `TRUST_PROXY` (§2.14.3).** Unset: a forged `X-Forwarded-For` does not change the rate-limit key. `loopback`: the client address is taken from `X-Forwarded-For` only when the immediate peer is loopback. A positive integer is accepted. `true`, `*`, lists and garbage are refused at start-up with a message that does not echo the value.
- **AC-DEV-01 [manual] Optional proxy (§2.14.2).** If the development proxy is used: the rewrite forwards `Origin`, `Referer`, `Cookie` and `Sec-Fetch-Site`; `Set-Cookie` reaches the browser; `X-Forwarded-For` is present; register → verify → login → me works end to end.
- **AC-DEV-02 `isFrontendInitiated` truth table.** `Origin` equal to the allowed origin → true; foreign `Origin` → false; no `Origin` with `Sec-Fetch-Site: same-origin` and an allowed `Referer` → true; no `Origin` with `same-origin` and a foreign or missing `Referer` → false; no `Origin` with `same-site`, `cross-site` or `none` → false.
- **AC-DEV-03 Client headers (§2.14.4).** The API client sends no `Content-Type` on `GET` and `application/json` on every write; in a real browser a `GET /auth/me` from `localhost:3000` triggers no preflight. **[manual + smoke]**

---

## 9. Implementation plan and required changes to the existing foundation

Tasks are grouped as four foundation tasks (F-1 … F-4, **implemented**), two code follow-ups created by v0.3 (F-5, F-6), and the feature tasks (T-1 … T-14). A task is **done** only when its acceptance criteria pass in `npm test` together with the existing suite (313 tests at the last status report) and `npm run typecheck` / `npm run build` stay green. Progress and results are tracked in `docs/sprint1-implementation-status.md`.

### 9.1 Foundation tasks F-1 … F-4 (no open decision blocks them) — **implemented**; results in `docs/sprint1-implementation-status.md`

#### F-1 Validation issue codes

**Where:** `src/middlewares/error-handler.ts` (plus a small mapper), `tests/errors.test.ts`. **Goal:** every field issue carries a stable `code` (§3.3) so the Frontend can show Arabic text; the envelope is otherwise unchanged.

Mapping (verified against the installed Zod 4: issues carry `code`, `path`, and for string/array/number checks an `origin`; a failed `.email()`/`.regex()` is `invalid_format` with `format`):

| Zod 4 issue | Contract `code` |
| --- | --- |
| `invalid_type` and the input was `undefined` | `required` |
| `invalid_type` otherwise (wrong type, `null`, non-integer number) | `invalid_type` |
| `too_small`, origin `string` / `array` / `number` | `too_short` / `too_few_items` / `out_of_range` |
| `too_big`, origin `string` / `array` / `number` | `too_long` / `too_many_items` / `out_of_range` |
| `invalid_format`, format `email` | `invalid_email` |
| `invalid_format`, any other format (e.g. `regex`) | `invalid_format` |
| `invalid_value` (enum / literal) | `invalid_enum` |
| `unrecognized_keys` (Zod reports one issue with the parent path and a `keys` array) | **one issue per key**: `path` = parent path + key, `code` = `unrecognized_key` |
| `custom` | `params.code` when it is a contract code (e.g. `invalid_phone`, `weak_password`), otherwise `invalid_format` |
| any other Zod code | `invalid_format`, and a warning log `validation.unmapped_issue` with the Zod code only |

To tell a **missing** field from a **wrong type**, validation runs with Zod's `reportInput: true` (verified: issues then carry `input`, `undefined` for a missing field), through one shared helper used by every controller. The handler uses `input` only to choose between `required` and `invalid_type` and **never copies it into the response**; if a caller forgets the helper, the fallback is `invalid_type`.

**Acceptance criteria**

- **F1-AC1** A table-driven unit test covers every row above and asserts the exact `{ path, code }`.
- **F1-AC2** Envelope unchanged: HTTP `400`, `error.code = "VALIDATION_ERROR"`, `error.message = "Request validation failed"`, `details` is an array whose items have exactly the keys `path`, `code`, `message`.
- **F1-AC3** `path` is dotted with indexes (`subjects.2`) and `""` for a root-level issue.
- **F1-AC4** Body `{ "role": "admin", "status": "approved" }` against a strict schema → two issues, paths `role` and `status`, both `unrecognized_key`.
- **F1-AC5** No echo: a request with an invalid password and email containing the marker `TOPSECRET-VALUE` returns a body that does not contain that marker anywhere.
- **F1-AC6** The existing test "maps Zod validation failures to 400 VALIDATION_ERROR" in `tests/errors.test.ts` is updated to expect `code` (it currently asserts `{ path, message }` only); every other existing test passes unchanged.
- **F1-AC7** An unmapped Zod issue produces `invalid_format`, one `validation.unmapped_issue` warning, and no input value in the log.

#### F-2 CORS additions

**Where:** `src/app.ts`, `tests/health.test.ts` (existing CORS tests stay). **Goal:** the Frontend can send `Content-Type: application/json` with credentials, and read `Retry-After`.

Change: add `allowedHeaders: ["Content-Type"]`, `exposedHeaders: ["Retry-After"]`, `maxAge: 600`; keep the exact-match origin function.

**Acceptance criteria**

- **F2-AC1** Preflight from `http://localhost:3000` with `Access-Control-Request-Method: POST` and `Access-Control-Request-Headers: content-type` → `204`, `Access-Control-Allow-Origin: http://localhost:3000`, `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Headers` contains `content-type`, `Access-Control-Max-Age: 600`.
- **F2-AC2** A preflight requesting `authorization` or `x-custom` does not get those names in `Access-Control-Allow-Headers`.
- **F2-AC3** A normal response to the allowed origin carries `Access-Control-Expose-Headers` containing `Retry-After`.
- **F2-AC4** A foreign origin (including `http://127.0.0.1:3000`) and a request without `Origin` get **no** `Access-Control-*` header, for both preflight and normal requests.
- **F2-AC5** `Access-Control-Allow-Origin` is never `*` (checked across several origins) and `Vary: Origin` is present.
- **F2-AC6** The three existing CORS tests pass unchanged.
- **F2-AC7** Later, with rate limiting in place, AC-CORS-03 proves a `429` `Retry-After` is exposed end to end.

#### F-3 Cookie reading and writing helper

**Where:** a small module under `src/utils/` (or the `cookie-parser` package only if OD-05 approves a dependency), used by `requireAuth`, login and logout only. **Goal:** read the session cookie strictly and set/clear it with the attributes of §2.4.

Reading contract — `readSessionCookie(req)` returns `absent`, `invalid`, or `valid(value)`:

- header missing or the cookie name not present → `absent`;
- name present exactly once, value 1–512 characters from `A–Z a–z 0–9 _ -` → `valid`;
- name present more than once, empty, too long, or with other characters → `invalid`;
- malformed pairs elsewhere in the header are ignored and never throw; names are case-sensitive; spaces around `;` are tolerated; the value is **not** percent-decoded.

**Acceptance criteria**

- **F3-AC1** Table-driven tests for every bullet above (no header; other cookies only; one valid; duplicates; empty; 513 characters; illegal characters; garbage pairs; `a=1; b=2;c=3`).
- **F3-AC2** The set helper produces `HttpOnly; SameSite=Lax; Path=/; Max-Age=<seconds>`, no `Domain`, and `Secure` **only** when `NODE_ENV=production`.
- **F3-AC3** The clear helper produces the same name/`Path`/`HttpOnly`/`SameSite`/`Secure` with `Max-Age=0` and an `Expires` in the past.
- **F3-AC4** The cookie name comes from `SESSION_COOKIE_NAME` (default `alnajah_sid`); a different cookie name in the request is ignored.
- **F3-AC5** Cookie values never appear in logs (a logger spy sees none during the tests above).
- **F3-AC6** Routes that do not use the helper (e.g. `/health`) are unaffected; `package.json` dependencies are unchanged unless OD-05 approves `cookie-parser`.

#### F-4 Small body limit for auth routes

**Where:** `src/app.ts` (parser mounting order). **Goal:** `/api/v1/auth/*` accepts at most 16 KB of JSON; the rest of the API keeps the current 1 MB limit.

**Acceptance criteria**

- **F4-AC1** A JSON body of 17 KB and of 200 KB sent to an auth path → `413 PAYLOAD_TOO_LARGE` in the standard envelope; a 15 KB body reaches validation (e.g. `400 VALIDATION_ERROR`).
- **F4-AC2** The auth limit is effective although a global parser exists (a 100 KB body to an auth path is rejected, which proves the auth parser runs first or the global one skips `/auth`).
- **F4-AC3** A non-auth test route still parses a 500 KB body and rejects a 2 MB body with `413`.
- **F4-AC4** Malformed JSON on an auth path → `400 INVALID_JSON`; a non-JSON content type → `415` (from T-2).
- **F4-AC5** No new environment variable is introduced for the limit (a constant).

### 9.2 Code follow-ups created by contract v0.3

The contract and the code now differ in exactly two places. Both are small and have acceptance criteria.

| ID | Change | Why | Verified by |
| --- | --- | --- | --- |
| **F-5** | Login IP limiter: count **failed attempts only** (HTTP 401) and raise the limit to **20 per 15 minutes per IP** (today it counts every request, 10 per 15 minutes) | Institutions share one IP; counting successes would lock a classroom out (§2.10, C-1) | AC-RL-01, AC-RL-02 |
| **F-6** | Frontend API client: send `Content-Type: application/json` only on requests that carry a body (today it also sets it on `GET`) | Avoids a pointless CORS preflight on every `GET /auth/me` (§2.14.4, C-6) | AC-DEV-03 |

### 9.3 Feature tasks and their state

"Ready" means no open decision and no unfinished prerequisite blocks starting it.

| ID | Task | State | Depends on | Verified by |
| --- | --- | :---: | --- | --- |
| **T-1** | Auth environment variables (`SESSION_COOKIE_NAME`, `SESSION_IDLE_TTL_DAYS`, `SESSION_ABSOLUTE_TTL_DAYS`, `EMAIL_VERIFICATION_TTL_HOURS`) | ✅ done | — | env tests |
| **T-1b** | More environment variables: `TRUST_PROXY` (§2.14.3), `UNVERIFIED_ACCOUNT_TTL_HOURS` (A-12: integer 24–720, ≥ verification-token lifetime), and refusing a `__Host-` cookie name outside production (§2.4) | ready | — | env tests, AC-RL-05 |
| **T-2** | Security middleware (origin check, JSON-only, no-store) | ✅ done | — | AC-CSRF-01 … 08, 11 |
| **T-3** | In-house rate limiting | ◐ IP-level mounted; email-level limiter built, to be mounted by T-9 | — | AC-REG-09, AC-LOG-05, AC-VER-08, AC-CORS-03, AC-RL-* |
| **T-4** | Mail interface and stand-ins (no provider) | ✅ done | — | `tests/mail.test.ts` |
| **T-5a** | Read-only inspection of the existing `users` data and `db:ensure-indexes` (§6.5) | ready | — | AC-DB-01 … 03 |
| **T-5** | Models and indexes: `users`, `teacherProfiles`, `sessions`, all with `schemaVersion`; `autoIndex` off outside tests | ready (tests on `alnajah_test` may start at once; **use against `alnajah_dev` only after the T-5a report is reviewed**) | D-13, R-DB1 … R-DB4 | index tests, AC-DB-03 … 06, `select: false` paths, immutable `role` |
| **T-6** | `PasswordHasher` with `argon2@0.45.2` pinned exactly. **Adding this one package is authorised by D-14, for this task only** | ready — first step AC-PWD-01 | D-14 | AC-PWD-01 … 11 |
| **T-7** | Session service (injected clock, `isFrontendInitiated`), `requireAuth` / `requireRole` / `requireApproved` | ready | T-5 (model) | AC-SES-*, AC-RBAC-*, AC-ME-*, AC-DEV-02 |
| **T-14** | Arabic verification email template (HTML RTL + plain text + subject), provider-independent (§12) | ready | T-4 | AC-LANG-03 |
| **T-8** | Teacher registration, email verification, resend — **v0.3 design, superseded** (built in S1-UNIFIED-02; RB-1) | superseded by T-8b | T-1b, T-2, T-4, T-5, T-6, T-7, T-14 | — |
| **T-8b** | **Email-first registration (v0.4, RB-1):** `pendingRegistrations` model + indexes, `register` (request), `verify-email` (check), `resend-verification`, `complete-registration`, Frontend flow, local mail outbox (§2.9, §4.1–4.3a, §6.3a, §7) | ready | T-5, T-6, T-7, T-14; D-21 | AC-REG-*, AC-VER-*, AC-CMP-*, AC-RB1-* |
| **T-9** | Login, logout, me (§4.4–4.6); mounts the email-level limiter | ready after its prerequisites | T-3, F-5, T-6, T-7; confirm OD-18 at review | AC-LOG-*, AC-ME-*, AC-CSRF-09/12 |
| **T-10** | Sweeper: orphan profiles (and `pending_verification` users of the student flow / legacy data); integrity report (§2.9) | ready after T-5 | T-1b, T-5 | AC-REG-12 |
| **T-11** | Admin bootstrap CLI (§2.8) | **Sprint 2** | OD-09b | verified in Sprint 2 |
| **T-12** | Test-database guard (done) and user/session fixtures | ◐ guard done; fixtures ready after T-5 | T-5 | `tests/test-db.test.ts` |
| **T-13** | Frontend: types, client, endpoint wrappers, message catalogue (done); `AuthProvider`/`useAuth`, route guards and the pages of §7.4 | ◐ done / ready | F-6; confirm OD-06, OD-07 before the forms; end-to-end needs T-8/T-9; OD-20 for automated Frontend tests | AC-MAN-01 … 03, AC-LANG-01, 02, 04, 05, AC-CSRF-13 |

**Recommended order:** T-1b → T-5a → T-5 → T-6 → T-7 → T-14 → T-8 → F-5 → T-9 → T-10 → T-13 (guards and pages), with F-6 any time before the first page is written.

No dependency other than `argon2` is authorised by this contract. How production fronts the app (needed for the final `TRUST_PROXY` value) is not specified (OD-04).

---

## 10. Out of scope

Student registration and group codes (Sprint 3) · Admin approval/rejection/suspension endpoints and admin UI (Sprint 2) · password reset and change · phone/SMS verification · social login · two-factor authentication · account deletion and data export · "remember me" · listing or revoking one's own sessions · avatar/profile editing.

---

## 11. Decisions register, consistency review and readiness

This section separates three different things. They must not be confused:

| Kind | Meaning | Who may change it |
| --- | --- | --- |
| **Decided (D-n)** | Follows from the requirements, from the existing foundation, or was decided by the owner. Implemented as written. | A change request against this document |
| **Assumption (A-n)** | A concrete default the document needed in order to be testable. **Nobody has decided it**; it is a tunable value, and changing it means editing a number or a rule plus its tests. | Anyone with owner approval, no redesign |
| **Deferred decision (OD-nn)** | A real choice that belongs to the owner. A default applies meanwhile and a **gate** says what it blocks. | The owner, recorded in the table below with date and name |

### 11.1 Decided

| ID | Decision | Where |
| --- | --- | --- |
| D-1 | Three roles; admin is never created by a public endpoint; role is immutable and never read from a request body; registration rejects unknown fields | §2.1, §2.8, §4.1 |
| D-2 | The five statuses, the allowed transitions, and which statuses may hold a session | §2.2 |
| D-3 | Authentication is carried by an HttpOnly cookie; nothing the Frontend can read is a credential | §2.4 |
| D-4 | Session expiry is enforced by the server on every authenticated request; the database TTL is cleanup only | §2.6.1 |
| D-5 | CSRF layers, the Origin/Referer decision table, and the safe-method rules | §2.11 |
| D-6 | CORS: one exact origin, credentials on, never `*` | §2.12 |
| D-7 | Success/error envelope and existing error codes stay compatible; new codes only add | §3 |
| D-8 | Emails are lowercased and unique; verification tokens are random, stored hashed, single-use, and submitted by `POST` (v0.4: the token lives in `pendingRegistrations`, §6.3a) | §2.5, §4.2, §6.3a |
| D-9 | No database transaction is assumed; write order, compensation, and the orphan sweeper | §2.9 |
| D-10 | Login never reveals which emails exist and reveals the account status only after the password is proven | §2.7, §4.4 |
| D-11 | Responses are built by an allow-list mapper; the listed fields never reach the Frontend | §6.4 |
| D-12 | Passwords, hashes, tokens and cookies are never logged | §2.13 |
| **D-13** | **MongoDB-backed opaque server-side sessions; no JWT in the MVP** (owner, resolves OD-01) | §2.3 |
| **D-14** | **Argon2id via the `argon2` package pinned to 0.45.2**, OWASP minimum parameters, NFKC normalisation, the `PasswordHasher` interface (owner, resolves OD-02) | §2.7 |
| **D-15** | **Initial admin by a secure CLI script in Sprint 2; public admin registration prohibited** (owner, resolves the direction of OD-09) | §2.8 |
| **D-16** | **An unverified account is never overwritten**; email ownership is proven only by a token (resolves OD-11). *Superseded for teachers by D-21: unverified accounts no longer exist* | §2.9 |
| **D-17** | Two rate-limit classes (IP-level before body parsing, email-level after) and the normative pipeline order (resolves C-1, C-3) | §2.10, §2.11.2 |
| **D-18** | Existing-data and database-safety rules for the pre-existing `alnajah_dev.users`; automated tests use only `alnajah_test` (owner, resolves OD-17) | §6.5 |
| **D-19** | Arabic-only product: Arabic UI, full RTL, Cairo, Arabic validation messages, emails, notifications and dashboards; English identifiers | §12 |
| **D-20** | Local topology: direct CORS by default, optional same-origin dev proxy under constraints, `TRUST_PROXY` rules, client sends `Content-Type` only with a body (resolves C-2, C-6, C-7) | §2.11.5, §2.14 |
| **D-21** | **Email-first registration** (owner, S1-UNIFIED-03, **resolves RB-1 and OD-19**): the request step stores only the email and a hashed token; the user, profile and password are created only by `complete-registration` from the holder of a valid token; the request endpoint answers identically for every email (also resolves OD-12) | §2.9, §4.1–4.3a, §6.3a |

### 11.2 Assumptions (tunable defaults)

| ID | Assumed value | Where |
| --- | --- | --- |
| A-1 | Lifetimes: verification token 24 h; session idle 7 days; absolute 30 days; renewal write at most once per hour | §2.5, §2.6.1 |
| A-2 | Rate-limit numbers: register 5/h/IP; login **20 failures per 15 min per IP** and 5 failures per 15 min per (email, IP); verify-email 20/h/IP; complete-registration 20/h/IP; resend 5/h/IP; me and logout 120/min/IP each | §2.10 |
| A-3 | Password policy: 8–128 characters, one letter and one digit | §2.7.4 |
| A-4 | Field rules: name ≥ 2 words, 3–100 characters; bio 20–500; subjects 1–10 of 2–50 characters; grade levels 1–13; experience 0–60 | §4.1 |
| A-5 | Session cookie name `alnajah_sid`, suggested `__Host-` prefix in production | §2.4 |
| A-6 | Frontend route names and the placeholder role homes | §7.4 |
| A-7 | API messages in English (for logs and developers only); all user-facing text Arabic, chosen by code | §3.1, §7.5, §12 |
| A-8 | Verification link format `{FRONTEND_URL}/verify-email?token=<token>` | §4.2 |
| A-9 | Compensation retries 2 × 100 ms; orphan-profile grace 24 h | §2.9 |
| A-10 | Session `ip` and `userAgent` are stored for the session's lifetime | §6.3 (see OD-14) |
| A-11 | Verification-resend limits: 60 s between sends, 5 per 24 h per **email** (the first request counts as the first send) | §4.3 |
| **A-12** | Unverified accounts expire after **72 hours** (`UNVERIFIED_ACCOUNT_TTL_HOURS`) | §2.5, §2.9 |
| **A-13** | `TRUST_PROXY` accepts only `loopback` or a positive integer; unset by default | §2.14.3 |
| **A-14** | Digits in the UI: Western (0–9), because codes, phone numbers and passwords are typed on keyboards that produce them | §12 |

### 11.3 Resolved in S1-DEC-01

| ID | Resolution | Date |
| --- | --- | --- |
| **OD-01** Session strategy | MongoDB-backed opaque server-side sessions; no JWT (**D-13**) | 2026-11-09 |
| **OD-02** Password hashing | Argon2id with the `argon2` package (**D-14**); the runtime proof on the development machine is AC-PWD-01, the first test of T-6 | 2026-11-09 |
| **OD-09** First admin | Secure CLI script in Sprint 2; public registration prohibited (**D-15**). The sub-decisions (forced password change, 2FA, last-admin protection) stay open as OD-09b for Sprint 2 | 2026-11-09 |
| **OD-11** Unverified re-registration | Never overwritten (**D-16**); the v0.2 "replace" rule is withdrawn | 2026-11-09 |
| **OD-17** Test database | `alnajah_test` with a name guard (**D-18**) | 2026-11-09 |
| **RB-1** Account pre-hijacking | Email-first registration (**D-21**, contract v0.4): no user, password or profile exists before the mailbox owner proves control; criteria AC-RB1-01…08 | 2026-11-10 |

Clarifications C-1 … C-7 (from `docs/sprint1-implementation-status.md` §4):

| ID | Resolution | Where |
| --- | --- | --- |
| C-1 | Pipeline order stated as a table; IP-level limits before parsing, the email-level limit after parsing; login IP limit counts failures only | §2.10, §2.11.2, F-5 |
| C-2 | Express 5 behaviour documented; GET allow-list by signature; mount-based guards | §2.11.3 S-3, §2.11.5 |
| C-3 | `me` and `logout` have independent counters | §2.10 |
| C-4 | An unknown key's **name** appears in `path`, its value never does; accepted | §3.3, F1-AC4 |
| C-5 | `ResendVerificationResponse` is part of the Frontend types | §7.1 |
| C-6 | `Content-Type` only on requests with a body | §2.14.4, §7.2, F-6 |
| C-7 | `TRUST_PROXY` rules; no value assumed for production | §2.14.3, T-1b |

### 11.4 Deferred decisions and their gates

**Gates**

- **G-B** — must be settled before the first deployment to any shared environment (staging or production). Coding is not blocked.
- **G-C** — must be settled before Sprint 2.
- **Confirm** — the default applies; confirm at the named review. Nobody is blocked.

No decision below chooses an email provider, a production domain, or a production database setup. **None has been specified by the owner and none is assumed.**

| ID | Decision needed | Default until decided | Gate |
| --- | --- | --- | --- |
| **OD-03** | Email delivery: provider and sender identity (the language is fixed by §12) | Mail interface, development stub, Arabic template; **no provider** | **G-B** |
| **OD-04** | Where the Frontend and API will be served from (domains) and therefore the cookie scope and the production `TRUST_PROXY` value | Development: `localhost:3000` ↔ `localhost:4000` (same site). **No production domain is assumed** | **G-B**, before the first staging deployment |
| **OD-05** | Rate-limit and cookie-parsing packages | In-house limiter and cookie helper (both already built, no dependency) | Confirm |
| **OD-06** | Phone: default dial code, uniqueness, SMS verification | E.164 required, not unique, not verified | Confirm before the T-13 forms |
| **OD-07** | Subjects as free text vs a catalogue; grade scheme | Free text; `grade_1`…`grade_12` + `university` | Confirm before T-8 and the T-13 forms |
| **OD-08** | Rejected teachers: re-apply, and whether the admin's reason is always user-visible | No self-service re-apply; admin may reopen; reason is user-visible and must be written in Arabic | **G-C** |
| **OD-09b** | First admin: forced first-login password change, 2FA, last-admin protection | None in Sprint 1 | **G-C** |
| **OD-10** | Terms / privacy acceptance recorded at registration (and rules for minors later) | Not collected | **G-B** |
| ~~**OD-12**~~ | ~~Registration answers `409` for a taken email~~ — **resolved by D-21**: the request endpoint never discloses a registered email | Resolved |
| **OD-13** | Password policy extras (breached-password check, longer minimum) | Basic policy (A-3) | Confirm |
| **OD-14** | Concurrent-session cap; storing IP/user agent; retention wording | Unlimited sessions; stored for the session lifetime | Confirm before G-B |
| **OD-15** | Security headers package, HSTS and a Content-Security-Policy | Not decided | **G-B** (recommended before login reaches real users) |
| **OD-16** | Production database topology (replica set or standalone) | Not specified. The contract works on a standalone server; transactions are optional (§2.9) | **G-B** |
| **OD-18** | A `pending_approval` teacher holds a restricted session | Yes (§2.2) | Confirm at the T-9 review |
| ~~**OD-19**~~ | ~~Hardening: keep registrations in a separate *pending* store and create the user only on verification~~ — **adopted as D-21 (v0.4)** | Resolved |
| **OD-20** | A Frontend test runner (a new dependency) so Frontend acceptance criteria can be automated | None; Frontend checks are manual and script-based | Confirm before the T-13 pages |

### 11.5 Consistency review of v0.3

Checked: endpoint definitions ↔ request/response DTOs ↔ models ↔ account states ↔ authentication middleware ↔ security rules ↔ Frontend types ↔ acceptance criteria ↔ the status document and the implemented code (security middleware, rate limiting, mail service, cookie utilities, environment configuration, response conventions).

| Area | Result |
| --- | --- |
| Endpoints (§4) ↔ DTOs (§7.1) | The six endpoints map one-to-one to the request/response types; `ResendVerificationResponse` was missing and is added |
| DTOs ↔ models (§6) | Every `AuthUser` field maps to `users` / `teacherProfiles`; the never-returned list (§6.4) now also covers `schemaVersion` and the profile's internal fields |
| Account states ↔ endpoints ↔ middleware | The login gates (§4.4), the session eligibility (§2.2), `requireAuth` step 4 (§2.6.1) and `requireApproved` (§5.2) agree for all five statuses; unverified-account expiry added |
| Error codes | The registry (§3.4) equals the Frontend union (19 server codes plus the client-only `NETWORK_ERROR`) |
| Middleware ↔ security rules | One normative pipeline (§2.11.2) matches the wiring in `src/app.ts`; the two limiter classes are explicit |
| Rules ↔ acceptance criteria | Every new rule has criteria: AC-PWD-*, AC-DB-*, AC-LANG-*, AC-RL-*, AC-DEV-*, AC-REG-06/14/15 |
| Contract ↔ code | Two intentional differences, each with a task: login IP limiter (F-5) and client `Content-Type` on `GET` (F-6); new environment variables (T-1b) |

**Contradictions found in v0.2 and resolved in v0.3**

| # | Contradiction | Resolution |
| --- | --- | --- |
| X-1 | §2.9 replaced an unverified account on re-registration — changing an account without proof of email ownership | Never overwritten; expiry instead (D-16) |
| X-2 | §2.11.2 put rate limiting before body parsing, but the per-(email, IP) key needs the parsed body | Two classes at two positions (D-17) |
| X-3 | §2.10 counted every login per IP, which locks out institutions sharing an address | Failures only, 20 per 15 minutes (A-2, F-5) |
| X-4 | S-3 required the GET set to equal two full paths, which Express 5 cannot list | Signature method, with the exact expected lists (§2.11.3) |
| X-5 | §7.2 required `Content-Type` on every request, forcing a preflight on `GET` | Only with a body (§2.14.4, F-6) |
| X-6 | The JSON-only rule's scope was ambiguous ("every POST…") | Scoped to `/api/v1/auth/*`; the origin guard stays global (§2.11.1) |
| X-7 | A `__Host-` cookie name cannot work without `Secure`, which is off in development | Refused outside production (§2.4, T-1b) |
| X-8 | §7.1 lacked a type for the resend response shown in §4.3 | Added |
| X-9 | §2.7 said passwords are not normalised, for an Arabic-speaking audience where one text can have several encodings | NFKC (D-14) |
| X-10 | `Max-Age` was "the idle lifetime" although the absolute lifetime can be shorter near the end | `min(idle, remaining absolute)` (§2.4) |
| X-11 | S-2 renewal relied on `Origin`, which same-origin `GET`s do not carry (development proxy) | `isFrontendInitiated` with a second clause (§2.11.3) |
| X-12 | The models had no marker to tell their documents from the pre-existing `users` data | `schemaVersion`, and the rules of §6.5 |
| X-13 | OD-03 left the email language open | Arabic is required (§12) |
| X-14 | §9 still described foundation work as future | Rewritten with states |

**Blocking contradictions remaining: none.** Items that are not contradictions and do not block implementation:

- The runtime load of `argon2` on the development machine is unproven until AC-PWD-01 (the first test of T-6). If it fails, T-6 stops and the owner decides.
- The pre-registration risk of v0.3 (RB-1) is **resolved in v0.4** (D-21) and covered by AC-RB1-01…08. What remains is an availability nuisance only (a requester can replace the victim's pending link within the §2.10 limits) and the general trust model that whoever controls the mailbox controls the registration.
- There is no Frontend test runner (OD-20); Frontend criteria are manual or script-based.

### 11.5a Consistency review of v0.4

| Area | Result |
| --- | --- |
| Endpoints (§4) ↔ DTOs (§7.1) | Seven endpoints now (the six of v0.3 plus `complete-registration`); each maps to a DTO; `RegisterTeacherRequest` is email-only, `CompleteTeacherRegistrationRequest` carries the profile |
| DTOs ↔ models (§6) | `AuthUser` is unchanged; `pendingRegistrations` (§6.3a) is never returned |
| Error codes | No new code: the registry (§3.4) equals the Frontend union. `EMAIL_ALREADY_REGISTERED` now occurs only on completion |
| Rate limits (§2.10) ↔ app wiring | One more IP-level limiter (complete-registration, 20/h) |
| Lifecycle (§2.2) ↔ flow (§2.9) | Teachers are created directly in `pending_approval`; `pending_verification` is student/legacy only |
| Acceptance criteria | AC-REG-*, AC-VER-* rewritten; AC-CMP-* and AC-RB1-* added; the v0.3 AC-REG-11/15 and AC-VER-05/06 meanings are retired |
| Contract ↔ code | The v0.3 teacher registration code (S1-UNIFIED-02) is replaced by T-8b |

### 11.6 Readiness

**Verdict: contract v0.3 is Implementation Ready.**

1. **Start now (nothing blocks them):** T-1b, T-5a, F-6, T-14; then T-5 and T-6 in the order of §9.3. `argon2@0.45.2` may be added for T-6, and for nothing else.
2. **Prerequisite for using the new models against `alnajah_dev`:** the T-5a inspection report reviewed by the owner (§6.5). Tests on `alnajah_test` do not wait for it.
3. **Before any deployment (G-B):** OD-03, OD-04, OD-16, OD-15, OD-10, and a confirmation of OD-14.
4. **Before Sprint 2 (G-C):** OD-08 and OD-09b; T-11 (the admin CLI) is Sprint 2 work.
5. **Confirm at the review of the task they affect:** OD-05, OD-06, OD-07, OD-13, OD-18, OD-20.

---

## 12. Language, localisation and presentation (normative) — [Decided · D-19]

The platform is **Arabic-only**. These requirements bind every task of every sprint, not only authentication.

| # | Requirement |
| --- | --- |
| L-1 | **Arabic-only UI.** Every user-visible string — labels, placeholders, buttons, titles, empty states, tooltips, confirmations, validation messages, error messages — is Arabic. There is no English fallback and no language switch. |
| L-2 | **Full RTL.** `<html lang="ar" dir="rtl">`; layouts use logical properties (`ms-`, `ps-`, `text-start`, …), never `left`/`right`. Inherently left-to-right values — emails, phone numbers, URLs, group codes, tokens — are rendered inside `dir="ltr"` islands so they do not scramble. |
| L-3 | **Cairo typography.** The Cairo font (Arabic and Latin subsets) is the only application font; the fallback stack is defined once in the design tokens. |
| L-4 | **Arabic form validation.** Client-side validation messages and the messages derived from the server's `code` (§7.7) are Arabic. The server's English `message` is for developers and logs and is never displayed. |
| L-5 | **Arabic email templates.** Every email — starting with the verification email — has an Arabic subject, an HTML body with `lang="ar" dir="rtl"`, and a plain-text alternative. It contains no English sentence, shows the link inside an LTR island, never puts a token in the subject, and the verification email says the message can be ignored if the recipient did not sign up. The provider is independent of this requirement (OD-03). |
| L-6 | **Arabic notifications.** Toasts, banners, in-app notifications and any future push or message channel are Arabic. |
| L-7 | **Arabic dashboards.** Admin, teacher and student dashboards — including headings, table columns, chart titles and legends, filters and empty states — are Arabic. |
| L-8 | **English identifiers.** API paths, JSON field names, enum values, error and field-issue codes, TypeScript interfaces and types, database, collection, index and field names, environment variable names and log event names stay in English. |
| L-9 | **Admin-authored text shown to users** (for example the rejection or suspension reason, §4.4) is written in Arabic; the admin interface says so next to the field. |
| L-10 | **Digits.** Western digits (0–9) are used by default (A-14). |

Acceptance criteria: §8.12 (AC-LANG-01 … 05).

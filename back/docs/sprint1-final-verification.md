# Sprint 1 — final verification (S1-UNIFIED-05)

_2026-11-10 · branch `development` · contract **v0.4 Email-First Registration** (not edited) · checkpoints `4cde413`, `32d56a0` · gap closure S1-UNIFIED-06 (§13) · `alnajah_dev` indexes created in S1-UNIFIED-07 with the owner's approval (§14)_

This document records what was **actually executed** in S1-UNIFIED-05. Nothing here is claimed on the strength of source inspection alone; where a criterion was not executed, it says so. It separates three questions that must not be confused:

| | Question | Answer |
| --- | --- | --- |
| **A** | Is the Sprint 1 functional implementation complete against contract v0.4? | **Yes.** 127 of 128 criteria PASS; the remaining one (AC-DEV-01) is NOT APPLICABLE to the chosen topology (§9, §13.4). |
| **B** | Is the local development environment ready? | **Yes.** Tests and E2E run on `alnajah_test`; since S1-UNIFIED-07 `alnajah_dev` has **all 10 authentication indexes** (owner-approved, §14) and is empty. |
| **C** | Is it ready for production deployment? | **No.** Deployment gates G-B are open (§10). A finished local sprint is not a production-ready system. |

## 1. Checkpoint

`4cde413` — `chore(auth): checkpoint login and session APIs` (local; not pushed, not merged). Before it was made: backend typecheck ✅, build ✅, 1090/1090 tests; frontend typecheck ✅, lint ✅, 72/72, build ✅; 14 files, no secret (only fake values inside tests), `back/.env` and `back/.local-mail/` ignored, nothing generated tracked.

## 2. T-10 — the cleanup command

### 2.1 What the contract says (and where it is ambiguous)

| Source | Text | Used as |
| --- | --- | --- |
| §2.9 | "The orphan sweeper (T-10) deletes profiles **older than 24 hours** whose `userId` has no user, and **reports (never deletes)** a `teacher` user without a profile." | The behaviour of the command |
| AC-REG-12 | Orphan older than 24 h deleted; younger kept; profile with a user kept; twice is harmless; a teacher without a profile is reported not deleted; **counts and ids only** in the output. | Acceptance test |
| A-9 | Orphan-profile grace **24 h**. | `ORPHAN_PROFILE_GRACE_HOURS = 24` |
| §2.2 | A `pending_verification` user (student flow of Sprint 3, or legacy data) "is removed, with its profile, after `UNVERIFIED_ACCOUNT_TTL_HOURS` by the sweeper." | **Reported only** (see decision 2) |
| §6.3a, AC-REG-14 | The TTL index on `pendingRegistrations.expiresAt` is cleanup only; validity is decided by comparing dates. | Pending registrations are never deleted by the command |
| AC-DB-05 | The sweeper leaves legacy documents byte-identical. | Documents without `schemaVersion === 1` are never touched |

**Ambiguities and the safest choice made** (the contract is not changed; these are for review):

1. **"Older than 24 hours" — is exactly 24 h old included?** Not stated. Chosen: **strictly older** (`createdAt < now − 24 h`). A profile exactly 24 h old is kept; one millisecond older is deleted. Tested to the millisecond.
2. **Stale `pending_verification` users (§2.2).** Deleting a **user account** is a far heavier act than deleting an unreachable orphan profile, the only flow that creates such users (students) does not exist before Sprint 3, and AC-DB-05 forbids touching legacy ones. Chosen: the command **reports** Sprint 1 `pending_verification` users older than `UNVERIFIED_ACCOUNT_TTL_HOURS` (count and ids) and **deletes nothing**. Removing them is a decision for Sprint 3 when the student flow defines their semantics. _This is the one part of the T-10 row of the task table that is deliberately not implemented._
3. **The v0.3 obsolete requirements** (72 h expiry of unverified **teacher** accounts, overwriting an unverified account) are not revived: under v0.4 a teacher is never `pending_verification`.
4. **No scheduler is defined** by the contract. The command is run by an operator; nothing runs it automatically.

### 2.2 The command

```
npm run auth:cleanup                                          DRY RUN (default): reads, reports, changes nothing
npm run auth:cleanup -- --execute                             deletes orphan profiles (a "*_test" database only)
npm run auth:cleanup -- --execute --confirm-database <name>   required for any other database
npm run auth:cleanup -- --max-delete <n>                      deletions per run (default 100); run again to continue
npm run auth:cleanup -- --json                                machine-readable report
```

Files: `src/maintenance/orphan-cleanup.ts` (logic, MongoDB store, target guard, report), `src/maintenance/auth-cleanup.ts` (command line), `ORPHAN_PROFILE_GRACE_HOURS` in `auth.constants.ts`, script in `package.json`. No dependency added.

**What it deletes — one thing only:** a `teacherProfiles` document that (a) carries `schemaVersion === 1` and is well-formed (`userId` an ObjectId, `createdAt` a date), (b) has **no** `users` document with its `userId` (any status, any version), and (c) is **strictly older than 24 h**.

**What it only reports:** teacher users (Sprint 1) without a profile (ids); malformed profiles (ids); legacy profiles and legacy teacher users (counts); stale `pending_verification` users (count, ids); expired-but-present `pendingRegistrations` (count). **What it never touches:** `users`, `sessions`, `pendingRegistrations`, any other collection, any legacy document.

### 2.3 Safety guarantees (each one is tested — §3)

| Guarantee | Mechanism |
| --- | --- |
| Dry run is the default and cannot delete | `--execute` is required; the store opened for a dry run **throws** if asked to delete, so even a bug cannot delete |
| Exact target | Prints the database first. Execution needs a `*_test` name **or** `--confirm-database` equal to the exact name (case-sensitive). **Refused when `NODE_ENV=production`, with no override flag.** The refusal happens **before** any connection |
| Bad arguments never silently run | Unknown options, stray words and invalid `--max-delete` are refused (exit 2) |
| Ambiguous data is never a target | Wrong/missing `schemaVersion` → legacy; wrong type of `userId` or `createdAt` → malformed; both reported only. A creation date in the future counts as young |
| Re-validation close to the delete | For every candidate the user's existence is re-checked immediately before the delete |
| Conditional delete | `deleteOne({ _id, userId, schemaVersion: 1, createdAt: { $lt: cutoff } })`: a profile whose owner, marker or age changed since it was read is not deleted |
| After-the-fact detection | After a delete, the user is looked up once more; one that appeared is reported as `raceDetected` (error log with ids, exit 1) — never hidden |
| Bounded blast radius | At most 100 deletions attempted per run unless raised; the remainder is reported and later runs continue |
| Idempotent and concurrency-safe | A second/parallel run finds nothing or gets `deletedCount 0` ("already gone"); each profile is deleted exactly once, no double counting |
| Failure isolation | A delete that fails is counted and listed; the rest continue; a retry finishes. A read failure stops with a partial, clearly marked report (exit 1); connection strings are redacted |
| No secrets or personal data | Every query projects ids and dates only; reports and logs carry counts and ids only |

### 2.4 The one race that a standalone MongoDB cannot close — stated, not hidden

"No such user" and "delete the profile" **cannot be one atomic step** across two collections on a standalone server (no transactions). What protects the system is the **24-hour grace**: a registration writes the profile and its user milliseconds apart, with a freshly generated `userId` no one else can have, so a profile 24 hours old that has no user cannot belong to a registration in flight. That argument holds for every code path that exists. It does **not** hold against an external actor who inserts a user for an old profile by hand, or a database restore; for that case the command re-validates just before the delete and **detects** a user that appears afterwards (`raceDetected`, exit 1, next run lists that user as "teacher without profile"). It cannot undo the delete. A replica set (OD-16) would allow a transactional version later.

The command has been proven (tests) not to touch a registration in flight: with the user insert paused after the profile insert, a cleanup run at +23 h leaves the profile; the registration then completes with both documents intact.

## 3. Test evidence — T-10 (`tests/auth-cleanup.test.ts`, 61 tests, all on `alnajah_test`)

| # | Case | Result |
| --- | --- | --- |
| 1 | Empty database (dry run and execute) | ✅ |
| 2 | No orphans; snapshot byte-identical | ✅ |
| 3 | Orphan younger than 24 h (also 1 ms younger; future date) | ✅ kept |
| 4 | Orphan exactly 24 h; +1 ms | ✅ kept / deleted |
| 5 | Orphan older than 24 h | ✅ deleted |
| 6–8 | Valid profile with user; teacher `pending_approval`; `approved` | ✅ kept, users byte-identical |
| 9 | Teacher without a profile (student/admin ignored) | ✅ reported with id, never deleted, exit 3 |
| 10 | Legacy / other `schemaVersion` (profile, user) | ✅ counted, untouched |
| 11 | Malformed (6 variants) | ✅ reported, never deleted |
| 12 | Dry run | ✅ nothing changes; read-only store cannot delete |
| 13 | Execute (AC-REG-12 scenario) | ✅ only the old orphan deleted |
| 14 | Repeated execution | ✅ idempotent |
| 15 | 4 concurrent runs, 12 orphans | ✅ exactly 12 deleted, 0 failed |
| 16 | Race with registration (paused registration; orphan from failed compensation + retry; user appears after scan; user appears after re-check; conditional delete) | ✅ ×5 |
| 17 | Connection failure; failure on page 2 | ✅ partial report, exit 1, no leak |
| 18 | One delete fails; safe retry | ✅ |
| 19 | Exact statistics for every class, 4 page sizes; per-run limit; id-list cap | ✅ |
| 20 | No secrets/PII in reports or logs; projections only | ✅ |
| 21 | Target protection (12 unit cases + 9 command-line runs, incl. production and unknown options) | ✅ |
| 22 | Pending registrations (expired/valid) untouched; TTL index 86400 s; stale `pending_verification` reported only | ✅ |
| 23–24 | Sessions, other collections, creation of collections/indexes | ✅ byte-identical, nothing created |

Mutation check: changing the boundary comparison, and disabling the re-validation, each made the corresponding tests fail (then the code was restored). The compiled command (`node dist/maintenance/auth-cleanup.js`) was run on `alnajah_test`: dry run left 3 profiles; `--execute` deleted exactly the 30-hour-old orphan; a second `--execute` deleted nothing.

## 4. Authentication API coverage

| Endpoint | Success | Errors (all in the standard envelope) |
| --- | --- | --- |
| `POST /api/v1/auth/teacher/register` | `202 { accepted: true }` (identical for every well-formed email) | `400 VALIDATION_ERROR / INVALID_JSON`, `403 ORIGIN_NOT_ALLOWED`, `413`, `415`, `429 RATE_LIMITED` |
| `POST /api/v1/auth/verify-email` | `200 { email }` (read-only check) | `400 VERIFICATION_TOKEN_INVALID / EXPIRED / VALIDATION_ERROR`, `403`, `415`, `429` |
| `POST /api/v1/auth/resend-verification` | `200` (always) | `400`, `403`, `415`, `429` |
| `POST /api/v1/auth/teacher/complete-registration` | `201 { user }`, no cookie | `400 …TOKEN… / VALIDATION_ERROR`, `409 EMAIL_ALREADY_REGISTERED`, `403`, `413`, `415`, `429`, `500` |
| `POST /api/v1/auth/login` | `200 { user }` + `Set-Cookie` | `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED / ACCOUNT_REJECTED / ACCOUNT_SUSPENDED`, `400`, `403 ORIGIN_NOT_ALLOWED`, `413`, `415`, `429`, `500` |
| `POST /api/v1/auth/logout` | `200 { data: null }` + clearing cookie, always | `400`, `403`, `413`, `415`, `429` |
| `GET /api/v1/auth/me` | `200 { user }` | `401 UNAUTHENTICATED / SESSION_EXPIRED`, `403 ACCOUNT_REJECTED / ACCOUNT_SUSPENDED`, `429`, `500` |

GET allow-list (AC-CSRF-09) is exactly `["2:/", "2:/me"]`. No endpoint for approval, password reset or admin exists (Sprint 2 and later).

## 5. Regression results

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | ✅ **1160 passed** in 32 files (1090 before this task, +61 `auth-cleanup`, +9 `sprint1-acceptance-gaps`); two consecutive full runs |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / ✅ **72/72** / ✅ (no frontend change in this task) |
| Compiled Node ESM imports (`dist/`) | ✅ cleanup module, login service, auth routes, all eight limiters |
| Real browser E2E (headless Chrome → production Next.js → compiled API → `alnajah_test`, local outbox, no mocks) | ✅ **59/59**, re-executed in this task |

The E2E covers: email-first registration through the UI and the local outbox link; verification page; completion; `pending_approval`; wrong password and unknown email (same Arabic message); real login; cookie `HttpOnly`/`SameSite=Lax`/`Path=/`/43 characters, unreadable by JavaScript, nothing in `localStorage`; only the SHA-256 stored; refresh restores the session; guards; approval fixture → `/teacher`; logout (cookie gone, `revokedAt` set, replay → `401`); safe `next`; suspension mid-session; suspended/rejected notices; expired-session notice; admin/student fixtures; sixth failed login → Arabic throttling with countdown, `429` with `Retry-After`, another email not throttled; CORS/Origin/content-type; no overflow at 375/768/1440; `dir="rtl"`, `lang="ar"`, Cairo; no password in any URL; no unexpected console error.

## 6. Database status

| | `alnajah_test` | `alnajah_dev` |
| --- | --- | --- |
| Used for | every writing test, the E2E, the compiled-CLI check | **read-only only**: `db:inspect-users`, `db:ensure-indexes` preview, `auth:cleanup` dry run |
| State | cleaned after use; indexes present | `users` exists with **0 documents** and only `_id_`; `teacherProfiles`, `sessions`, `pendingRegistrations` do **not exist**; verdict READY |
| Index plan (recomputed from the code) | — | **10 indexes in 4 collections** (users 3, teacherProfiles 1, sessions 3, pendingRegistrations 3): 0 present, 10 to create, 0 conflicts |

Nothing was written to `alnajah_dev`, no index was created, no collection dropped, `syncIndexes()` was never called, production was never contacted. No `--execute` was run against `alnajah_dev`.

## 7. Authentication review — what was checked in this pass

| Area | Finding |
| --- | --- |
| Passwords | Argon2id (`m=19456, t=2, p=1`, NFKC), `verifyDummy` for unknown emails, rehash on login; hash never serialised (51 hasher tests) |
| Sessions | Opaque 32-byte token, only SHA-256 stored; idle 7 d / absolute 30 d decided by the server clock (TTL index independence now **tested with the index dropped**); revocation by `revokedAt`; mid-session suspension revokes |
| Cookie | HttpOnly, SameSite=Lax, Path=/, no Domain; `Secure` only in production (**not exercised over HTTPS**) |
| CSRF / CORS | Origin guard, JSON-only, preflight, no state-changing GET, allow-list; pipeline order now tested end to end (**AC-RL-04**) |
| Rate limits | Failure-based login limits (20/15 min per IP, 5/15 min per email+IP), others unchanged |
| Enumeration | Same answer for known/unknown email on register, resend, login (body and headers), verify |
| Registration | Email-first (RB-1 closed); compensation; token consumed only after the user exists |
| Serialisation | Allow-list mapper; no secret in responses or logs (several tests + E2E) |
| Arabic | Frontend maps every code to Arabic; server English messages are never shown |
| In-memory state | **Only the rate limiters** hold in-memory state (per process, reset on restart, not shared across instances — OD-05). Sessions, pending registrations, tokens and users are all in MongoDB, so a restart or a second instance loses no session or registration |
| Not run | `npm audit` / a dependency vulnerability scan was **not** run; no penetration test; no load test |

## 8. Cleanup is not a scheduler — operational notes

Orphan profiles hold no email, are unreachable through the API and block nothing, so leaving them is harmless; the command can be run when convenient. Running it in production is **disabled** until a separate policy is reviewed. Integrity events to monitor once a log pipeline exists: `auth.register.compensation_failed`, `auth.integrity.missing_profile`, `auth.cleanup.race_detected`, `auth.cleanup.delete_failed`.

## 9. Sprint 1 acceptance matrix

Statuses: **PASS** executed and passed · **PARTIAL** partly executed · **NOT TESTED** not executed · **NOT APPLICABLE** the criterion's own condition does not hold (never counted as PASS) · **FAIL** · **BLOCKED**. 128 criteria in the contract; REG-11 does not exist in v0.4 (numbering gap).

| Requirement | Status | Evidence | Remaining |
| --- | :---: | --- | --- |
| AC-REG-01…10 | PASS | `auth-registration-request` (67), `auth-schemas`, `rate-limit`, E2E A1–A6 | — |
| AC-REG-12 orphan sweeper | PASS | `auth-cleanup` (61) + compiled-CLI run | stale `pending_verification` deletion deferred (§2.1-2) |
| AC-REG-13 corrupted teacher | PASS | `auth-login` (integrity → 500, no session) | — |
| AC-REG-14 cleanup is only cleanup | PASS | `auth-registration-request` (expired document still answers EXPIRED), `auth-cleanup` (TTL index 86400, nothing deleted) | — |
| AC-VER-01…08 | PASS | `auth-registration-request`, E2E A2–A3 | — |
| AC-CMP-01…11 | PASS | `auth-completion` (56), E2E A4–A5 | — |
| AC-RB1-01…08 | PASS | `auth-rb1-attacks` (10), `auth-session-api` (RB-1 end to end) | — |
| AC-LOG-01…10 | PASS | `auth-login` (55), `auth-session-api` (30), E2E B, C, G, L | — |
| AC-ME-01…07 | PASS | `auth-session-api`, `auth-middleware`, E2E D, I, J | — |
| AC-SES-01…13 | PASS | `session-service` (42), `auth-middleware`; **AC-SES-04 added now** (`sprint1-acceptance-gaps`) | — |
| AC-RBAC-01…06 | PASS | `auth-middleware` on throw-away routes (the AC is defined that way) | no real approved-only endpoint exists yet to exercise it |
| AC-CORS-01…03 | PASS | `cors`, `security`, E2E M | — |
| AC-CSRF-01…11 | PASS | `security` (125), `auth-login`, E2E M | — |
| AC-CSRF-12 cookie flags | PASS | `auth-login` (AC-LOG-01), E2E C1 | `Secure` over HTTPS not executed |
| AC-CSRF-13 [manual] foreign page | PASS | **S1-UNIFIED-06, §13.1**: real page served from `http://localhost:3001` in Chrome with a live session — fetch (JSON, text/plain, no-cors), `sendBeacon`, HTML form posts to login/logout/register/complete, with and without cookies | — |
| AC-PWD-01…11 | PASS | `password-hasher` (51) | PWD-11 informational |
| AC-DB-01…08 | PASS | `db-safety`, `index-management`, `auth-models`, `auth-model-policy`, `test-db`, `auth-cleanup` | AC-DB-03 against `alnajah_dev` **not executed** (owner approval pending) |
| AC-LANG-01 | PASS | `front/tests/messages.test.ts`, `copy.test.ts` | — |
| AC-LANG-02 [manual] | PASS (scope: pages that exist) | `copy.test.ts` + Arabic observed in the whole E2E | checklist must be re-run for every future page |
| AC-LANG-03 | PASS | `verification-email` (50) | — |
| AC-LANG-04 [manual] LTR islands | PASS | **S1-UNIFIED-06, §13.2**: computed `direction`/`text-align`/`unicode-bidi` in the real DOM at 375 and 1440; word-by-word visual-order measurement at 375/768/1440 (0 violations) | — |
| AC-LANG-05 | PASS | **added now**: scan test (`sprint1-acceptance-gaps`) | — |
| AC-RL-01…03 | PASS | `auth-login`, `login-limiter` (8), E2E L | — |
| AC-RL-04 pipeline order | PASS | **added now** (`sprint1-acceptance-gaps`) | — |
| AC-RL-05 `TRUST_PROXY` | PASS | `trust-proxy` | — |
| AC-DEV-01 [manual] optional proxy | NOT APPLICABLE | **S1-UNIFIED-06, §13.4**: the criterion applies only "if the development proxy is used"; the project uses the direct topology of §2.14.1 (no rewrites, absolute API URL). Not executed, not counted as PASS | becomes required only if a developer adopts the proxy |
| AC-DEV-02 | PASS | `auth-helpers`, `auth-middleware` | — |
| AC-DEV-03 | PASS | `GET /auth/me` carried no `Content-Type` and triggered no preflight (E2E D3) | — |
| AC-SEC-01 | PASS | `mail`, `verification-email`, secret-leak tests in `auth-login`/`auth-session-api`/`auth-cleanup` | — |
| AC-MAN-01 [manual] | PASS | E2E A–G (cookie invisible to `document.cookie`); the link came from the local outbox instead of the console mailer | — |
| AC-MAN-02 [manual] | PASS | E2E J1–J2 | — |
| AC-MAN-03 [manual] | PASS | **S1-UNIFIED-06, §13.3**: the verification flow in 10 states × 375/768/1440 (30 layouts) in a real browser against the real API; loading and network-failure states produced by holding/failing the browser's own request (CDP), never by a mocked response | — |

**Totals (128 criteria, counted by criterion, recalculated in S1-UNIFIED-06):** PASS **127** · NOT APPLICABLE **1** (AC-DEV-01) · PARTIAL 0 · NOT TESTED 0 · FAIL 0 · BLOCKED 0. NOT APPLICABLE is not PASS.

**Task table:** T-1, T-1b, T-2, T-3, T-4, T-5a, T-5, T-6, T-7, T-14, T-8b, T-9, T-10, T-12, T-13 ✅ · T-8 superseded by T-8b · T-11 is Sprint 2. T-5 "use against `alnajah_dev`" is waiting for the owner's approval of the index run.

## 10. Remaining decisions

**Local (do not block the next sprint):**
- ~~Owner approval for the `alnajah_dev` index run~~ — **done in S1-UNIFIED-07** (§14): approved by the owner, 10 indexes created, verified against the source.
- OD-06 (phone), OD-07 (subjects/grades), OD-08 (rejected re-apply) — product decisions with defaults in place.
- Whether to delete stale `pending_verification` users (Sprint 3, with the student flow).

**Production (gate G-B, all open — production readiness: NOT ready):**
- OD-03 **no mail provider**: in production the mail service is `UnconfiguredMailService`, so no verification email can be sent and **registration cannot work**.
- OD-04 domains, cookie scope, production `TRUST_PROXY`; the `Secure` cookie path has never run over HTTPS.
- OD-15 **no security headers** (HSTS, CSP, `X-Content-Type-Options`, frame protection) on the API or the Next.js app.
- OD-16 production database topology unknown; indexes must be created **before** first traffic (`autoIndex` is off outside tests).
- OD-05 rate limiters are in-memory: reset on restart, not shared across instances, so scaling out multiplies the limits.
- No admin bootstrap (T-11, Sprint 2): until it exists nobody can approve a teacher, and there is no password reset.
- No structured logging or alerting; integrity events are only log lines.
- Unverified: dependency audit, HTTPS behaviour, load behaviour, backups.

## 11. Contract observations (for separate review — contract not edited)

1. T-10's table row mentions the unverified-account expiry; §2.9 and AC-REG-12 do not. Resolved conservatively (report-only), see §2.1-2.
2. "Older than 24 hours" does not say whether exactly 24 h is included; chosen strict.
3. No contradiction between v0.4 and the implementation was found. The earlier observations (limiter-before-handler on the (email, IP) limiter, `500` without clearing the cookie on a failed logout write, `/me` limiter counting unauthenticated calls) stand.

## 12. Verdict

**Sprint 1 — CLOSED for local development: (1) functional implementation complete; (2) local development environment ready, including the indexes on `alnajah_dev` (S1-UNIFIED-07); (3) not production ready.** All 128 criteria are accounted for: 127 PASS on executed evidence, 1 NOT APPLICABLE with a documented reason, none partial, untested, failed or blocked (§9, §13, §14).

**Recommended next task (exactly one):** Sprint 2, task **T-11 — the admin bootstrap CLI** (§2.8, OD-09b): the prerequisite for approving any teacher. Not started.

## 13. S1-UNIFIED-06 — closing the acceptance gaps (2026-11-10)

Checkpoint **`32d56a0`** — `chore(auth): complete sprint 1 cleanup and verification` (local; checks before it: backend 1160/1160, frontend 72/72, typecheck/lint/build ✅). Real browser = headless Chrome driven over CDP → production Next.js build on `:3000` → compiled API on `:4000` (`NODE_ENV=development`, local outbox) → MongoDB **`alnajah_test`**. Script and screenshots are in the session scratchpad, not in the repository. **99/99 checks passed** on a fresh run (after a first run in which one assertion of the script itself was wrong and was corrected — the recorded behaviour was the same).

### 13.1 AC-CSRF-13 — a real second local origin

A throw-away page was served from **`http://localhost:3001`**. The victim first logged in on `:3000` (approved-teacher fixture in `alnajah_test`, real Argon2id hash, real login) and held a live cookie.

| Attempt from `:3001` (with the victim's cookie) | What the browser/network showed |
| --- | --- |
| `fetch` POST JSON to logout, login (correct password), register | Preflight `OPTIONS` answered **without** `Access-Control-Allow-Origin`; Chrome blocked (`PreflightMissingAllowOriginHeader`); **the POST was never sent**; the page got `TypeError` |
| `fetch` POST `text/plain`, `mode: no-cors` to logout, login, register, complete-registration | Sent **with the cookie** (same site) and `Origin: http://localhost:3001` → **`403`** each; the page got an opaque response (status 0, unreadable) |
| `navigator.sendBeacon` to logout | Sent with the cookie → **`403`** |
| HTML form POST (`x-www-form-urlencoded`) to logout, login (correct password), register | Top-level navigation with the cookie → **`403 ORIGIN_NOT_ALLOWED`**, no `Set-Cookie` |
| `GET /auth/me` with credentials (cors and no-cors) | Server answered (GET has no side effects, §2.11.3 S-1) but **without** `Access-Control-Allow-Origin`: the page got `TypeError` / an opaque response and could read nothing; no renewal cookie |
| `GET /auth/logout` | `404` (not a route) |
| `document.cookie` on `:3001` | does not contain the session cookie (HttpOnly) |
| **Afterwards on `:3000`** | same cookie value; `/teacher` still open; `GET /auth/me` `200`; **DB: no session revoked or created, user document byte-identical (no `lastLoginAt`), no pending registration created** |
| **Without cookies** (login CSRF) | JSON login CORS-blocked (not sent); text/plain and form login `403`; no cookie planted; no session created |

No CORS rule or middleware was changed. Observation: the preflight for a disallowed origin is answered `200` without CORS headers (the `cors` package's behaviour); browsers treat that as a refusal, as shown.

### 13.2 AC-LANG-04 — direction in the real DOM

Computed in Chrome (`getComputedStyle`), at 375 and 1440 px: `<html dir="rtl" lang="ar">`; the email fields of **login** and **teacher registration** have `direction: ltr`, `text-align: right`, inside an `rtl` parent (the **resend form** on the expired-link view: `direction: ltr`, alignment not measured); on the **completion form** `phone` and `yearsOfExperience` are `ltr`/`right` while `fullName` follows the page (`rtl`); the **verified email** (completion header) and the address on **check-email** are `<bdi>` islands with `direction: ltr` and `unicode-bidi: isolate`, whose first character renders left of their last. A word-by-word measurement of the check-email sentence (prefix — email — suffix) at 375/768/1440, with a short and a long address, found **0** visual-order violations (each logical successor sits to the left on its line). Labels and validation messages (empty, malformed email, completion errors) contain Arabic and no English words. Note: an early reading of a screenshot suggested a wrong order; the measurement showed it was a misreading, not a defect.

### 13.3 AC-MAN-03 — the verification flow at 375 / 768 / 1440

| State | How it was produced | Verified at every width |
| --- | --- | --- |
| No token | `/verify-email` | Arabic "invalid link" view |
| Invalid token | random 43-character token → **real API** `400 VERIFICATION_TOKEN_INVALID` | Arabic view, two actions |
| Expired token | real registration whose pending record was then aged in `alnajah_test` (**fixture**) → real API `VERIFICATION_TOKEN_EXPIRED` | Arabic view + resend field (`ltr`) |
| Initial loading | the browser's real verify request **held** by CDP, then released to the real API | Arabic `role="status"` message; token already removed from the address bar |
| Valid token / form | real token from the local outbox | form shown; **focus moves to the heading**; Tab reaches the first field with a **visible focus ring** (`:focus-visible`) |
| Validation errors | empty submit (client side, no request) | `aria-invalid` fields, Arabic messages, **focus on the first invalid field** |
| Submission loading | the real completion request held by CDP | Arabic "creating the account…" button text; fieldsets disabled (no double submit) |
| Network failure on submit | the held request **failed by the browser** (CDP `failRequest`) — **injected failure, no mocked response** | Arabic connection message + retry; typed values kept; **token not consumed** (pending record still present) |
| Success | retry → real API `201` | Arabic success view + login link; user `pending_approval` in the DB |
| Network failure on the initial check | verify request failed by the browser (**injected**) | Arabic connection message + usable retry |

For all **30 state × width layouts**: no horizontal overflow (`scrollWidth = clientWidth`), `dir="rtl"`, `lang="ar"`, body and buttons in **Cairo**, no overlapping and no off-screen controls, every button/input ≥ 36 px tall, Arabic text with no English word (the user's own email excluded).

### 13.4 AC-DEV-01 — not applicable

§2.14.1 makes the **direct** topology (`:3000` ↔ `:4000`, CORS with credentials) the default and tested one; §2.14.2's proxy is "not required" and AC-DEV-01 checks it "if the development proxy is used". `next.config.ts` has no rewrites and the API base URL is the absolute default. No proxy was introduced. Status: **NOT APPLICABLE** — not executed and not counted as PASS.

### 13.5 `alnajah_dev` preflight (read-only) — approval checklist

Read-only commands only (`db:inspect-users`, `db:ensure-indexes` preview with `--json`, `auth:cleanup` dry run). Plan recalculated from `src/modules/auth/auth-indexes.ts` and from the live database.

| Item | Value |
| --- | --- |
| Database | **`alnajah_dev`** on `127.0.0.1:27017`, MongoDB 9.0.4, **standalone** |
| Collections | `users` exists (**0 documents**, only `_id_`); `teacherProfiles`, `sessions`, `pendingRegistrations` **do not exist** |
| Indexes to create | **10**: `users.email_1` (unique) · `users.emailVerification.tokenHash_1` (unique, partial `{ tokenHash: { $type: "string" } }`) · `users.role_1_status_1_createdAt_-1` · `teacherProfiles.userId_1` (unique) · `sessions.tokenHash_1` (unique) · `sessions.userId_1` · `sessions.expiresAt_1` (**TTL 86400 s**) · `pendingRegistrations.email_1` (unique) · `pendingRegistrations.tokenHash_1` (unique) · `pendingRegistrations.expiresAt_1` (**TTL 86400 s**) |
| Unique / TTL | 6 unique, 2 TTL (cleanup only — validity is decided by the clock), 1 partial |
| Conflicts / blockers | **0 / 0**; the plan reports `canExecute: true` |
| Effect on current data | none — no document exists; the three missing collections would be created empty by the index build; the command only creates, never drops or alters |
| Safe to execute? | **Yes, technically** — awaiting the owner's explicit approval. **Not executed.** |

### 13.6 Cleanup dry run on `alnajah_dev`

`npm run auth:cleanup` (dry run, exit 0): 0 profiles scanned, 0 eligible, 0 deleted, 0 teachers without a profile, 0 stale `pending_verification` users, 0 pending registrations, no error. The read-only inspection and the index plan taken **before and after** the dry run are **identical**: nothing was written, no user, profile, session or pending registration was removed, no collection or index was created. `--execute` was not run on `alnajah_dev`. The standalone-MongoDB limitation stands as written in §2.4: "no user" and "delete" are **not** atomic across collections; the 24-hour grace and after-the-fact detection cover it, nothing more is claimed.

### 13.7 Regression in this pass

Backend typecheck ✅, build ✅, **1160/1160** (32 files); frontend typecheck ✅, lint ✅, **72/72**, build ✅; compiled ESM imports ✅; **real E2E 59/59** re-run on `alnajah_test`; **gap-closure browser checks 99/99**. No source file changed after checkpoint `32d56a0`; only these two documents.

## 14. S1-UNIFIED-07 — development database indexes (2026-11-10)

**Owner authorization.** Before any write, the exact plan (database, collections, ten indexes, effects, risks) was presented and the owner answered **"أوافق على التنفيذ"** (approve execution). No write happened before that answer.

**Before (read-only).** `mongodb://127.0.0.1:27017/alnajah_dev` (from `back/.env`, `NODE_ENV=development`), MongoDB 9.0.4 standalone, no production connection. One collection, `users`, with **0 documents** and only `_id_`; no other collection. Preview: 0 present, **10 to create, 0 conflicting**, `canExecute: true`, no blockers.

**Execution** — the reviewed command only: `npm run db:ensure-indexes -- --execute --confirm-database alnajah_dev` → exit 0, `Created:` all ten, `Already present: (none)`, `After: 10 present, 0 missing, 0 conflicting`. No `syncIndexes`, no drop, no document written.

| Collection | Indexes now present (besides `_id_`) | Documents |
| --- | --- | ---: |
| `users` | `email_1` unique · `emailVerification.tokenHash_1` unique, partial `{ "emailVerification.tokenHash": { $type: "string" } }` · `role_1_status_1_createdAt_-1` | 0 |
| `teacherProfiles` | `userId_1` unique | 0 |
| `sessions` | `tokenHash_1` unique · `userId_1` · `expiresAt_1` TTL 86400 s | 0 |
| `pendingRegistrations` | `email_1` unique · `tokenHash_1` unique · `expiresAt_1` TTL 86400 s | 0 |

**Verification (read-only).** A live listing compared index by index with `AUTH_INDEXES` (key, unique, TTL, partial filter): **10/10 identical**, no extra index, `_id_` intact everywhere, no unexpected collection, **0 documents** in the database. A second preview: **10 present, 0 to create, 0 conflicting**. `db:inspect-users`: 0 documents, READY.

**Cleanup dry run** on `alnajah_dev`: exit 0, nothing scanned, nothing eligible, nothing deleted, no integrity finding, no error. The database listing before and after the dry run — and again after the full backend and frontend test suites — is **byte-identical**: no test wrote to `alnajah_dev`.

**Tests.** Backend typecheck ✅, build ✅, **1160/1160** (32 files, all writes on `alnajah_test`); frontend typecheck ✅, lint ✅, **72/72**, build ✅. No registration or login was run against `alnajah_dev`.

**Rollback (not performed, for the record).** The indexes can only be removed by dropping them explicitly; nothing does that automatically, and it requires a separate owner decision.

**Production blockers (unchanged):** OD-03 mail provider, OD-04 domains / `TRUST_PROXY` / `Secure` cookies over HTTPS, OD-15 security headers, OD-16 production database and its index run, OD-05 in-memory rate limits, no admin bootstrap (T-11) and no password reset, no structured logging/alerting, no dependency audit or load test.

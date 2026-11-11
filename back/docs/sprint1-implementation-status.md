# Sprint 1 — Implementation status

| | |
| --- | --- |
| **Date** | 2026-11-09 |
| **Branch / base** | `development`, based on `6458e4f`. This state is saved as a **local checkpoint commit** (S1-BASELINE-01: `chore(auth): checkpoint sprint 1 foundation and contract`). Nothing has been pushed or merged. |
| **Contract** | [`contracts/sprint1-auth-contract.md`](contracts/sprint1-auth-contract.md) — **v0.3 — Implementation Ready** (S1-DEC-01). No blocking contradiction remains. |
| **Last code pass** | Foundation tasks F-1 … F-4, T-1 … T-4, T-12 (guard) and the Frontend part of T-13 were implemented and verified (§3). |
| **Last pass (S1-DEC-01)** | **Documentation only.** No application code, dependency or branch was touched; the test counts in §3 are from the previous code pass. |
| **Code pass (BE-02A)** | T-1b implemented and the read-only inspection of `alnajah_dev.users` run. Backend: typecheck ✅, build ✅, **449 tests passed** in 14 files. Details: [`be-02a-t1b-and-users-inspection-report.md`](be-02a-t1b-and-users-inspection-report.md). |
| **Code pass (FE-02A)** | Frontend part of T-13 and F-6: `AuthProvider`, guards, registration, login, verification, pending/rejected/suspended screens. Frontend: typecheck ✅, lint ✅, **62 tests**, build ✅; 77 browser checks against a **mock** API. |
| **Latest pass (S1-UNIFIED-07, 2026-11-10)** | **Owner-approved** index run on `alnajah_dev`: `db:ensure-indexes --execute --confirm-database alnajah_dev` created **10/10** indexes (0 conflicts); verified against the source definitions, 0 documents, preview now 10 present / 0 missing. Cleanup dry run clean. Backend 1160/1160, frontend 72/72. **Sprint 1 closed for local development; not production ready.** Details in `sprint1-final-verification.md` §14. |
| **Pass (S1-UNIFIED-06, 2026-11-10)** | Checkpoint `32d56a0`, then the last acceptance gaps closed in a real browser on `alnajah_test` (**99/99**): **AC-CSRF-13** (real page on `localhost:3001`), **AC-LANG-04** (computed DOM direction + visual-order measurement), **AC-MAN-03** (verification flow, 10 states × 375/768/1440). **AC-DEV-01 NOT APPLICABLE** (no proxy in use). Matrix: **127 PASS, 1 NOT APPLICABLE**, 0 partial/untested/failed. Backend 1160/1160, frontend 72/72, E2E 59/59. `alnajah_dev`: read-only preflight only — 10 indexes to create, 0 conflicts, **not executed**. No source change; details in `sprint1-final-verification.md` §13. |
| **Code pass (S1-UNIFIED-05, 2026-11-10)** | Checkpoint `4cde413` (login and session APIs), then **T-10** (`npm run auth:cleanup`: dry run by default; deletes only Sprint 1 orphan teacher profiles strictly older than 24 h, reports everything else) and the Sprint 1 final verification. Backend: typecheck ✅, build ✅, **1160 tests passed** in 32 files (1090 before). Frontend unchanged: typecheck ✅, lint ✅, **72 tests** ✅, build ✅. **Real browser E2E 59/59** re-run on `alnajah_test`. **Nothing was written to `alnajah_dev`** (read-only checks only). Acceptance matrix and verdict in `sprint1-final-verification.md`. Work after the checkpoint is not committed. |
| **Code pass (S1-UNIFIED-04, 2026-11-10)** | Checkpoint `5224f79`, then **F-5** (failure-only login limits) and **T-9** (`POST /auth/login`, `POST /auth/logout`, `GET /auth/me`). Backend: typecheck ✅, build ✅, **1090 tests passed** in 30 files (998 before). Frontend: typecheck ✅, lint ✅, **72 tests** ✅, build ✅ — **no Frontend change was needed**. **59/59 real-browser checks** (real Next.js + real API + `alnajah_test`, no mock): register → verify → complete → login → refresh → logout. **Nothing was written to `alnajah_dev`.** Work after the checkpoint is not committed. Details in §13. |
| **Code pass (S1-UNIFIED-03, 2026-11-10)** | Checkpoint `1209149`, then **RB-1 resolved by email-first registration** (contract **v0.4**, decision D-21): new `pendingRegistrations` collection, `POST /auth/teacher/complete-registration`, a read-only `verify-email`, an email-only `register`, Frontend flow, local mail outbox. Backend: typecheck ✅, build ✅, **998 tests passed** in 27 files (948 before). Frontend: typecheck ✅, lint ✅, **72 tests** ✅, build ✅. **37/37 real-browser checks against the real API on `alnajah_test`.** **Nothing was written to `alnajah_dev`.** Work after the checkpoint is not committed. Details in §12. |
| **Code pass (S1-UNIFIED-02, 2026-11-10)** | Local checkpoint commit `abae06b`, then **T-14** (Arabic verification email) and **T-8** (`POST /auth/teacher/register`, `POST /auth/verify-email`, `POST /auth/resend-verification`). Backend: typecheck ✅, build ✅, **948 tests passed** in 25 files (688 before). Frontend: typecheck ✅, lint ✅, **62 tests** ✅, build ✅, not modified. **Nothing was written to `alnajah_dev`.** Work after the checkpoint is not committed. Details in §11. **Release blocker RB-1 (account pre-hijacking) is open (§11.4).** |
| **Code pass (S1-UNIFIED-01, 2026-11-10)** | **T-5** (models), **T-6** (`PasswordHasher`, `argon2@0.45.2`), **T-7** (session service, `requireAuth`/`requireRole`/`requireApproved`, `isFrontendInitiated`, `toAuthUser`), the explicit **`db:ensure-indexes`** command (rest of T-5a) and the user/session fixtures (T-12). Backend: typecheck ✅, build ✅, **688 tests passed** in 21 files (+239). Frontend re-verified unchanged. **Nothing was written to `alnajah_dev`.** Nothing is committed. Details in §10. |

## 1. Decisions finalised in S1-DEC-01

| Decision | Outcome | Contract |
| --- | --- | --- |
| **OD-01** Session strategy | MongoDB-backed opaque server-side sessions; no JWT in the MVP (**D-13**) | §2.3, §2.4 |
| **OD-02** Password hashing | Argon2id with `argon2@0.45.2` (pinned), OWASP minimum parameters (19 MiB, t=2, p=1), NFKC normalisation, the `PasswordHasher` interface (**D-14**) | §2.7 |
| **OD-09** First admin | Secure CLI script in **Sprint 2**; public admin registration prohibited (**D-15**). Sub-decisions (forced password change, 2FA, last-admin protection) remain open as OD-09b | §2.8 |
| **OD-11** Unverified re-registration | An unverified account is **never overwritten** without proof of email ownership; unverified accounts expire after 72 h (**D-16**). The v0.2 "replace" rule is withdrawn | §2.9 |
| **OD-17** Test database | `alnajah_test` only, guarded (**D-18**) | §6.5 |
| Existing `alnajah_dev.users` | Inspect read-only first; never delete, drop, sync indexes or overwrite; `schemaVersion` marker; safe idempotent index creation (**D-18**) | §6.5 |
| Language | Arabic-only product: UI, RTL, Cairo, validation messages, emails, notifications, dashboards; English identifiers (**D-19**) | §12 |
| Topology | Direct CORS by default; optional same-origin dev proxy under constraints; `TRUST_PROXY`; client `Content-Type` only with a body (**D-20**) | §2.14 |

Decisions added by the architect pass beyond what was dictated (easy to revert **before T-6 / T-8**, impossible to change cheaply afterwards): **NFKC normalisation of passwords** (cannot be changed later without invalidating every stored hash), the **72-hour unverified-account expiry** (value tunable, A-12), the **login IP limiter counting failures only** (A-2), and the **`schemaVersion` marker**.

## 2. Task status

Legend: ✅ done and verified · ◐ partly done · **ready** = nothing blocks starting it · *Sprint 2* = deferred by decision.

| ID | Task | Status | Notes |
| --- | --- | :---: | --- |
| F-1 | Validation issue codes | ✅ | `src/utils/validation.ts` |
| F-2 | CORS additions | ✅ | `src/app.ts` |
| T-1 | Auth environment variables | ✅ | `src/config/env.ts` |
| F-3 | Cookie helper | ✅ | `src/utils/cookies.ts`, no dependency |
| F-4 | 16 KB body limit on `/auth` | ✅ | `src/middlewares/body-parsers.ts` |
| T-2 | Security middleware | ✅ | `src/middlewares/security.ts` |
| T-3 | In-house rate limiting | ◐ | IP-level mounted; email-level limiter built, mounted by T-9 |
| T-4 | Mail interface and stand-ins | ✅ | no provider (OD-03) |
| T-12 | Test-database guard and user/session fixtures | ✅ | guard (earlier) + `tests/helpers/auth-fixtures.ts` (S1-UNIFIED-01) |
| T-13 | Frontend types, client, wrappers, Arabic catalogue, `AuthProvider`, guards and pages | ✅ Frontend / ◐ end-to-end | done in FE-02A; a real end-to-end run needs T-8/T-9 (the six routes do not exist yet) |
| **T-1b** | `TRUST_PROXY`, `UNVERIFIED_ACCOUNT_TTL_HOURS`, refuse `__Host-` outside production | ✅ | done in BE-02A; see [`be-02a-t1b-and-users-inspection-report.md`](be-02a-t1b-and-users-inspection-report.md) |
| **F-5** | Login IP limiter: failures only, 20 per 15 min | ✅ | done in S1-UNIFIED-04 (§13); the per-(email, IP) limiter (5 failures / 15 min) is mounted in the login chain |
| **F-6** | Client: `Content-Type` only on requests with a body | ✅ | done in FE-02A (`front/src/lib/api-client.ts`); verified in a real browser against a mock |
| **T-5a** | Read-only inspection of existing `users` data + `db:ensure-indexes` | ✅ built / ⏳ not run on `alnajah_dev` | inspection re-run 2026-11-10: still **0 documents, only `_id_`, READY**. `npm run db:ensure-indexes` is built (preview by default; `--execute` creates missing indexes only). Its **preview** against `alnajah_dev` shows 7 indexes to create. **It has not been executed there**: that needs the owner's go-ahead (R-DB4) |
| T-5 | Models and indexes | ✅ | `User`, `TeacherProfile`, `Session`, `PendingRegistration`; indexes created on `alnajah_dev` with the owner's approval (S1-UNIFIED-07) |
| T-6 | `PasswordHasher` (`argon2@0.45.2`) | ✅ | AC-PWD-01…11 pass; native module loads on this machine (Windows x64, Node 24.20.0); hash ≈ 30 ms, verify ≈ 31 ms (§10) |
| T-7 | Session service, `requireAuth`/`requireRole`/`requireApproved` | ✅ | AC-SES-01…13, AC-RBAC-01…06, AC-ME-01…07 at middleware level, AC-DEV-02 pass. **No public route uses them yet** (T-8/T-9) |
| **T-14** | Arabic verification email template | ✅ | `src/modules/mail/templates/verification-email.ts`; AC-LANG-03 covered by `tests/verification-email.test.ts` (S1-UNIFIED-02) |
| T-8 | Register, verify, resend — v0.3 design | superseded | replaced by T-8b (§12); the v0.3 code and tests were removed |
| **T-8b** | **Email-first registration (v0.4)** | ✅ | four POST endpoints, `pendingRegistrations`, Frontend flow, local outbox; **RB-1 resolved** (§12.3) |
| T-9 | Login, logout, me | ✅ | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`; AC-LOG-*, AC-ME-*, AC-RL-*, AC-CSRF-09/10 covered (§13) |
| T-10 | Sweeper: orphan profiles; integrity report | ✅ | `npm run auth:cleanup` (§14). Stale `pending_verification` users are **reported, not deleted** (deferred to Sprint 3) |
| T-11 | Admin bootstrap CLI | *Sprint 2* | OD-09b |

**Recommended order (done: T-1b, T-5a, T-5, T-6, T-7, T-14, T-8b, F-5, T-9, T-10, F-6, T-13, `alnajah_dev` indexes):** Sprint 1 is closed for local development → Sprint 2, first task T-11 (admin bootstrap CLI).

## 3. Verification results (previous code pass; unchanged since)

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | ✅ **313 passed, 0 failed, 0 skipped**, 11 files (security 111, cookies 42, test-db 35, rate-limit 31, validation 26, config 22, body-limit 13, mail 12, cors 9, errors 7, health 5) |
| Frontend `typecheck` / `lint` / `build` | ✅ / ✅ / ✅ |
| Dependencies | unchanged in both projects |
| API client smoke test | ✅ 25 checks (live API, fake servers, network failure) |
| Real browser (headless Chrome on `localhost:3000`) | ✅ preflighted JSON `POST` readable; `text/plain` → `415` readable; custom and `Authorization` headers blocked; `429` with readable `Retry-After`; `127.0.0.1` origin blocked |
| Test-database guard | ✅ refuses `alnajah_dev` (verified by hand), accepts `alnajah_test` |

## 4. What the S1-DEC-01 pass verified

| Check | Result |
| --- | --- |
| Implementation inspected (security middleware, rate limits, mail, cookies, env, response conventions) | confirmed: login IP limiter counts **all** requests at 10/15 min (contract now says failures only, 20/15 min → F-5); no `TRUST_PROXY` (→ T-1b); client sets `Content-Type` on `GET` (→ F-6) |
| `argon2` package (npm registry + tarball, **not installed**) | 0.45.2, published 2026-11-03; MIT; one maintainer; ~3.6 M downloads/week; `engines.node >= 16.17`; README: tested on Node ≥ 22; N-API 8 (Node 24.20 has N-API 10); tarball ships `win32-x64` and Linux/macOS/FreeBSD prebuilt binaries; machine is Windows x64, Node 24.20.0; install script `node-gyp-build` only compiles when no prebuilt binary matches |
| Runtime load of `argon2` | **Not verified** (nothing may be installed). First test of T-6 (AC-PWD-01) |
| `crypto.argon2` built into Node 24.20 | present (`function`); not chosen, possible later behind the same interface |
| Invisible/bidi characters | scanned 63 files in `back/` and `front/`: **0 lines**; the identifiers `alnajah_dev`, `alnajah_test`, `alnajah_sid` are pure ASCII (`alnajah_TEST` is a deliberate negative case in the guard test) |
| Contract consistency (automated) | ✅ all references resolve (21 decisions, 112 acceptance criteria, 16 task ids), tables well-formed, no stale statements, no invisible characters, header links resolve |

## 5. Clarifications C-1 … C-7 — resolved

| ID | Resolution | Contract | Code impact |
| --- | --- | --- | --- |
| C-1 | Pipeline order as a table; IP-level limits before parsing, email-level after; login IP limit counts failures only | §2.10, §2.11.2 | F-5; the email-level limiter is mounted by T-9 |
| C-2 | Express 5 behaviour documented; GET allow-list by signature (`["2:/"]` today, `["2:/", "2:/me"]` after T-9); guards mounted by mount path | §2.11.3 S-3, §2.11.5 | none (already implemented and tested) |
| C-3 | `me` and `logout` have independent counters | §2.10 | none |
| C-4 | An unknown key's **name** appears in `path`, its value never does | §3.3 | none |
| C-5 | `ResendVerificationResponse` in the Frontend types | §7.1 | none (already added) |
| C-6 | `Content-Type` only on requests with a body | §2.14.4, §7.2 | F-6 |
| C-7 | `TRUST_PROXY`: unset by default, accepts `loopback` or a positive integer, refuses `true`/lists; no production value assumed | §2.14.3 | T-1b |

Also reconciled: `S-2` renewal now works in the same-origin development proxy through `isFrontendInitiated` (`Sec-Fetch-Site: same-origin` + allowed `Referer` when `Origin` is absent).

## 6. Existing database — `alnajah_dev.users`

`alnajah_dev` already contains a collection named `users` that this project did not create. Its contents and indexes have never been read by this project. The rules of contract §6.5 apply to every task that touches it:

1. **Inspect first, read-only** (T-5a): counts, index specifications, field names and types from a bounded sample — never values.
2. **Never delete** the collection, an index or documents automatically; never call `syncIndexes()`; `autoIndex` is off outside tests.
3. **Never overwrite** existing users: inserts only; updates by `_id` and only on documents with `schemaVersion = 1`; legacy documents are never modified, deleted or returned.
4. **Create indexes safely**: one explicit idempotent command that only creates missing indexes and aborts on any conflict, after the owner has reviewed the inspection report; a local export beforehand is recommended.
5. **Automated tests use `alnajah_test` only.**

## 7. Remaining gates

| Gate | Items | Blocks |
| --- | --- | --- |
| *Before using the new models on `alnajah_dev`* | the T-5a report reviewed by the owner (it exists: BE-02A report, re-confirmed 2026-11-10), the owner's confirmation that `alnajah_dev.users` may hold the platform's users (BE-02A §9 condition 1), then `npm run db:ensure-indexes -- --execute --confirm-database alnajah_dev` | only that use; the models are built and tested on `alnajah_test` |
| **G-B** (before any deployment) | OD-03 email provider, OD-04 domains and cookie scope (also the production `TRUST_PROXY` value), OD-16 production database, OD-15 security headers, OD-10 terms/privacy; confirm OD-14 | deployment, not coding |
| **G-C** (before Sprint 2) | OD-08 rejected-teacher policy, OD-09b admin sub-decisions | Sprint 2 |
| Confirm at review | OD-05, OD-06, OD-07, OD-12, OD-13, OD-18, OD-20 | nobody |
| Deferred hardening | OD-19 (create the user only after verification) | nobody; residual risk of §2.9 accepted for the MVP |

**Blocking decisions for starting implementation: none.** OD-01 and OD-02 are resolved. The `argon2` runtime risk (AC-PWD-01) is **closed**: the native module loads and round-trips on this machine.

## 8. Observations

- The residual risk accepted in §2.9: someone can register another person's email with their own password; if the mailbox owner verifies *that* account they cannot recover it until password reset exists (not in Sprint 1). Mitigated by the Arabic email wording, the 72-hour expiry, rate limits and admin approval.
- Password reset is the natural first follow-up for a Sprint 2 candidate list; it also closes the gap above.
- No `CLAUDE.md` exists in the repository or the user profile; only `front/AGENTS.md`.
- The Frontend has no test runner (OD-20); its criteria are manual or script-based.

## 9. Commands

```bash
# Backend (from back/)
npm run typecheck && npm run build && npm test

# Frontend (from front/)
npm run typecheck && npm run lint && npm test && npm run build

# Database tooling (from back/) — the database is whatever MONGODB_URI names; the first output line says which
npm run db:inspect-users                       # read-only
npm run db:ensure-indexes                      # read-only PREVIEW (default)
npm run db:ensure-indexes -- --execute         # creates missing indexes; "*_test" databases only
npm run db:ensure-indexes -- --execute --confirm-database <exact name>   # any other database, after review
```

Database tests need a MongoDB server at the URI configured in `vitest.config.ts` (`alnajah_test`); without one they are reported as skipped, never faked.

## 10. S1-UNIFIED-01 — what was built, how it was verified (2026-11-10)

### 10.1 Built

| Area | Files (all under `back/src/`) |
| --- | --- |
| Constants, index list | `modules/auth/auth.constants.ts`, `modules/auth/auth-indexes.ts` (one list read by the schemas **and** by `db:ensure-indexes`) |
| Models (T-5) | `modules/auth/models/{user,teacher-profile,session,model-options,index}.ts` |
| `PasswordHasher` (T-6) | `modules/auth/password-hasher.ts`; fail-fast call in `server.ts` |
| Sessions (T-7) | `modules/auth/{session-token,clock,session.service,auth.middleware,frontend-initiated,auth-user.mapper,auth.types,index}.ts` |
| Index command (T-5a) | `maintenance/{index-management,ensure-indexes}.ts`, script `db:ensure-indexes` |
| Dependency | `argon2@0.45.2`, pinned exactly (no `^`). The lock file gained 12 packages: `argon2` and its 11 transitive packages (`@phc/format`, `node-gyp-build`, `node-addon-api`, `cross-env`, `cross-spawn`, `@epic-web/invariant`, `which`, `isexe`, `path-key`, `shebang-command`, `shebang-regex`). Nothing else was added or changed |

### 10.2 Verification

| Check | Result |
| --- | --- |
| Backend `npm run typecheck` / `npm run build` | ✅ / ✅ |
| Backend `npm test` | ✅ **688 passed, 0 failed, 0 skipped**, 21 files (449 before; +239) |
| New files | `password-hasher` 51, `session-service` 42, `index-management` 38, `auth-models` 48, `auth-helpers` 28, `auth-middleware` 27, `auth-model-policy` 5 |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / ✅ **62 passed** / ✅ — the Frontend was **not modified** |
| Compiled output in plain Node ESM | ✅ the three models, the hasher and the middleware load from `dist/`; `node dist/server.js` starts and `/api/v1/health` answers (run against `alnajah_test`, development mode, no index built) |
| `argon2` runtime proof (AC-PWD-01) | ✅ Windows x64, Node 24.20.0, prebuilt `win32-x64` binary |
| Hashing time (AC-PWD-11, informational) | Argon2id m=19456 t=2 p=1: hash ≈ **29.5 ms**, verify ≈ **31.1 ms** (mean of 10, this machine) |
| Database writes by tests | `alnajah_test` only (guard in `tests/setup.ts` and in every helper; the suite refuses any other name) |
| `alnajah_dev` after everything | re-inspected read-only: **0 documents, only `_id_`, verdict READY**; `teacherProfiles` and `sessions` still do not exist; the only commands run against it were `db:inspect-users` and the `db:ensure-indexes` **preview** |

### 10.3 Acceptance criteria now covered

AC-PWD-01…11 ✅ · AC-SES-01…13 ✅ (service level, injected clock) · AC-RBAC-01…06 ✅ · AC-ME-01 (shape of the user handed to the route), 02, 03, 04, 06, 07 ✅ at middleware level — the HTTP `GET /auth/me` itself waits for T-9 · AC-DEV-02 ✅ · AC-DB-02, 03 ✅ (preview, conflict abort, idempotence, no drop) · AC-DB-04 ✅ (scan of the new sources) · AC-DB-05 ✅ for the models, the sessions and the index command (registration/login/sweeper parts wait for T-8/T-9/T-10) · AC-DB-06 ✅ (fresh process per environment) · AC-LANG-05 unaffected.

Still open: AC-REG-*, AC-VER-*, AC-LOG-*, AC-RL-01…04 and the HTTP side of AC-ME/AC-CSRF-09/10 (T-8, T-9, F-5), AC-LANG-03 (T-14), AC-REG-12/14/15 (T-10), AC-PWD-07's validation half (`too_long` from request validation arrives with T-8), AC-MAN-* (end-to-end).

### 10.4 Interpretations and findings — nothing in the contract was changed

1. **Named import of `models` from `mongoose` fails in real Node ESM** (`The requested module 'mongoose' does not provide an export named 'models'`) although Vitest accepts it. Found by the fresh-process test and fixed by using `mongoose.models`. `Schema`, `model` and `Types` are available as named imports. This is not a contract issue; it matters for every future model.
2. **`db:ensure-indexes` is stricter than the contract in one respect.** The contract aborts on conflicting options and on duplicates. The command also aborts on any non-informational finding of the users inspection (for example legacy-looking documents), on capped collections, validators and default collations of the three collections, so legacy data always gets the owner's review first. A clean empty collection (today's `alnajah_dev`) is not affected.
3. **`needsRehash`** is true for weaker memory/time cost, different parallelism, another type or version, a shorter output and any malformed string; a hash with **stronger** parameters than today's is not flagged (contract: "weaker").
4. **Hostile or legacy hashes:** `verify` returns `false` without running Argon2 when the stored hash demands more than 256 MiB, 20 passes or 16 lanes (denial-of-service guard, far above what this application writes). It also refuses passwords longer than 4096 characters after NFKC (validation limits input to 128 characters long before).
5. **`requireAuth` renews for any Frontend-initiated request that passes steps 1–4, not only `GET /auth/me`.** §2.6.1 step 5 is written for every authenticated request; §2.11.3 S-2 names `GET /auth/me` as the one GET exception. Both readings agree today because `/auth/me` is the only GET behind `requireAuth`.
6. **Legacy documents and sessions.** A session whose user has no `schemaVersion = 1` marker is treated as "user missing" (`401 UNAUTHENTICATED`, the session deleted); the legacy document is never read beyond the existence check, modified or returned.
7. **Rejected/suspended mid-session** revokes **this** session; revoking all of a user's sessions is the admin action's job (`revokeAllForUser` exists for Sprint 2).
8. **Install scripts.** npm printed "2 packages have install scripts not yet covered by allowScripts" (`esbuild`, `argon2`). The `argon2` module nevertheless loads from its shipped prebuilt binary (proof above); no toolchain was needed.
9. **Frontend ↔ backend contract:** all 19 error codes of §3.4 and all 13 field codes exist in the Frontend types and Arabic catalogue; `details.reason`, `details.retryAfterSeconds` and `details.status` shapes match. One Frontend interpretation (cold-load `SESSION_EXPIRED` shows the expiry notice) is recorded in the FE-02A report and was not changed.

### 10.5 What is **not** done

No route of §4 exists, so **real end-to-end authentication does not work yet**: the Frontend is verified against a mock only. No index exists in `alnajah_dev`; the new collections `teacherProfiles` and `sessions` do not exist there. Nothing is committed.

## 11. S1-UNIFIED-02 — email verification and registration API (2026-11-10)

### 11.1 Checkpoint

Before any change the working tree held 92 files (50 entries): BE-02A, FE-02A and S1-UNIFIED-01. They were reviewed (no secret — only fake values inside tests; `back/.env` is git-ignored and untracked; no generated file; no dependency other than the authorised `argon2`), re-verified (backend 688/688, frontend 62/62, typecheck/lint/build green) and committed locally as **`abae06b` — `chore(auth): checkpoint authentication core and UI`** on `development`. Not pushed. One Vitest run failed once before the commit: a CLI test hit Vitest's default 5 s timeout under load (the command starts `tsx`, 6.4 s). The timeout of that group was raised to 60 s and two full runs passed. Everything below is uncommitted work after the checkpoint.

### 11.2 Built

| Area | Files (under `back/src/`) |
| --- | --- |
| **T-14** template | `modules/mail/templates/verification-email.ts` — `renderVerificationEmail`: fixed Arabic subject (no name, no token), RTL HTML (`lang="ar" dir="rtl"`, responsive table layout, brand colours, one button), plain-text alternative, escaping, http(s)-only link, link exactly once in each body inside an LTR island, validity wording (`24 ساعة`, `يومين`, …), the "ignore this message" notice |
| Mail stand-ins | `modules/mail/mail.service.ts`: `VerificationEmail.expiresInHours` (optional, default 24); `InMemoryMailService.rendered`; **`DevelopmentMailService` no longer prints the link**, it logs a masked recipient only (§11.5 item 1) |
| Validation | `modules/auth/auth.schemas.ts` — strict Zod objects, the contract's issue codes and normalisation |
| Registration | `modules/auth/registration.service.ts` + `registration.repository.ts` (insert-only, fault-injectable) |
| Verify and resend | `modules/auth/verification.service.ts`, `verification-token.ts` |
| Routes | `modules/auth/auth.routes.ts` (`createAuthRouter`, `createAuthServices`); `modules/index.ts` (`createApiV1Router`); `app.ts` (`createApp({ auth })`, injectable for tests) |

### 11.3 Endpoints

| Route | Success | Errors (besides the transport ones `403 ORIGIN_NOT_ALLOWED`, `415`, `400 INVALID_JSON`, `413`, `429`) |
| --- | --- | --- |
| `POST /api/v1/auth/teacher/register` | `201` `{ user }`, **no `Set-Cookie`**, no session | `400 VALIDATION_ERROR` (incl. `unrecognized_key`), `409 EMAIL_ALREADY_REGISTERED`, `500 INTERNAL_SERVER_ERROR` |
| `POST /api/v1/auth/verify-email` | `200` `{ email, role, status: "pending_approval" }` | `400 VALIDATION_ERROR`, `400 VERIFICATION_TOKEN_INVALID`, `400 VERIFICATION_TOKEN_EXPIRED` |
| `POST /api/v1/auth/resend-verification` | `200` `{ accepted: true }`, identical for every well-formed email | `400 VALIDATION_ERROR` |

No GET route was added (AC-CSRF-09 still lists only `["2:/"]`). Login, logout and `/me` do not exist.

### 11.4 Security review

| Topic | State |
| --- | --- |
| Passwords | Argon2id (existing hasher), hashed **before** the email lookup (a duplicate costs the same time as a success); the length limit runs before hashing; never stored, logged or returned |
| Verification token | 32 bytes CSPRNG, only SHA-256 stored, cleared after use, single use through one conditional atomic update (10 concurrent attempts → exactly one `200`), expiry enforced on the server clock (boundary tested), never consumed by GET, not accepted from the query string, never in a response, a log line or the subject |
| Enumeration | Resend: identical `200` body and headers for unknown, verified, pending and legacy accounts; the email attempt is **not awaited**, so response time does not reveal whether a mail was sent (tested with a blocked mailer). Registration still answers `409` (accepted, OD-12). Verify returns the same `INVALID` for unknown and used tokens |
| Rate limits | IP: register 5/h, verify 20/h, resend 5/h (existing limiters). Per account: ≥ 60 s between sends and at most 5 sends per 24 h, **the registration email counts as the first** (§11.5 item 3); silent, never an error |
| Registration integrity | Profile first, then user; compensation (3 tries, 100 ms apart); one `auth.register.compensation_failed` event with ids only; the original outcome is returned; no teacher without a profile in any injected failure; unexpected errors are logged by class name only (driver messages echo values) |
| Legacy data | Existing documents (no `schemaVersion`) block the address (also case-insensitively) and are never modified; verification and resend act only on marked documents |
| Roles | `role = teacher` is hard-coded; `role`, `status` and any unknown key are rejected |

**RB-1 — account pre-hijacking (contract §2.9, OD-19). _Resolved in S1-UNIFIED-03 (§12); the text below describes the v0.3 design and is kept as the record of the risk._** D-16 forbids overwriting an unverified account, which closes the *overwrite* attack, but a registrant can still create an account with **someone else's email and their own password**. If the mailbox owner follows the unsolicited link, the attacker's password becomes active for an account bound to the owner's address, and the owner cannot register that address (`409`). What exists today: the Arabic email says it can be ignored and not to press the link; the account is unusable until an admin approves the teacher; unverified accounts are meant to expire after 72 h (the sweeper T-10 is **not built yet**, so today they do not expire); the rate limits above. What would close it needs a **contract change decided by the owner**: (a) OD-19 — keep registrations in a pending store and create the user only when the mailbox owner verifies, so competing registrations can coexist; or (b) let the person who proves the mailbox **set the password at verification time** (the registration password is not usable before). Either changes §4.1/§4.2 and the Frontend flow. The contract was **not** modified. **Until the owner chooses, nothing may be released.**

### 11.5 Interpretations and findings (the contract was not changed)

1. **The development mail stand-in no longer prints the link.** Contract §2.13 only says it "may"; this task forbids printing verification URLs or tokens in logs, so it logs `a***@example.com` and still renders the message (a broken template fails in development too). Consequence: **a developer cannot complete verification by hand in development**; only automated tests can read the token. A safe manual path (for example a local, git-ignored outbox file, or a real provider, OD-03) is a decision for the owner.
2. **AC-LANG-03 "link exactly once" vs a visible fallback URL:** the HTML contains the link once (the button's `href`, inside `<span dir="ltr">`); the plain-text part contains it once, isolated left-to-right, and the HTML tells the reader to copy it from there if the button does not work. No visible duplicate URL exists in the HTML.
3. **Send counting:** the registration email is send 1 of the 5 allowed per 24 h (so at most 4 resends after registering); a resend within 60 s of registration sends nothing, which matches the Frontend's own 60 s countdown.
4. **`verify-email` race:** when the conditional update matches nothing, the service re-reads the token once to answer `EXPIRED` (it expired meanwhile) or `INVALID` (someone consumed it).
5. **Status change time:** verification also sets `statusChangedAt` (a system transition; `statusChangedBy` stays `null`).
6. **Case-insensitive duplicate check** uses a collation query only when the exact (indexed) lookup finds nothing: acceptable while the collection is small; revisit if `users` grows large with legacy rows.
7. **Resend for an account older than `UNVERIFIED_ACCOUNT_TTL_HOURS`** is a silent no-op even before the sweeper removes it (contract §2.9: it "no longer exists").
8. Existing tests that assumed "register/verify/resend are not built → 404" (`security.test.ts`, `rate-limit.test.ts`) were updated: for the three built endpoints "passes the guards" is now `400 VALIDATION_ERROR`; login and logout still answer the JSON `404`.
9. **Validation messages:** custom-coded issues now carry the fixed catalogue text of their code (`fieldIssueMessage`), not the code itself.
10. **Shell encoding trap (not a defect):** posting Arabic JSON with `curl -d` from Git Bash on this Windows machine mangles the bytes and yields validation errors; use `--data-binary @file` (UTF-8). The same body from a file returns `201`.

### 11.6 Verification

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | ✅ **948 passed, 0 failed, 0 skipped**, 25 files, the same result in repeated full runs (688 before; +260). New: `auth-registration` 63, `auth-verification` 55, `auth-schemas` 91, `verification-email` 50; `mail` 12 → 13 |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / ✅ **62** / ✅ — **no Frontend file was changed** |
| Frontend ↔ API over real HTTP | ✅ 15/15: the Frontend's own validation and API client (`registerTeacher`, `verifyEmail`, `resendVerification`, `fieldErrorsFrom`, `getErrorMessage`) against the real Express app and `alnajah_test`: DTOs, error codes, Arabic mapping, rate-limit details, no cookie, no session (scratchpad script, not part of the repository) |
| Compiled output in Node ESM | ✅ the new modules import from `dist/`; `node dist/server.js` (NODE_ENV=test, `alnajah_test`) answered `201` for a real registration with no `Set-Cookie`, `409` for the repeat, `400` with `unrecognized_key` for `role`, `200` for resend |
| Database | every writing test uses `alnajah_test` (guard in `tests/setup.ts`); `alnajah_dev` re-checked at the end: **0 documents, only `_id_`, READY, `teacherProfiles`/`sessions` absent**; `db:ensure-indexes` was only **previewed** against it (7 to create) |

### 11.7 Still open for Sprint 1

F-5 (login IP limiter: failures only, 20 per 15 minutes), T-9 (login, logout, `GET /auth/me`; mounts the per-email limiter), T-10 (sweeper: orphan profiles and unverified-account expiry), the owner-approved `db:ensure-indexes` run on `alnajah_dev`, a real end-to-end check of the Frontend, and **RB-1**. Real browser authentication end-to-end still does **not** work: login, logout and `/me` are not implemented.

## 12. S1-UNIFIED-03 — RB-1 resolved: email-first registration, contract v0.4 (2026-11-10)

### 12.1 Checkpoint and decision

Before any change the tree held the S1-UNIFIED-02 work (21 entries). It was reviewed (no secret — only fake values in tests; `back/.env` ignored; nothing generated), re-verified (backend 948/948, frontend 62/62, typecheck/lint/build green) and committed locally as **`1209149` — `chore(auth): checkpoint registration APIs`** (on top of `abae06b`). Not pushed. Everything below is uncommitted work after that checkpoint.

The owner approved the **email-first** design (D-21): a person must not be able to create an account with credentials of their choice for an email they do not control.

### 12.2 Contract v0.4 (the contract was revised, as this task authorises)

`docs/contracts/sprint1-auth-contract.md` is now **v0.4 — Email-First Registration** (header changelog at the top). Changed: §2.2, §2.5, §2.9 (rewritten, with the attack table), §2.10 (one more limiter), §4.1–§4.3 (rewritten) and **§4.3a (new)**, §5.1, **§6.3a (new `pendingRegistrations`)**, §6.4, §7.1 (DTOs), §7.4/§7.4a/§7.5 (routes and Arabic states), §8.1/§8.2 (rewritten), **§8.2b (AC-CMP-\*)**, **§8.2c (AC-RB1-\*)**, §9, §11 (D-21; OD-12 and OD-19 resolved; §11.5a). Unchanged: login, logout, `/me`, sessions, the password hasher, every other rule of v0.3. A copy of the v0.3 contract was kept outside the repository (git history also has it at `1209149`).

| Endpoint | v0.4 |
| --- | --- |
| `POST /auth/teacher/register` | body `{ email }` **only** → `202 { accepted: true }`, identical for every email |
| `POST /auth/verify-email` | body `{ token }` → `200 { email, role: "teacher" }`; **read-only**, the token is not consumed |
| `POST /auth/resend-verification` | body `{ email }` → `200 { accepted: true }` (the same operation as register) |
| `POST /auth/teacher/complete-registration` **(new)** | body `{ token, fullName, phone, password, subjects, gradeLevels, yearsOfExperience, bio }` → `201 { user }` (`pending_approval`, `emailVerified: true`), no cookie |

No new error code: `EMAIL_ALREADY_REGISTERED` now occurs only at completion (a race); every v0.3 code is reused.

### 12.3 RB-1 — resolved, with evidence

| Mitigation | Where it is proven |
| --- | --- |
| The request step stores only `email`, the token's SHA-256 and bookkeeping; no user, profile, password or session exists before the mailbox is proven | AC-REG-01, AC-RB1-01 (`tests/auth-registration-request.test.ts`, `tests/auth-rb1-attacks.test.ts`); real browser: DB after step 1 = 1 pending, 0 users |
| A password or any profile field sent with the request is **rejected** (`unrecognized_key`) and stored/logged nowhere | AC-REG-06, AC-RB1-02 (database-wide scan for the attacker's password) |
| The attacker cannot complete without the victim's token; the attacker's own token can only create the attacker's own address (the email is not a field) | AC-RB1-04 |
| The mailbox owner completes with **their own** password and profile; the attacker's password does not verify | AC-RB1-05 (real Argon2id verification) |
| After completion the attacker's new request is a no-op and no token works | AC-RB1-06 |
| A pending record never blocks, replaces or modifies a user; an expired one never reserves an address | AC-RB1-07, AC-REG-09 |
| Griefing (re-requesting to replace the victim's link) is bounded: 1 email/60 s, 5 per 24 h per email, 5 requests/h per IP; every link goes to the victim's mailbox and the newest completes the registration | AC-RB1-08 |
| Enumeration: register/resend answer byte-identically for new, pending, every existing status and legacy emails | AC-REG-03 |

**Residual (availability only, documented in §2.9):** a requester can make the victim's older emailed link stop working by requesting again, within the limits above; the newest email works. Whoever controls the mailbox controls the registration (the usual trust model).
**RB-1 is closed. No release blocker from authentication remains**; G-B items (email provider, domains, production database, security headers) still gate any deployment.

### 12.4 Built

| Area | Files |
| --- | --- |
| Model + indexes | `modules/auth/models/pending-registration.model.ts`; `auth-indexes.ts` (`PENDING_REGISTRATION_INDEXES`: `email_1` unique, `tokenHash_1` unique, `expiresAt_1` TTL 86400 cleanup-only); `COLLECTIONS.pendingRegistrations`. `db:ensure-indexes` now plans **10** indexes in **4** collections |
| Services | `pending-registration.service.ts` (request + check), `registration.service.ts` (completion, compensation, single-use), `pending-registration.repository.ts`, `registration.repository.ts` (user now born `pending_approval`) |
| Routes | `auth.routes.ts` — four POST routes; `app.ts` mounts the new IP limiter (`completeRegistration`, 20/h) |
| Validation | `auth.schemas.ts`: `registerTeacherSchema` (email only), `completeRegistrationSchema`, `passwordEqualsIdentity` |
| Email | template wording for the new flow (`إكمال التسجيل`; the link only proves ownership), `VerificationEmail.fullName` optional |
| Local mail | `modules/mail/local-outbox.ts`, `maintenance/mail-outbox.ts`, `MAIL_LOCAL_OUTBOX` (env), `.local-mail/` in `.gitignore`, scripts `mail:outbox` |
| Removed | `verification.service.ts` (the v0.3 user-embedded token flow) and its tests. `users.emailVerification.*` and the `pending_verification` status remain in the schema (student flow, legacy data) and are unused by teachers |

Nothing in `User`, `TeacherProfile` or `Session` semantics changed. A bug the new tests caught: the identity check lost its regex backslash (`/D/g`) and never compared the phone digits; fixed and covered.

### 12.5 Frontend (compatible with v0.4, same design tokens, no new dependency)

`/register/teacher` is an email-only form; `/register/teacher/check-email` uses conditional wording and the resend button; `/verify-email?token=…` reads the token once, removes it from the address bar, checks it by `POST`, shows the **complete-registration form** (`complete-registration-form.tsx`: name, phone, password + confirmation, subjects, grade levels, experience, biography; the verified email shown read-only in an LTR island), then the success, **expired**, **invalid**, **already-registered**, rate-limited and network states. The token lives in memory only and is dropped when spent. New: `validateEmailRequest`, `validateCompletion`, `completeTeacherRegistration`, DTOs `RegisterTeacherResponse`, `CompleteTeacherRegistrationRequest`. Login and the dashboard placeholders are unchanged.

### 12.6 Local email testing (Phase 6) — implemented without a new dependency

`MAIL_LOCAL_OUTBOX=true` (development only; the environment schema **refuses** it when `NODE_ENV=production` and `createMailService` ignores it there and in tests) makes the development stand-in write each rendered email to `back/.local-mail/` (git-ignored, owner-only mode where supported, latest 30 kept, fixed location, **no HTTP route reads it**). Normal logs show a masked recipient only. `npm run mail:outbox` lists messages; `-- --latest` / `-- --to <email>` prints the link **only on request**, in the operator's terminal; `-- --clear` empties it; it refuses `NODE_ENV=production`. Default: off — nothing is sent anywhere, with or without the flag.

### 12.7 Verification

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | ✅ **998 passed, 0 failed, 0 skipped**, 27 files (948 before), two consecutive full runs. New or rewritten: `auth-registration-request` 67, `auth-completion` 56, `auth-schemas` 99, `auth-rb1-attacks` 10, `local-outbox` 12, plus `verification-email` 50, `index-management` 38, `security` 125, `rate-limit` 32 updated |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / ✅ **72 passed** (62 before; new `copy.test.ts`, updated validation tests) / ✅ |
| **Real browser, real API, no mock** | ✅ **37/37**: headless Chrome → the production Next.js build → the real compiled API on `alnajah_test` with the local outbox: one-field email step, invalid-email focus, check-email wording, the link read from the outbox, token removed from the URL, form with focus on its heading, Arabic errors, password mismatch, completion, DB state at every step, reuse of the link, expired link and resend, existing address looks identical, no cookie/storage, no password in any URL, responsive at 375/768/1440 without overflow, Cairo, `dir="rtl"` |
| Compiled output in Node ESM | ✅ the new modules import from `dist/` |
| Database safety | all writing tests use `alnajah_test` (guard unchanged); indexes were created only there; **`alnajah_dev` re-checked: 0 documents, only `_id_`, READY; `teacherProfiles`, `sessions` and `pendingRegistrations` absent; `db:ensure-indexes` only previewed (10 to create)** |

### 12.8 Not done / still open

Login, logout, `GET /auth/me` are **not implemented**, so full browser authentication E2E does not exist (the new E2E ends at "account created, pending approval, not logged in"). T-10 (sweeper) now only has to remove orphan profiles. Remaining Sprint 1: **F-5, T-9, T-10**; the owner-approved `db:ensure-indexes` run on `alnajah_dev` (10 indexes); a real login E2E. The work after checkpoint `1209149` is uncommitted.

## 13. S1-UNIFIED-04 — login, logout, current user, failure-based limits, real full-stack E2E (2026-11-10)

### 13.1 Checkpoint

The S1-UNIFIED-03 work (49 entries) was reviewed (no secret — only a fake value in a test; `back/.env` and `back/.local-mail/` ignored; nothing generated staged), re-verified (backend 998/998, frontend 72/72, typecheck/lint/build green) and committed locally as **`5224f79` — `chore(auth): checkpoint email-first registration`** (on top of `1209149`). Not pushed. Everything below is uncommitted work after that checkpoint.

### 13.2 Built (contract v0.4 §4.4–§4.6, §2.10, F-5, T-9 — contract not changed)

| Endpoint | Behaviour |
| --- | --- |
| `POST /api/v1/auth/login` | strict body `{ email, password }` (password: 1–128 characters, **no policy**, counted in characters) → look up (absent or legacy document → **dummy verification**) → Argon2id verify → `INVALID_CREDENTIALS` for unknown email and wrong password alike → status gate **after** the password is proven (`EMAIL_NOT_VERIFIED`, `ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED` with `details.reason`) → teacher-without-profile → `500` + `auth.integrity.missing_profile` → revoke the session the request presented (no fixation) → new opaque session (only its SHA-256 stored) → `lastLoginAt`, rehash if the parameters are outdated (`passwordChangedAt` untouched) → `200 { user }` + `Set-Cookie` |
| `POST /api/v1/auth/logout` | body `{}`; revokes the current session only; always sends the clearing cookie; `200 { data: null }` for a valid, missing, unknown, expired, revoked or malformed cookie (idempotent) |
| `GET /api/v1/auth/me` | `requireAuth` (§2.6.1: cookie shape, session, revocation, idle and absolute expiry, user revalidation, status, `passwordChangedAt`) → `200 { user }`; renewal and the re-sent cookie only for Frontend-originated requests |

Files: `modules/auth/login.service.ts` (new), `auth.routes.ts` (three routes; `AuthServices` now carries `login`, `sessions`, `auth`), `auth.schemas.ts` (`loginSchema`, `logoutSchema`), `modules/index.ts` and `app.ts` (the per-email limiter is passed into the router), `middlewares/rate-limit.ts` (**F-5**).

**F-5 (§2.10):** the IP-level login limiter now counts **failures only** (HTTP 401), **20 per 15 minutes** per IP; the per-(email, IP) limiter (**5 failures / 15 min**) is mounted inside the login chain, after body parsing. Successes and the 403 status gates never consume a budget; unparsable bodies never reach it; a burst of parallel guesses is counted on arrival (30 simultaneous → exactly 20 pass, 10 get `429`); `429` carries `details.retryAfterSeconds` and `Retry-After`. Registration (5/h), verification (20/h), completion (20/h), resend (5/h), logout (120/min) and `/me` (120/min) limits are unchanged.

**GET allow-list (AC-CSRF-09):** now exactly `["2:/", "2:/me"]`, as the contract prescribes.

### 13.3 Frontend

**No Frontend source change was needed.** The existing `AuthProvider`, login form, guards, pending-approval page, logout button and Arabic catalogue (built in FE-02A against the contract) work unchanged against the real API — proven by 59 real-browser checks (§13.5). Nothing duplicated, nothing rebuilt, no mock in production code.

### 13.4 Tests and database

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | ✅ **1090 passed, 0 failed, 0 skipped**, 30 files (998 before; +92), two consecutive full runs. New: `auth-login` 55, `auth-session-api` 30, `login-limiter` 8; updated: `security` 125, `rate-limit` 31, helpers |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / ✅ **72 passed** / ✅ (unchanged) |
| Compiled output in Node ESM | ✅ login service and the eight limiters import from `dist/` |
| Database | all writing tests use `alnajah_test` (guard unchanged); **`alnajah_dev` re-checked at the end: 0 documents, only `_id_`, READY; `teacherProfiles`, `sessions`, `pendingRegistrations` absent; `db:ensure-indexes` only previewed (10 to create)**; no admin created anywhere but as a test fixture in `alnajah_test` |

### 13.5 Real full-stack E2E (no mock) — executed, 59/59

Headless Chrome → the production Next.js build → the real compiled API → MongoDB `alnajah_test`, with the local outbox. Covered, in order: email request; link from the local outbox; verification page; completion; `pending_approval`; login page; wrong password and unknown email (same Arabic message); real login; **cookie `HttpOnly`, `SameSite=Lax`, `Path=/`, 43-character value, not readable by JavaScript, nothing in `localStorage`/`sessionStorage`**; only the SHA-256 stored; login body = email + password only; **browser refresh restores the session through `/auth/me`**; `/auth/me` is a simple GET (no preflight); guards (`/teacher` and `/admin` for a pending teacher, `/login` and `/register/teacher` for an authenticated user); approval fixture → `/teacher`; **logout through the UI → cookie gone, session revoked in the database, old cookie replayed → `401 SESSION_EXPIRED`, `/teacher` → `/login?next=%2Fteacher`**; safe `next` (open redirect `//evil.example.com`, `/admin` for a teacher, legitimate `/teacher`); suspension mid-session → `/login` with the Arabic notice and reason, session revoked; suspended and rejected login notices; expired session notice; admin and student fixtures; **sixth failed login → Arabic throttling message with a countdown and a disabled button, API `429` with `Retry-After`, another email on the same IP not throttled**; CORS/Origin (`403`, `415`, no ACAO for a foreign origin, text/plain blocked by preflight); no overflow at 375/768/1440, `dir="rtl"`, Cairo; no password in any URL; no unexpected console error.
**Not covered, honestly:** "approved-only routes" are blocked for pending teachers by the **client guard** in the browser and by `requireApproved` in HTTP tests on throw-away routes; no real approved-only API endpoint exists yet. Admin approval/rejection (Sprint 2) is simulated only by test fixtures. Production `Secure` cookies were not exercised over HTTPS (unit-tested attributes only).

### 13.6 Differences from the contract and observations (v0.4 not edited)

1. After 5 failures for one (email, IP) the limiter answers `429` **before** verifying anything, so even the correct password is throttled until the window ends (the contract's "not locked" is satisfied because another IP, or the window, restores access; it is still a limiter-before-handler design).
2. A database failure during logout propagates as `500` and the cookie is **not** cleared (the session could not be revoked; pretending otherwise would be wrong); the contract is silent.
3. `/auth/me` is limited at 120/min per IP counting unauthenticated calls too (§2.10 as written).
4. The Frontend's expired-session notice on a cold load (`reason: "expired"` from the first `/me`) remains a Frontend interpretation of §7.3/§7.6, confirmed working.
5. A legacy document found at login is answered as an unknown email after a dummy verification and logged by id only (R-DB3).
6. No contradiction in the contract was found.

### 13.7 Remaining for Sprint 1

**T-10** (the sweeper: orphan profiles only now); the owner-approved run of `db:ensure-indexes` on `alnajah_dev` (10 indexes); a real approved-only endpoint check once one exists. Sprint 2 (admin approval, first admin) is not started. The work after checkpoint `5224f79` is uncommitted.

## 14. S1-UNIFIED-05 — T-10 cleanup command, checkpoint, final verification (2026-11-10)

### 14.1 Checkpoint

The S1-UNIFIED-04 work was re-verified (backend 1090/1090, frontend 72/72, typecheck/lint/build green; no secret; `back/.env` and `back/.local-mail/` ignored) and committed locally as **`4cde413` — `chore(auth): checkpoint login and session APIs`**. Not pushed. The T-10 work below is not committed.

### 14.2 T-10 — `npm run auth:cleanup` (contract §2.9, AC-REG-12)

| | |
| --- | --- |
| Default | **Dry run**: reads, reports, changes nothing (the store opened for a dry run throws if asked to delete) |
| `--execute` | Allowed on `*_test` databases, or on any other when `--confirm-database <exact name>` matches. **Refused when `NODE_ENV=production`, no override.** Refusals happen before any connection |
| Deletes | Only a Sprint 1 `teacherProfiles` document that is well-formed, has **no user**, and is **strictly older than 24 h** (assumption A-9). Conditional delete on id, `userId`, marker and age; user re-checked just before the delete and once after |
| Reports only | Teacher users without a profile (ids), malformed profiles, legacy profiles/teachers, stale `pending_verification` users, expired `pendingRegistrations` (left to the TTL index) |
| Never touches | `users`, `sessions`, `pendingRegistrations`, other collections, legacy documents |
| Limits | 100 deletions per run (`--max-delete`); run again to continue. Exit: 0 clean · 1 error/race · 2 refused · 3 integrity findings |

Files: `src/maintenance/orphan-cleanup.ts`, `src/maintenance/auth-cleanup.ts`, `ORPHAN_PROFILE_GRACE_HOURS` in `auth.constants.ts`, script in `package.json`; tests `tests/auth-cleanup.test.ts` (61) and `tests/sprint1-acceptance-gaps.test.ts` (9: AC-RL-04, AC-SES-04, AC-LANG-05). No dependency added; contract not edited.

**Decisions on ambiguity (for review):** exactly-24-h-old is kept (strictly older is deleted); stale `pending_verification` users are reported, not deleted; the v0.3 expiry of unverified teachers is not revived. **The one unclosable race** on a standalone MongoDB ("no user" and "delete" cannot be one step) is covered by the 24 h grace and by after-the-fact detection (`raceDetected`), not by atomicity — see `sprint1-final-verification.md` §2.4.

### 14.3 Results

Backend typecheck ✅, build ✅, **1160 passed** in 32 files, two consecutive full runs; frontend 72/72 and typecheck/lint/build ✅ (unchanged); compiled ESM imports ✅; compiled CLI run on `alnajah_test` ✅ (dry run changed nothing, `--execute` deleted exactly the old orphan, a second run deleted nothing); **real-browser E2E 59/59**. `alnajah_dev` (read-only checks): `users` with 0 documents, other collections absent, **10 indexes to create, 0 conflicts**; nothing written or created.

### 14.4 Acceptance and readiness

Full matrix in `sprint1-final-verification.md` §9: 128 criteria — **PASS 124, PARTIAL 3** (AC-CSRF-13, AC-LANG-04, AC-MAN-03), **NOT TESTED 1** (AC-DEV-01, optional proxy), FAIL 0, BLOCKED 0. Implementation complete and locally ready; **not production ready** (mail provider, domains/`Secure` cookies over HTTPS, security headers, production database, in-memory rate limits, no admin bootstrap).

### 14.5 Remaining

Owner approval for `db:ensure-indexes` on `alnajah_dev`; the G-B deployment gates; OD-06/07/08; Sprint 2 (T-11 admin bootstrap, approval). Sprint 2 is not started.

## 15. S1-UNIFIED-06 — acceptance gaps closed, database preflight (2026-11-10)

- **Checkpoint `32d56a0`** — `chore(auth): complete sprint 1 cleanup and verification` (T-10, the gap tests and the verification document), after backend 1160/1160 and frontend 72/72 with typecheck/lint/build green. Not pushed.
- **AC-CSRF-13 PASS** — from a real page on `http://localhost:3001` with the victim's live cookie: JSON requests blocked by CORS (never sent); text/plain, beacon and HTML-form posts reached the API with the cookie and were refused `403`; nothing readable; no session, user or pending record changed; the same without cookies.
- **AC-LANG-04 PASS** — computed `direction`/`text-align`/`unicode-bidi` in Chrome for the email, phone and years fields and the email islands; 0 visual-order violations at 375/768/1440.
- **AC-MAN-03 PASS** — 30 state × width layouts of the verification flow (no token, invalid, expired, loading, form, validation errors, submitting, network failure on submit and on check, success): no overflow, RTL, Cairo, no overlap, focus management, Arabic only. Loading and network failures were produced by holding or failing the browser's real request (CDP), not by mocked responses; the expired token is a test fixture.
- **AC-DEV-01 NOT APPLICABLE** — the optional proxy (§2.14.2) is not used.
- **`alnajah_dev` preflight (read-only):** `users` 0 documents (only `_id_`), the other three collections absent; **10 indexes** (6 unique, 2 TTL, 1 partial), 0 conflicts, `canExecute: true`. **Awaiting the owner's approval; not executed.** Cleanup dry run: nothing found, nothing written (inspection and plan identical before and after).
- **Readiness:** functional implementation complete; local development ready (dev indexes pending); **not production ready** (G-B gates).

## 16. S1-UNIFIED-07 — `alnajah_dev` indexes and Sprint 1 closure (2026-11-10)

- **Authorization:** the owner explicitly approved the index run after reviewing the exact plan. No write happened before that.
- **Before:** `alnajah_dev` on `127.0.0.1`, only `users` (0 documents, `_id_`); preview 10 to create, 0 conflicts, `canExecute: true`.
- **Executed:** `npm run db:ensure-indexes -- --execute --confirm-database alnajah_dev` → 10 created, 0 already present, after: 10 present / 0 missing / 0 conflicting.
- **Verified (read-only):** 10/10 indexes identical to `AUTH_INDEXES` (keys, unique, TTL 86400 s, partial filter), no extra index or collection, `_id_` intact, **0 documents**; second preview 0 missing; cleanup dry run clean; database unchanged by the dry run and by the full test suites.
- **Tests:** backend 1160/1160, frontend 72/72, typecheck/lint/build ✅.
- **Sprint 1: closed for local development. Not production ready** (G-B gates). Sprint 2 not started. Not committed.

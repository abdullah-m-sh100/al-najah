# Sprint 1 — Implementation status

| | |
| --- | --- |
| **Date** | 2026-11-09 |
| **Branch / base** | `development`, based on `6458e4f`. This state is saved as a **local checkpoint commit** (S1-BASELINE-01: `chore(auth): checkpoint sprint 1 foundation and contract`). Nothing has been pushed or merged. |
| **Contract** | [`contracts/sprint1-auth-contract.md`](contracts/sprint1-auth-contract.md) — **v0.3 — Implementation Ready** (S1-DEC-01). No blocking contradiction remains. |
| **Last code pass** | Foundation tasks F-1 … F-4, T-1 … T-4, T-12 (guard) and the Frontend part of T-13 were implemented and verified (§3). |
| **Last pass (S1-DEC-01)** | **Documentation only.** No application code, dependency or branch was touched; the test counts in §3 are from the previous code pass. |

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
| T-12 | Test-database guard | ◐ | guard done; fixtures after T-5 |
| T-13 | Frontend types, client, wrappers, Arabic message catalogue | ◐ | done; `AuthProvider`, guards and pages **ready** |
| **T-1b** | `TRUST_PROXY`, `UNVERIFIED_ACCOUNT_TTL_HOURS`, refuse `__Host-` outside production | **ready** | new in v0.3 |
| **F-5** | Login IP limiter: failures only, 20 per 15 min | **ready** | code differs from contract today |
| **F-6** | Client: `Content-Type` only on requests with a body | **ready** | code differs from contract today |
| **T-5a** | Read-only inspection of existing `users` data + `db:ensure-indexes` | **ready** | new in v0.3 |
| T-5 | Models and indexes | **ready** | use against `alnajah_dev` only after the T-5a report is reviewed |
| T-6 | `PasswordHasher` (`argon2@0.45.2`) | **ready** | first step AC-PWD-01 (runtime proof); adding this package is authorised for this task only |
| T-7 | Session service, `requireAuth`/`requireRole`/`requireApproved` | **ready** after T-5 | |
| **T-14** | Arabic verification email template | **ready** | new in v0.3 |
| T-8 | Register, verify, resend | **ready** after its prerequisites | T-1b, T-2, T-4, T-5, T-6, T-7, T-14 |
| T-9 | Login, logout, me | **ready** after its prerequisites | T-3, F-5, T-6, T-7 |
| T-10 | Sweeper: orphan profiles + unverified expiry | **ready** after T-5 | |
| T-11 | Admin bootstrap CLI | *Sprint 2* | OD-09b |

**Recommended order:** T-1b → T-5a → T-5 → T-6 → T-7 → T-14 → T-8 → F-5 → T-9 → T-10 → T-13 (guards and pages); F-6 any time before the first page.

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
| *Before using the new models on `alnajah_dev`* | the T-5a report reviewed by the owner | only that use; tests on `alnajah_test` can start |
| **G-B** (before any deployment) | OD-03 email provider, OD-04 domains and cookie scope (also the production `TRUST_PROXY` value), OD-16 production database, OD-15 security headers, OD-10 terms/privacy; confirm OD-14 | deployment, not coding |
| **G-C** (before Sprint 2) | OD-08 rejected-teacher policy, OD-09b admin sub-decisions | Sprint 2 |
| Confirm at review | OD-05, OD-06, OD-07, OD-12, OD-13, OD-18, OD-20 | nobody |
| Deferred hardening | OD-19 (create the user only after verification) | nobody; residual risk of §2.9 accepted for the MVP |

**Blocking decisions for starting implementation: none.** OD-01 and OD-02 are resolved. The one open technical risk is the runtime load of `argon2` on the development machine (AC-PWD-01).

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
npm run typecheck && npm run lint && npm run build
```

Database tests need a MongoDB server at the URI configured in `vitest.config.ts` (`alnajah_test`); without one they are reported as skipped, never faked.

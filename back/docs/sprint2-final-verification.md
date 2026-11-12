# Sprint 2 — Final verification (S2-UNIFIED-08, 2026-11-12)

_Branch `development`. Contracts: Sprint 1 Auth v0.4 (frozen) and Sprint 2 Teacher Approval v1.0 (TA-D-01 … TA-D-13). Companion documents: `sprint2-implementation-status.md`, `sprint2-admin-security.md`, `sprint2-teacher-notifications.md`, `sprint2-frontend-teacher-management.md`._

## 1. Closure decision

**READY FOR LOCAL CLOSURE, PENDING OWNER DECISION** — not "closed", and **not production ready**.

Pending, both owner-side:

1. **M-05 — manual local notification check (BLOCKED).** The owner authorized one additional development teacher; the attempt did not reach the database because the development servers were not running (`:3000` / `:4000` refused connections; read-only checks: no new user, no pending registration, no new outbox message). Nothing was created or changed. The same flow passed in the isolated browser suites (§4). Steps to complete it are in §6.
2. **Owner approval of the deferrals in §5** (OD-03, OD-05, OD-08, OD-09b, OD-15, production infrastructure), required by closure criterion 9.

Every other closure criterion is met: mandatory functional criteria pass with test evidence, no open critical defect within local-development scope, all automated suites pass, contracts and code agree, production blockers are documented.

## 2. Deliverables and checkpoints

| Commit | Deliverable |
| --- | --- |
| `2ddeccf` | Sprint 1 closed (baseline) |
| `b7aca7e` | Deterministic local outbox ordering (defect fix) |
| `67093d8` | T-11 first-admin bootstrap CLI (hidden prompt, insert-only, reserved id) |
| `54141d7` | Test isolation from the developer's `.env` |
| `2956f5a` | Teacher-approval API (list, details, approve, reject; atomic; sessions revoked on rejection) |
| `fda2c26` | Admin teacher-management UI (Arabic RTL, filters, pagination, dialogs) |
| `716c1ab` | Admin security controls (per-admin rate limits; last-admin invariant tests; policy docs) |
| `14287ed` | Teacher decision notifications (Arabic emails, local outbox, failure policy) |
| this commit | Final verification documentation |

**Owner-performed on `alnajah_dev`:** first admin created through the CLI (S2-UNIFIED-02); the real teacher approved through the admin UI with explicit consent (S2-UNIFIED-05).

## 3. End-to-end lifecycle (verified against the contracts)

| Step | Behaviour | Evidence |
| --- | --- | --- |
| 1–2 | Email-only request → `202`, generic; verification email (Arabic, token link) | Sprint 1 suites; isolated E2E 59/59 (link read from a temporary outbox) |
| 3–4 | `verify-email` checks the token; completion creates `users` + `teacherProfiles` | same |
| 5 | Status `pending_approval`; restricted session; pending screen | same; admin E2E |
| 6–7 | Admin list (filters, pagination) and details incl. profile; no secret fields | `admin-teachers.test.ts`; admin E2E 80/80 |
| 8–9 | Approve / reject = one conditional atomic update; `409` for any other state; races → one winner | 35 + 17 + 26 backend tests; E2E race |
| 10 | Arabic notice after the commit, from the persisted record; none on failure paths | `teacher-notifications.test.ts`; E2E (temporary outbox) |
| 11–12 | Approved: same session sees `approved`, teacher routes open. Rejected: sessions revoked, login `403 ACCOUNT_REJECTED` with the reason | backend + E2E; real approval (S2-UNIFIED-05) |

## 4. Test evidence (this pass, after the last change)

| Suite | Result |
| --- | --- |
| Backend `typecheck` / `build` / `npm test` | ✅ / ✅ / **1307/1307** (37 files), owner's unchanged `.env` |
| Frontend `typecheck` / `lint` / `npm test` / `build` | ✅ / ✅ / **98/98** / ✅ |
| HTTP smoke, compiled API, `alnajah_test` | **14/14** |
| Chromium — admin, approval, rejection, notifications (isolated API copy, temporary outbox) | **80/80** |
| Chromium — Sprint 1 registration, verification, login, sessions, guards (isolated copy of the S1 suite on `:3100`/`:4100`) | **59/59** |

Isolation: every browser run used its own API process on `:4100` (a copy of the compiled API whose outbox is a temporary folder), a production Next.js on `:3100`, and `alnajah_test`; the owner's `back/.local-mail` held the same single message before and after; `alnajah_dev` was only read.

## 5. Acceptance matrix

### A. Functional (development)

| ID | Criterion | Evidence | Result |
| --- | --- | --- | --- |
| F-01 | First admin only through the CLI; insert-only; one first admin under concurrency | 57 tests, 4-process race, real use by the owner | PASS |
| F-02 | Teacher email-first registration and verification (Sprint 1 regression) | S1 suites; E2E 59/59 | PASS |
| F-03 | Completed teacher is `pending_approval`, restricted | tests; E2E | PASS |
| F-04 | Admin list: filters pending/approved/rejected/all, stable pagination, bounded | tests 1–7; E2E | PASS |
| F-05 | Admin details: safe allow-list, missing profile handled, 404 for non-teachers | tests; E2E | PASS |
| F-06 | Approve / reject only from `pending_approval`; other transitions `409` | tests; E2E | PASS |
| F-07 | Atomic decisions; concurrent conflicting requests → exactly one success | race + blinded tests; mutation checks | PASS |
| F-08 | Optional Arabic rejection reason, ≤ 500, shown to the teacher | tests; E2E | PASS |
| F-09 | Approved teacher: same session gains access; `/auth/me` approved | tests; E2E; real approval | PASS |
| F-10 | Rejected teacher: sessions revoked; login refused with the reason | tests; E2E | PASS |
| F-11 | Decision notices: Arabic, after commit, persisted recipient, one per committed decision, none on failures | 26 tests; E2E | PASS |
| F-12 | Notification failure never undoes / retries / fails the decision | tests; mutation checks | PASS |
| F-13 | Local outbox: both kinds, legacy files, ordering, 30-message cap, links only for verification | tests | PASS |
| F-14 | Admin UI: Arabic RTL, Cairo, 320–1440 px without overflow, dialogs, errors (409, 429, network, 401/403/404) | E2E 80/80 | PASS |
| F-15 | Re-open rejected / suspend / reinstate / decision history | not in scope (OD-08) | NOT APPLICABLE (deferred) |

### B. Manual (owner)

| ID | Criterion | Evidence | Result |
| --- | --- | --- | --- |
| M-01 | Real admin created with the hidden prompt in PowerShell | S2-UNIFIED-02; read-only check | PASS |
| M-02 | Real admin logs in; admin area works | owner report + read-only checks | PASS |
| M-03 | Real teacher approved through the UI, with explicit consent | S2-UNIFIED-05; read-only: `approved`, decided by the admin | PASS |
| M-04 | Real teacher reaches `/teacher` after approval | owner report + read-only (login after decision) | PASS |
| M-05 | Real local notification: new dev teacher → approval → one approval notice in `back/.local-mail` | authorized; not reached (servers down) | **BLOCKED** |
| M-06 | Real rejection on the owner's teacher | deliberately not done (rejection is tested on `alnajah_test`) | NOT APPLICABLE |

### C. Security (local scope)

| ID | Criterion | Evidence | Result |
| --- | --- | --- | --- |
| S-01 | Admin routes: `requireAuth → requireRole("admin") → requireApproved`, server-side sessions | tests; mutation | PASS |
| S-02 | HttpOnly SameSite=Lax cookie; Origin/CSRF; JSON-only; 16 kB; `no-store` | tests; E2E | PASS |
| S-03 | Strict bodies: role/status/actor/recipient injection refused | tests | PASS |
| S-04 | Per-admin rate limits (120 reads, 10 decisions / min), 429 + Retry-After, after the auth chain | 17 tests; mutation | PASS |
| S-05 | Last-admin invariant: no operation can remove/demote/re-status an admin | route scan, immutable role, tests | PASS (by absence) |
| S-06 | No public admin registration | tests | PASS |
| S-07 | Argon2id; hashes never selected, returned or logged | tests | PASS |
| S-08 | Emails: escaped content, no secrets, fixed subjects | tests | PASS |
| S-09 | Logs carry ids only (no reason, name, address, token) | tests | PASS |
| S-10 | Tests can never reach `alnajah_dev` or a developer's `.env` | setup guard; isolation tests | PASS |
| S-11 | Admin MFA; recovery; forced change for temporary credentials | documented, deferred | NOT TESTED (deferred) |

### D. Production readiness

| ID | Criterion | Result |
| --- | --- | --- |
| P-01 | Real email delivery (OD-03) | BLOCKED |
| P-02 | Shared rate-limit store for multiple instances (OD-05) | BLOCKED |
| P-03 | Admin MFA, recovery, password reset (OD-09b) | BLOCKED |
| P-04 | HTTPS, domains, `Secure` cookies, proxy (`TRUST_PROXY`) (OD-04, OD-16) | BLOCKED |
| P-05 | CSP, HSTS and other headers (OD-15) | BLOCKED |
| P-06 | Production MongoDB (replica set, auth, backups, indexes) | BLOCKED |
| P-07 | Durable notification delivery (transactional outbox) | NOT TESTED (deferred) |

## 6. Completing M-05 (owner)

1. Start the development servers: `npm run dev` in `back/` (with `MAIL_LOCAL_OUTBOX=true`, as now) and in `front/`.
2. Register a teacher with a second address you control at `http://localhost:3000/register/teacher`; read the link with `npm run mail:outbox -- --to <address>` in `back/` (do not share it); complete the form.
3. Report back; a read-only check confirms one new `pending_approval` teacher. Then a **separate** approval authorization for that teacher only.
4. Approve it once in the admin UI; a read-only check confirms `approved`, one `teacher_decision:approved` entry for that address in `npm run mail:outbox`, and access to `/teacher`.

The outbox holds 1 message (cap 30): the two new messages delete nothing.

## 7. Open decisions

| Item | Status | User impact | Security | Blocks local closure | Blocks production | Phase |
| --- | --- | --- | --- | --- | --- | --- |
| OD-03 email provider | open | notices and verification emails reach no real inbox | SPF/DKIM/DMARC, bounce handling | no | **yes** | before deployment |
| OD-05 shared rate limits | open (in-memory per process) | none locally | limits bypassable across instances | no | **yes** (multi-instance) | with the hosting decision |
| OD-08 re-open / suspend / reinstate / history | open | rejected teachers cannot re-apply; no suspension | last-admin guard needed with any admin management | no (owner approves deferral) | no | product decision, Sprint 3+ |
| OD-09b MFA, recovery, forced change | open | lost admin password = operator recovery | single-factor admin | no | **yes** | before deployment |
| OD-15 headers (CSP, HSTS…) | open | none locally | XSS / downgrade hardening | no | **yes** | before deployment |
| Production infra (domains, HTTPS, proxy, cookies, MongoDB) | open | — | transport, cookie and data security | no | **yes** | before deployment |

## 8. Handoff to Sprint 3

Reusable as is: `requireAuth → requireRole → requireApproved`, the opaque session model, the strict Zod + Arabic catalogue pattern, the per-user rate-limiter key, the `MailService` interface (add a method per notice), the isolated E2E pattern (API copy with a temporary outbox on `:4100`, Next on `:3100`, `alnajah_test`). Teacher features must use `requireRole("teacher") + requireApproved`. Student registration (`pending_verification` → `approved`, Sprint 1 §2.2) and group membership are Sprint 3 scope; no Sprint 3 code exists.

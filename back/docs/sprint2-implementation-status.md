# Sprint 2 — implementation status

_Contract: Sprint 1 Auth Contract v0.4 (not edited) · branch `development`_

| Pass | Summary |
| --- | --- |
| **S2-UNIFIED-08, closure (2026-11-12)** | **Sprint 2 CLOSED FOR LOCAL DEVELOPMENT.** Owner approved the deferrals (OD-03, OD-05, OD-08, OD-09b, OD-15, production infrastructure). M-05 PASS: the owner registered and approved one test teacher; read-only checks found exactly one Arabic approval notice for it in the local outbox and the original accounts unchanged (approval performed before the separate gate, confirmed by the owner afterwards). Backend **1307/1307**, Frontend **98/98**, HTTP 14/14, Chromium 80/80 + 59/59. Not production ready. |
| **S2-UNIFIED-08 (2026-11-12)** | **Final verification** (`sprint2-final-verification.md`): acceptance matrix A–D, lifecycle review, open decisions. Backend **1307/1307**, Frontend **98/98**, HTTP 14/14, isolated Chromium **80/80** (admin/notifications) and **59/59** (Sprint 1 registration/sessions). Manual local-notification check M-05 **BLOCKED** (owner authorized one extra dev teacher; the dev servers were not running, nothing was created). Decision: **READY FOR LOCAL CLOSURE, PENDING OWNER DECISION** (M-05 and approval of deferrals). Not production ready. |
| **S2-UNIFIED-07 (2026-11-12)** | **Teacher decision notifications** (`sprint2-teacher-notifications.md`, contract TA-D-13): Arabic RTL approval and rejection emails through the existing `MailService`, sent only after the committed decision from the persisted record, failures logged and never undoing the decision; local outbox extended (kind, legacy files, links only for verification). Production: no provider (OD-03, blocker). Backend **1307/1307**, Frontend **98/98**, Chromium E2E **80/80** (temporary outbox), HTTP smoke 14/14. `alnajah_dev` unchanged. |
| **S2-UNIFIED-06 (2026-11-12)** | **Admin security controls** (`sprint2-admin-security.md`, contract TA-D-12): per-admin rate limits on the admin API (reads 120/min, decisions 10/min, after the auth chain, `429` + `Retry-After`); last-admin invariant audited and locked by tests (no operation can remove or demote an admin); password policy and MFA decisions documented and deferred; frontend Arabic 429 message, no automatic retry. Backend **1281/1281**, Frontend **95/95**, Chromium E2E **73/73**, HTTP smoke 14/14. `alnajah_dev` read only, decision fingerprint unchanged. |
| **S2-UNIFIED-05 (2026-11-12)** | **Real approval verified on local development** (§12): the owner approved the real pending teacher in the admin UI with explicit consent; read-only checks show it `approved`, decided by the existing admin, and the teacher reaches `/teacher`. API/UI field consistency confirmed (`emailVerified` boolean vs never-returned `emailVerification`). Two accessibility defects fixed. Backend **1264/1264**, Frontend **92/92**, isolated Chromium E2E **71/71**, HTTP smoke 14/14. Frontend committed locally (`feat(admin): implement teacher management interface`). Sprint 2 not closed (notifications, OD-09b). |
| **S2-UNIFIED-04 (2026-11-11)** | Test-isolation fix committed as `54141d7`, teacher-approval backend as `2956f5a` (§11.1). **Admin teacher-management UI** (`/admin/teachers`, `/admin/teachers/details?id=`; `sprint2-frontend-teacher-management.md`). Backend **1264/1264** with the unchanged local `.env`; Frontend **92/92**; typecheck/lint/build ✅; real Chromium E2E **69/69** on an isolated stack (`alnajah_test`); HTTP smoke 14/14. `alnajah_dev` decision fingerprint unchanged; the real teacher was not decided. Frontend not committed. |
| **S2-UNIFIED-03 (2026-11-11)** | **Teacher approval API** (§10, contract `contracts/sprint2-teacher-approval-contract.md`): `GET /admin/teachers`, `GET /admin/teachers/:id`, `POST /admin/teachers/:id/approve`, `POST /admin/teachers/:id/reject`, admin-only, one conditional atomic update per decision, sessions revoked on rejection. No schema change, no new index, no new dependency, no Frontend change. Backend typecheck ✅, build ✅, **+35 tests**; with the test-isolation fix `54141d7` (§10.8) the full suite is **1264/1264** with the owner's unchanged `.env`. Frontend typecheck ✅, lint ✅, **72/72**, build ✅. Compiled-API HTTP smoke on `alnajah_test` **14/14**. `alnajah_dev` read only (the owner's first admin and one pending teacher are there, untouched). Committed as `feat(admin): implement teacher approval backend` (S2-UNIFIED-04). |
| **S2-UNIFIED-02, part 1 (2026-11-11)** | A full-suite run exposed a **pre-existing Sprint 1 defect** in the development mail outbox (messages written in the same millisecond could be listed out of order — reproduced in 6 of 40 runs). Fixed in its own commit **`b7aca7e` — `fix(mail): ensure deterministic local outbox ordering`** (§9). Then this T-11 work was committed as `feat(admin): implement secure initial admin bootstrap`. Backend **1223/1223**, frontend **72/72**, typecheck/lint/build ✅. `alnajah_dev` read-only preflight: local host, exact ASCII name, `NODE_ENV=development`, 10/10 indexes, **0 users, 0 admins**, reserved id free; `admin:create` dry run `ready: true`; nothing written. **No admin created yet** — waiting for the owner's email, name and explicit write approval. |
| **S2-UNIFIED-01 (2026-11-11)** | Sprint 1 closed in commit `2ddeccf` (`docs(auth): finalize sprint 1 closure`). **T-11 — first-admin bootstrap command** built: `npm run admin:create`, dry run by default, insert-only, atomic against concurrent runs. Backend: typecheck ✅, build ✅, **1217/1217** (33 files; +57). Frontend unchanged: typecheck ✅, lint ✅, **72/72**, build ✅. Real browser: **20/20** with an admin created by the compiled command on `alnajah_test`; Sprint 1 E2E **59/59**. **No admin and no document was created in `alnajah_dev`** (read-only checks only). Not committed. |

## 1. What the contract asks (§2.8, D-15) and what stays open

| Requirement (§2.8) | How it is met |
| --- | --- |
| Operator-run on the server, not reachable over HTTP | A maintenance command (`src/maintenance/admin-create.ts`). Nothing in `server.ts`, `app.ts` or any route imports it; a test scans `src/` to keep it that way |
| Password via a non-echoing prompt, or a one-time environment variable cleared afterwards; never an argument, never from a repository file, never printed or logged | Raw-mode prompt (asked twice) with no echo and no mask; `ADMIN_BOOTSTRAP_PASSWORD` / `_CONFIRM` are read once and deleted from the process environment at start-up, **and accepted only on `*_test` databases**; any option that looks like a password is refused; output and errors never contain it |
| Same `PasswordHasher` and the same policy | The application's Argon2id hasher; the registration rules for name, email and password (8–128 characters, a letter and a digit, not the email's local part) via `adminBootstrapSchema` |
| `role = admin`, `status = approved`, `emailVerifiedAt` set, `schemaVersion` set; insert only; stop on an existing email in any form (legacy included) | Exactly that, through the `User` model and its validators; the email check is the existing case-insensitive, legacy-aware one |
| Refuse in production unless an explicit flag is given; print only id and email | `--allow-production`; output `{"created":true,"id":…,"email":…}` |
| Admins log in through the same `POST /auth/login` | Unchanged login, session, cookie, `/auth/me`, guards (verified, §5) |

**Not in scope (OD-09b stays open, gate G-C):** forced password change at first login, two-factor authentication, protection of the last admin. No field or rule for them was added. Creating *further* admins is not this command's job (a later admin-management task).

## 2. The command

```
npm run admin:create -- --email <email> --full-name "<full name>"
    DRY RUN (default): validates the name and the email, checks the indexes, existing admins and the email.
    Reads only; asks for no password. Exit 0 = ready, 3 = not ready.

npm run admin:create -- --email <email> --full-name "<full name>" --execute
    creates the admin on a "*_test" database (password: prompt, or the one-time variables).

npm run admin:create -- … --execute --confirm-database <exact name>
    any other database: the name must ALSO be typed at an interactive terminal before anything
    is loaded or connected. A flag, a script or a pipe cannot approve it.

    … --allow-production     additionally required when NODE_ENV=production (then also typed).
```

Exit status: 0 created / dry run ready · 1 database or unexpected error · 2 refused or invalid · 3 dry run not ready.

Files: `src/maintenance/admin-create.ts` (command line), `admin-bootstrap.ts` (logic, MongoDB store), `admin-target.ts` (target guard, no model imports), `hidden-input.ts` (non-echoing prompt); `adminBootstrapSchema` / `adminBootstrapIdentitySchema` in `auth.schemas.ts`; script in `package.json`. No dependency added. No Frontend change.

## 3. Bootstrap rules

1. Valid name and email (and, on execution, password + identical confirmation) — otherwise nothing is read further.
2. All 10 authentication indexes present and not conflicting (the same plan as `db:ensure-indexes`) — otherwise `INDEXES_NOT_READY`.
3. **No admin of any status or schema version exists**, and the reserved first-admin id is free — otherwise `ADMIN_ALREADY_EXISTS`.
4. The email belongs to no user in any letter case, legacy included — otherwise `EMAIL_ALREADY_REGISTERED`.
5. Hash; then **one insert** with the reserved `_id`. No update, replace or delete exists in the module (a test scans it). A failed attempt writes nothing and can simply be retried; an existing admin is never deleted to retry.

## 4. Concurrency — why two first admins cannot be created

The unique email index cannot stop two commands with **different** emails, and "check, then insert" is a race. The first admin is therefore always inserted with the same reserved `_id` (`000000000000000000000001`). `_id` is unique in every MongoDB collection by construction — no new index, no transaction, works on the standalone server — so exactly one of several concurrent inserts succeeds and the others receive a duplicate-key error, reported as `ADMIN_ALREADY_EXISTS`.

Evidence: 12 concurrent calls with different emails → 1 created, 11 refused; the same with the pre-checks **blinded** (they all pass) → still exactly 1; 4 separate **operating-system processes** of the command started at once → exactly one exit 0, three exit 2, one admin in the database. A mutation that replaced the reserved `_id` by a fresh one made the concurrency tests fail.

Consequence, accepted: the first admin's id is a known constant. Ids are not secrets; and a session issued to an earlier holder of that id (if an operator ever deleted the account by hand and bootstrapped again) cannot be replayed, because sessions created before `passwordChangedAt` are rejected — tested. **For review by the owner:** this is an implementation choice inside the contract (no new field, index or collection); the alternative would be a lock document in a new collection, which would need a contract decision.

## 5. Test evidence (`tests/admin-bootstrap.test.ts`, 57 tests, writes only on `alnajah_test`)

| Area | Cases |
| --- | --- |
| Creation | exact document (role, status, verified, `schemaVersion`, `phone` null, Argon2id hash that verifies, no teacher profile, reserved id); dry run writes nothing |
| Refusals (nothing written) | 7 invalid inputs (email, name, policy, length, local part) — no hashing; confirmation mismatch; existing email (legacy, other case); existing admin (fixture and legacy); repeated run; **missing index** (dropped and restored in `alnajah_test`); database read failure (no credential in the message) |
| Partial failure | hasher failure and insert failure → nothing written, retry succeeds; the module contains no update/delete |
| Concurrency | 12 parallel; blinded pre-checks; same-email race; 4 real processes |
| Authentication | admin login → safe `AuthUser` (no teacher profile, no secret field), HttpOnly/SameSite=Lax cookie, `/auth/me`, logout, `/auth/me` 401; generic 401 for a wrong password; `requireRole("admin")` passes, teacher-only and student-only routes → `403 FORBIDDEN`; stale session after a re-bootstrap → 401; public registration still rejects `role`/`status` |
| No start-up creation | only the maintenance files reference the bootstrap; no non-maintenance source writes `role: "admin"`; the input schemas are strict |
| Hidden input (simulated terminal) | nothing echoed (no characters, no mask), Backspace, control/escape keys ignored, Arabic letters kept, Ctrl+C aborts, non-terminal refused, raw-mode failure refused, terminal restored |
| Target guard and command line | password as an argument refused; `alnajah_dev` without confirmation refused **before connecting**; `--confirm-database` without a terminal refused before connecting; env password refused on non-test databases; production without `--allow-production`; bad arguments; unreachable server → exit 1 with no credential; dry run / execute / mismatch / no-terminal on `alnajah_test` |

**Real browser (20/20)** — the compiled command (`dist/`) created the admin on `alnajah_test`; Chrome → production Next.js → compiled API: wrong password → generic Arabic message, no cookie; login → `/admin`; cookie HttpOnly, SameSite=Lax, Path=/, 43 characters, invisible to JavaScript; only the SHA-256 stored; `/admin` Arabic, RTL, Cairo, greets the admin by name, no English, no overflow at 1440 and 375; `/auth/me` admin without secrets; refresh keeps the session; `/teacher`, `/teacher/pending-approval`, `/student`, `/login`, `/register/teacher` → `/admin`; logout → cookie gone, session revoked; `/admin` → `/login?next=%2Fadmin`. Sprint 1 E2E re-run: **59/59**.

**Not executed — stated honestly:** the hidden prompt was verified with a **simulated** terminal, not typed by a person in a real Windows console. Node's raw mode is supported on Windows consoles (PowerShell, cmd, Windows Terminal); Git Bash/mintty does not present a TTY to Node, and the command then **refuses** to read a password (safe failure). A one-minute manual check in PowerShell is part of the owner's steps below.

## 6. Database safety

`alnajah_dev` was only read: before and after the work (and after a dry run of the new command against it) the listing is byte-identical — 4 collections, **0 documents**, 14 indexes (10 + `_id_`). The dry run reports it ready (`indexes ok, admins: 0`). No `--execute` was run against it; no admin, user or index was created there; production was never contacted. All writing tests and the browser run used `alnajah_test`, cleaned afterwards.

## 7. Creating the first REAL admin — steps for a future, owner-authorized task

1. The owner decides the admin's email and full name, and authorizes the run explicitly (a command flag is not an authorization).
2. From `back/`, in **PowerShell, cmd or Windows Terminal** (not Git Bash): `npm run admin:create -- --email <email> --full-name "<name>"` → expect `"ready":true`.
3. `npm run admin:create -- --email <email> --full-name "<name>" --execute --confirm-database alnajah_dev` → type `alnajah_dev`, then the password twice (nothing is shown).
4. Keep only the printed id and email. Verify by logging in at `/login` → `/admin`.
5. The password is known only to the owner; it is not stored or sent anywhere else.

## 8. Remaining decisions and limitations

- **OD-09b** (G-C): forced first-login password change, 2FA, last-admin protection — not implemented, no data model for them yet.
- Owner review of the reserved-`_id` concurrency strategy (§4).
- Manual check of the hidden prompt in a real Windows console (§5).
- No admin-management API, no teacher approval/rejection, no admin dashboard (later Sprint 2 tasks).
- Production gates (G-B) unchanged: mail provider, domains / `Secure` cookies over HTTPS, security headers, production database and its indexes, in-memory rate limits, no password reset.

## 9. Defect fixed on the way: deterministic local outbox ordering (`b7aca7e`)

**Symptom.** One run of the full backend suite failed `local-outbox.test.ts` ("lists newest first"); alone, the test passed.
**Cause.** Development outbox files were named `<milliseconds>-<random hex>.json` and listed by name. Two messages written in the same millisecond were therefore ordered by their random part. A reproduction script showed the wrong order in **6 of 40** runs.
**Fix** (`src/modules/mail/local-outbox.ts`, no dependency): names are now `<13-digit ms>-<6-digit sequence>-<12 hex>.json`. A per-folder sequence, kept in the process, never goes backwards — not within one millisecond, not when the clock steps back, not across two service instances on the same folder; the random part keeps names unique. `createdAt` is the stamped millisecond. Files in the previous format are still listed (oldest within their millisecond) and cleared; foreign files are still ignored. The safety properties are unchanged (git-ignored folder, development only, owner-only permissions, no HTTP access, masked log line, 30-message cap).
**Limit, stated:** ordering is guaranteed within one process (the API is one process); two processes writing to one folder in the same millisecond keep unique names but no defined order between them.
**Regression tests** (+6): 34 messages in one frozen millisecond listed exactly newest first and trimmed to 30; a 40-run stress of the original scenario with the real clock; a backwards clock; two instances; the name format and `createdAt`; legacy files with foreign files left alone. A mutation that disabled the sequence made 4 of them fail.

## 10. S2-UNIFIED-03 — teacher approval (Backend)

The contract is `contracts/sprint2-teacher-approval-contract.md` (decisions TA-D-01 … TA-D-11). The Sprint 1 contract v0.4 is not edited.

### 10.1 What was found (audit)

- `users.status` already has every needed value (`pending_approval`, `approved`, `rejected`, `suspended`); `users` already has `statusReason` (≤ 500), `statusChangedAt`, `statusChangedBy` (contract §6.1). **No schema change was needed.**
- The index `{ role: 1, status: 1, createdAt: -1 }` (the "admin pending teachers queue") already exists in the code and in `alnajah_dev`. **No index was added.**
- `requireAuth` reloads the user on every request, refuses `rejected` / `suspended` (and revokes that session); `requireApproved` refuses `pending_approval` with `403 ACCOUNT_NOT_APPROVED`; `SessionService.revokeAllForUser` was built in Sprint 1 for this purpose. They were reused, not duplicated.
- No pagination pattern existed: one is defined by the new contract (§4.1).
- Sprint 1 §2.11.3 S-3 fixes the GET allow-list and says a new GET route needs a documented update: recorded as TA-D-07 and in the AC-CSRF-09 test.

### 10.2 Implementation

| File | Role |
| --- | --- |
| `src/modules/admin/admin-teachers.schemas.ts` | Strict Zod schemas: list query, `:id`, empty approve body, reject body (optional Arabic reason) |
| `src/modules/admin/admin-teachers.mapper.ts` | Allow-list response shapes (summary, details) |
| `src/modules/admin/teacher-approval.service.ts` | List, details, approve, reject; the conditional atomic update; revocation after rejection |
| `src/modules/admin/admin.routes.ts` | The router; `requireAuth → requireRole("admin") → requireApproved` mounted once for all routes |
| `src/modules/index.ts` | Mounts `/admin` with the same session service and middleware as `/auth` |
| `src/app.ts`, `src/middlewares/body-parsers.ts` | `/api/v1/admin` gets the `/auth` treatment: `no-store`, JSON-only writes, 16 kB bodies (the origin guard is global) |
| `tests/admin-teachers.test.ts` | 35 tests (§10.4) |
| `tests/security.test.ts` | AC-CSRF-09 allow-list + the two admin GET routes (TA-D-07) |

### 10.3 Rules in one place

- Transitions: only `pending_approval` → `approved` / `rejected`. Anything else → `409 TEACHER_STATUS_CONFLICT` with `details.status`.
- Concurrency: the update's filter contains `status: "pending_approval"`; of N concurrent decisions exactly one succeeds.
- Not a teacher / legacy / unknown → `404 NOT_FOUND`; malformed id → `400`; missing profile → `409 TEACHER_PROFILE_MISSING`, nothing written.
- Approval revokes nothing (the next request sees `approved`); rejection revokes all the teacher's sessions; if that revocation fails, `requireAuth` still refuses the session.
- Audit: `statusChangedAt` (server time), `statusChangedBy` (admin id from the session, never returned), `statusReason`; one log line with ids only.
- Notifications: not built; when built, after commit and never rolling back (TA-D-08).

### 10.4 Test evidence (`tests/admin-teachers.test.ts`, 35 tests, `alnajah_test` only)

| Required case | Covered by |
| --- | --- |
| 1–3 list pending / approved / rejected (and all) | filter test; students, admins and legacy documents never listed |
| 4 pagination | 7 teachers, pages of 3, exact totals, stable order with equal `createdAt`, page past the end, default size 20 |
| 5 invalid filters | 12 cases (unknown status, `pending_verification`, repeated, 0, -1, 1.5, text, over 1000, size over 50, unknown keys) |
| 6 details | the exact response shape; upper-case id |
| 7, 8 missing / non-teacher | unknown id, admin, student, legacy → 404; 4 malformed ids → 400 |
| 9 missing profile | list and detail show `null`; approve and reject → 409, nothing written, logged by id |
| 10, 11 approve / reject | stored status, time, actor; sessions kept (approve) / all revoked, the admin's kept (reject); reason normalised; no reason / `null` |
| reason validation | empty, 501 characters, no Arabic letter, NUL, tab, number, array → 400; 500 characters accepted |
| 12, 13 double decision | 409 with the current status for both admins and every combination; the first record unchanged |
| other transitions | suspended → 409; unknown / admin / student / legacy → 404 |
| 14 races | approve×10, reject×10, approve vs reject, reject vs approve (8 each): exactly one 200, the rest 409 with the winner's status; **blinded**: 8 requests held until all passed the pre-checks → still exactly one |
| 15–18 access | 401 without session on all 4 routes; student, approved teacher, pending teacher → 403 on all 4; a teacher on its own id → 403; admin 200; expired admin session → 401; forged role header / query / cookie ignored |
| guards | foreign Origin, no Origin with cookie → 403; form body → 415; 40 kB body → 413; GET on an action → 404; `no-store` |
| 19 no leak | deep scan of every response for secret fields; the list carries no phone or biography |
| 20 injection | `status`, `reason` on approve, `statusChangedBy`, `role`, `statusChangedAt`, array body → 400 `unrecognized_key`, nothing changes |
| 21 approved access | the SAME session: `/auth/me` approved, teacher feature 200; fresh login with the existing password |
| 22 rejected denied | old session 401, feature 401, login 403 `ACCOUNT_REJECTED` with the reason and no cookie; revocation failure → still 200, `requireAuth` → 403 and revokes; client-side status / role cookies ignored |
| 23 pending denied | teacher feature → 403 `ACCOUNT_NOT_APPROVED` before approval |
| 24 Sprint 1 compatible | admin `/auth/me`, logout, then 401; the whole Sprint 1 suite still passes |
| 25 dev data never used | the suite runs on `alnajah_test` only; the admin module never names `alnajah_dev` or the reserved first-admin id |
| module safety | the service contains exactly one `findOneAndUpdate`, conditioned on `pending_approval`, and no delete / unconditional update |

**Mutation checks** (each made, run, reverted): removing `status: "pending_approval"` from the filter → 5 race tests fail; removing the admin-role check → 3 fail; removing the session revocation → 4 fail.

**Compiled API over real HTTP** (`dist/server.js` on port 4100, `alnajah_test`, scratchpad script): 14/14 — real logins, 401/403, list with `no-store`, details, injection 400, approve, repeat 409, the teacher's same session sees `approved`, reject with an Arabic reason, revoked session 401, rejected login 403 with the reason, GET on an action 404, audit fields in the database. Test data removed afterwards. **No browser test was run in this task** (there is no admin UI yet).

### 10.5 Database safety

`alnajah_dev` was **only read** (aggregate counts and index names; no name, email or hash printed): 1 admin (`approved`), 1 teacher (`pending_approval`) with 1 profile, 2 sessions (1 active), 0 pending registrations, 14 indexes. No decision, user, session or index was created, changed or deleted there; the real admin was not used. All writes went to `alnajah_test`, which is emptied after each test file.

### 10.6 Frontend audit and the S2-UNIFIED-04 requirements

Today: `/admin` is a placeholder behind `RouteGuard`; `/teacher/pending-approval` has a "تحديث الحالة" button calling `/auth/me`; the provider refreshes the user on window focus and after `403 ACCOUNT_NOT_APPROVED`, sends `401` to `/login`, and sends `403 ACCOUNT_REJECTED/SUSPENDED` to `/login` with the notice; unknown API error codes become `INTERNAL_SERVER_ERROR`. So an approved teacher reaches `/teacher` on the next refresh and a rejected one ends on `/login`, with no Frontend change.

S2-UNIFIED-04 must build, in Arabic only, RTL, Cairo, without changing the visual identity and without locale routing:

1. **Pending teachers table** on `/admin` (or `/admin/teachers`): name, email (`dir="ltr"`), subjects, grade levels (Arabic labels), years of experience, registration date (Arabic formatting), status badge.
2. **Status filter**: قيد المراجعة / معتمد / مرفوض / الكل (default قيد المراجعة), kept in the URL query.
3. **Pagination**: previous / next and "صفحة X من Y", from `pagination`; 20 per page.
4. **Teacher details view**: every field of contract §4.2; the biography as plain text; "الملف غير مكتمل" when `teacherProfile` is `null` (no decision buttons then).
5. **Approve button** and **reject button**, shown only for `pending_approval`.
6. **Confirmation dialogs** for both. The reject dialog has an optional reason field (max 500 characters, with a counter) and says the teacher will see the text.
7. **Loading states**: the table, the details, and each button while its request runs (disabled, so no double submission).
8. **Error states**: network, `VALIDATION_ERROR` per field (the reason), `404` ("المعلم غير موجود"), `409 TEACHER_STATUS_CONFLICT` ("تم اتخاذ قرار بشأن هذا المعلم مسبقًا" + refresh), `409 TEACHER_PROFILE_MISSING`, `401` / `403` through the provider.
9. **Success notifications**: "تم اعتماد المعلم" / "تم رفض طلب المعلم", then the row leaves the pending list.
10. **Accessibility**: a real `<table>` with headers, labelled buttons, dialogs with focus trap and `Escape`, `aria-live` for notifications, keyboard only, contrast as today.
11. **Types and catalogue**: add the two new error codes, `details` normalisation and the response types.

### 10.7 Known limitations

- Only the latest decision is recorded (no history); notifications not built; suspension / reinstatement / re-opening not built (OD-08, separate decisions).
- No rate limit on the admin routes (an admin session is required); revisit with OD-05.
- The session revocation on rejection is not atomic with the decision (by design, contract §8).
- `total` is a count per request; fine at this scale.

### 10.8 Pre-existing test-isolation weakness — fixed in `54141d7`

`tests/auth-model-policy.test.ts` ("fresh process with `NODE_ENV=production`") copied `process.env` into its child process, and the test process had already loaded the developer's local `.env` (`src/config/env.ts` imports `dotenv/config`). With `MAIL_LOCAL_OUTBOX=true` in that `.env`, the child was refused by the (correct) production guard. Fixed separately, before this checkpoint, in **`54141d7` — `fix(test): isolate production env validation`**: Vitest sets `DOTENV_CONFIG_PATH` to a file that never exists, and `tests/helpers/child-env.ts` removes local-only variables from explicitly configured children; 6 regression tests (`tests/test-env-isolation.test.ts`) include the real production guard. Production validation is unchanged. With the owner's unchanged `.env`: **1264/1264**.

## 11. S2-UNIFIED-04 — test isolation fix, backend checkpoints, admin teacher-management UI

### 11.1 Checkpoints (local, not pushed)

| Commit | Content |
| --- | --- |
| `54141d7` `fix(test): isolate production env validation` | §10.8: Vitest `DOTENV_CONFIG_PATH` → a file that never exists; `tests/helpers/child-env.ts`; 6 regression tests incl. the real production guard. `vitest.config.ts`, `tests/auth-model-policy.test.ts`, the helper and the new test file only |
| `2956f5a` `feat(admin): implement teacher approval backend` | The S2-UNIFIED-03 backend, contract and documentation (§10) |

### 11.2 Frontend

Described in `sprint2-frontend-teacher-management.md`: `/admin/teachers` (list, filters, pagination), `/admin/teachers/details?id=` (details, approve, reject), admin navigation, the two new error codes in the client and the Arabic catalogue. Not committed (for review).

### 11.3 Results (all with the owner's unchanged `.env`, `MAIL_LOCAL_OUTBOX=true`)

| Check | Result |
| --- | --- |
| Backend `typecheck` / `build` | ✅ / ✅ |
| Backend `npm test` | **1264/1264** (35 files) — no variable override needed any more |
| Local-outbox + isolation + admin-teacher tests (targeted) | 59/59 |
| Compiled API HTTP smoke (admin teacher endpoints) | 14/14 |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / **92/92** / ✅ |
| Real Chromium E2E (isolated `:3100` → `:4100` → `alnajah_test`) | **69/69** |

### 11.4 Database safety

`alnajah_dev` read only. Before and after the browser run, a fingerprint of every user's role, status, reason, decision date, decider, email and password hash was identical (`eb69590ffe631e33`): 1 admin `approved`, 1 teacher `pending_approval`. **The real teacher was neither approved nor rejected.** The full-database fingerprint differs from S2-UNIFIED-03 because the owner's own dev servers were running (sessions are renewed by use); no automated write reached `alnajah_dev` (every browser request to `:4000` was blocked: 0 attempts).

### 11.5 Remaining Sprint 2 work

Manual walk-through by the owner on local development (S2-UNIFIED-05), with the owner deciding on the real pending teacher; teacher notifications (TA-D-08, needs a mail decision); suspension / reinstatement / re-open (OD-08); decision history; rate limits for admin routes (OD-05).

## 12. S2-UNIFIED-05 — real approval on local development, final review, checkpoint

### 12.1 API contract consistency

Every field the screens show comes from an authorized response of contract §4: list → `fullName`, `email`, `status`, `createdAt`, `teacherProfile` (null = missing); details → `fullName`, `email`, `phone`, `status`, `emailVerified`, `createdAt`, `lastLoginAt`, `statusChangedAt`, `statusReason` (rejected/suspended only), `teacherProfile` with `bio`. `emailVerified` is a boolean derived from `emailVerifiedAt` (as in Sprint 1 `AuthUser`) and was in the contract from v1.0 (§4.2, test 6); what is never returned is the `emailVerification` object (token hash, expiry, counters). Contract §9 now states this distinction, and TA-D-07 states that it is the documented S-3 update for exactly the two admin GET routes. No backend response was widened.

### 12.2 Defects fixed in the final review

1. After a successful decision, focus returned to the (disabled, then removed) opener button and was lost on `<body>`; it now moves to the teacher heading.
2. The list total was exposed twice to assistive technology; the visible copy is now `aria-hidden` (the live region announces it once).

### 12.3 Real workflow on `alnajah_dev` (owner-performed, read-only verification)

| Step | Result |
| --- | --- |
| Before: read-only check | local `127.0.0.1:27017`, `alnajah_dev`, no credentials; 1 admin `approved`, 1 teacher `pending_approval` (email verified, phone, `schemaVersion` 1, exactly 1 profile), 0 orphan profiles, 14 indexes |
| Authorization | Owner's explicit answer to "هل توافق على اعتماد حساب المعلم الحقيقي الموجود في `alnajah_dev` ؟": **approved**, owner performs it in the UI. Claude sent no request and changed nothing |
| Admin UI review + approval (owner, manual) | Reported by the owner: list, details and dialogs as specified; approval confirmed once; success message shown |
| First read-only check (right after the answer) | Still `pending_approval` — the approval had not been carried out yet at that moment; reported as not verified, nothing assumed |
| Teacher access (owner, manual) | Reported by the owner: teacher logs in, lands on `/teacher` with "تم اعتماد حسابك", no longer sent to the pending screen |
| After: read-only check | teacher **`approved`**, decision date set, `statusReason` null, decided by the existing admin, logged in after the decision, 1 live session; admin still `approved`; 2 users, 1 profile, 14 indexes |

Rejection was **not** exercised on the owner's real teacher; it is covered on `alnajah_test` only.

### 12.4 Automated evidence (separate from the manual verification)

| Check | Result |
| --- | --- |
| Backend typecheck / build / tests | ✅ / ✅ / **1264/1264** (owner's unchanged `.env`) |
| Frontend typecheck / lint / tests / build | ✅ / ✅ / **92/92** / ✅ |
| Compiled-API HTTP smoke (`alnajah_test`) | 14/14 |
| Real Chromium E2E, isolated (`:3100` → `:4100` → `alnajah_test`, `:4000` blocked) | **71/71** (69 + focus after decision + single announcement of the total) |

### 12.5 Checkpoint

The frontend teacher-management work is committed locally as `feat(admin): implement teacher management interface` (hash in the final report and §11.1 of the next pass). Not pushed.

### 12.6 Sprint 2 status

| Item | State |
| --- | --- |
| T-11 first-admin bootstrap | Done (`67093d8`), real admin created by the owner |
| Teacher approval backend | Done (`2956f5a`) |
| Teacher management frontend | Done (this checkpoint) |
| Real approval flow | Verified on local development (owner) |
| Rejection flow | Verified in isolated tests only (by design) |
| Arabic status notices to the teacher | In place (pending screen, `/teacher`, rejected notice with the reason at login) |
| Email notifications of decisions | **Not implemented** (TA-D-08; no production mail provider) |
| Admin security controls (OD-09b: forced password change, 2FA, last-admin protection; admin rate limits OD-05) | **Open** |
| Other open decisions | OD-08 (re-open / re-apply), suspension and reinstatement, decision history |

Sprint 2 is **not closed**: notifications and the OD-09b admin controls remain in its scope.

## 13. S2-UNIFIED-06 — admin security controls

Full decisions and evidence: `sprint2-admin-security.md`.

| Control | State |
| --- | --- |
| Admin API rate limits (TA-D-12): 120 reads / 10 decisions per minute per admin, separate budgets, after `requireAuth → requireRole("admin") → requireApproved`, `429 RATE_LIMITED` + `Retry-After` | IMPLEMENTED · TESTED |
| Last-admin invariant: no reachable operation deletes, demotes, suspends or re-statuses an admin (route scan, immutable `role`, admin id → 404) | IMPLEMENTED by absence · TESTED |
| Existing admin's password: no forced change (chosen personally through the hidden-prompt CLI) | DOCUMENTED |
| Forced change for temporary / reset credentials | DEFERRED (needs reset and recovery) |
| Admin MFA (TOTP, recovery codes, enrollment, challenge, device replacement) | DEFERRED · PRODUCTION BLOCKER |
| Shared rate-limit store for multi-instance production (OD-05) | DEFERRED · PRODUCTION BLOCKER |
| Frontend: Arabic 429 message with the wait, manual retry on loads only, never on decisions | IMPLEMENTED · TESTED |

**Results.** Backend typecheck ✅, build ✅, **1281/1281** (+17 `admin-security.test.ts`) with the owner's unchanged `.env`. Frontend typecheck ✅, lint ✅, **95/95** (+3), build ✅. Isolated Chromium E2E **73/73** (+2 for 429) against the real limiters on `alnajah_test`. HTTP smoke 14/14. Mutation checks: 3/3 caught.

**Correction.** The full-suite run exposed that a sentence added to §12.3 in `fda2c26` placed an Arabic question mark directly after a database name, which the R-DB6 identifier scan (`db-safety.test.ts`) rejects; that test had not been re-run after the documentation was written. Fixed here (the name is now code-formatted and separated).

**Database safety.** `alnajah_dev` read only throughout; the decision fingerprint (roles, statuses, reasons, decision dates and actors, emails, password hashes) was `2ad7ee9ed73507e0` before and after: 1 admin `approved`, 1 teacher `approved`. No user, session, password or index was changed.

## 14. S2-UNIFIED-07 — teacher decision notifications

Full description and evidence: `sprint2-teacher-notifications.md`.

| Item | State |
| --- | --- |
| Approval and rejection emails (Arabic, RTL, identity, escaped, no secrets) | IMPLEMENTED · TESTED |
| Sent only after the committed decision, from the persisted record; none on 400/401/403/404/409/429/failed update; one per committed decision under races | IMPLEMENTED · TESTED |
| Failure: decision kept, `200`, safe log, no retry, no delivery claim | IMPLEMENTED · TESTED |
| Local outbox: both kinds, legacy files, ordering, 30-message cap; `--latest` prints verification links only | IMPLEMENTED · TESTED |
| Admin dialogs: honest local-outbox note, no delivery claim | IMPLEMENTED · TESTED |
| Real delivery (OD-03) | PRODUCTION BLOCKER |
| Durable delivery (transactional outbox) | DEFERRED — a crash between update and send loses the notice |

**Database and outbox safety.** `alnajah_dev` read only; decision fingerprint `2ad7ee9ed73507e0` before and after. The browser run used a copy of the compiled API whose outbox is a temporary folder; the owner's `back/.local-mail` held the same single file before and after. No notification was sent for the real (already approved) teacher.

## 15. S2-UNIFIED-08 — final verification

See `sprint2-final-verification.md` (acceptance matrix, open decisions, Sprint 3 handoff).

- **Closure decision:** READY FOR LOCAL CLOSURE, PENDING OWNER DECISION. Missing: M-05 (manual local notification check) and the owner's approval of the documented deferrals. Not production ready (P-01 … P-06 blocked).
- **M-05:** the owner authorized creating one additional development teacher; read-only checks found no new user, no pending registration and no new outbox message because the development servers on `:3000`/`:4000` were not running. Nothing was created or changed; the step is BLOCKED, not failed, and is described in §6 of the final verification.
- **Isolation:** the Sprint 1 browser suite, which assumed `:3000`/`:4000`, was run as an isolated copy on `:3100`/`:4100` with a temporary outbox, so it could not reach the owner's servers, `alnajah_dev` or `back/.local-mail`.
- **Database:** `alnajah_dev` read only; decision fingerprint `2ad7ee9ed73507e0` throughout; 1 admin and 1 teacher, both `approved`; the owner's outbox kept its single message.

## 16. Sprint 2 closure

**CLOSED FOR LOCAL DEVELOPMENT** (2026-11-12) — see `sprint2-final-verification.md` §1, §6, §9. Not production ready; production deployment is not authorized. Open before production: OD-03, OD-05, OD-09b, OD-15, production infrastructure; product decision pending: OD-08. Development database: 1 admin, 2 teachers (the second is the owner's test account), all `approved`.

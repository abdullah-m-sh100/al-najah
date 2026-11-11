# Sprint 2 — implementation status

_Contract: Sprint 1 Auth Contract v0.4 (not edited) · branch `development`_

| Pass | Summary |
| --- | --- |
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

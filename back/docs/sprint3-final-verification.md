# Sprint 3 — Final verification (adult-only local development MVP)

_Date: 2026-11-13 · branch `development` · contract `contracts/sprint3-groups-membership-contract.md` v0.2 (§P binding) · plan `sprint3-student-implementation-plan.md`._

**Status: CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT — NOT PRODUCTION READY** (owner authorization 2026-11-14, §15). Minor registration: **DEFERRED / BLOCKED** (disabled at the API). Production blockers: §9 and §15.

Labels: **IMPLEMENTED** (code) · **TESTED** (automated evidence below) · **DEFERRED** · **BLOCKED** · **PROPOSED**.

## 1. What was built

| Area | State | Where |
| --- | --- | --- |
| Release gate `STUDENT_REGISTRATION_ENABLED` (default off, invalid value stops the API, refused with `NODE_ENV=production`) | IMPLEMENTED · TESTED | `src/config/env.ts`, `student-registration.policy.ts` |
| Age policy: only `adult`; `minor_13_17` / `under_13` → `403 STUDENT_REGISTRATION_UNAVAILABLE` at register **and** completion | IMPLEMENTED · TESTED | `student-registration.policy.ts`, `auth.routes.ts`, `student-registration.service.ts` |
| Pending registrations carry the role; teacher and student links cannot complete each other's registration; resend keeps the role | IMPLEMENTED · TESTED | `pending-registration.*`, `registration.service.ts` |
| `studentProfiles` (`ageCategory: adult`, `ageAssurance: self_declared` — never "verified") | IMPLEMENTED · TESTED | `models/student-profile.model.ts` |
| Adult completion with group code, explicit `not_created` recovery state, no account deletion | IMPLEMENTED · TESTED | `student-registration.service.ts`, `.repository.ts` |
| `memberships` (one document per pair, `removedBy` teacher/student, `history`, `requestCount`) | IMPLEMENTED · TESTED | `src/modules/memberships/` |
| Student API: list / join / leave | IMPLEMENTED · TESTED | `student.routes.ts`, `memberships.service.ts` |
| Teacher API: queue / approve / reject (optional Arabic reason) / remove | IMPLEMENTED · TESTED | `teacher-groups.routes.ts`, `memberships.service.ts` |
| Failed-code budgets 10/h per IP + 10/h per identity (account or pending registration) | IMPLEMENTED · TESTED | `rate-limit.ts` (`createGroupCodeLimiters`) |
| Index readiness guard (503) + `db:ensure-indexes --scope memberships` | IMPLEMENTED · TESTED (alnajah_test) | `student-index-guard.ts`, `ensure-indexes.ts` |
| Arabic approval / rejection emails after the committed decision | IMPLEMENTED · TESTED | `templates/membership-decision-email.ts`, `membership-notifier.ts` |
| Frontend: `/register/student`, `/register/student/check-email`, student form on `/verify-email`, `/student` dashboard, `/teacher/groups/students?id=` | IMPLEMENTED · TESTED | `front/src/features/{auth,memberships}`, `front/src/app/…` |
| Guardian consent, age assurance, minor accounts | **DEFERRED / BLOCKED** (architecture only, plan §10) | — |
| Group content and its authorization middleware | DEFERRED (Sprint 4; rule documented, plan §6) | — |
| Group archive / code regeneration | DEFERRED (OD-S3-06) | — |
| **Capacity: 200 approved students per group** (seats in the group document, compensation, stale-seat reclaim, "X من 200" in the teacher UI) | IMPLEMENTED · TESTED (§11) | `memberships/group-seats.ts`, `group-students-view.tsx` |

Deviations from the proposed contract, all documented in §P: `GET /auth/student/registration-status` added (so the UI follows the server gate); the student completion response carries `membershipStatus`; join returns `outcome`; the group-creation limiter now applies to `POST /teacher/groups` only (it previously counted every teacher POST, which would have charged membership decisions to the group budget).

## 2. Safe defaults chosen for undecided edge cases (owner may change them)

| Case | Default | Why |
| --- | --- | --- |
| Re-request after a student **left** | allowed after 24 h, back to `pending` (teacher approval required again) | **recorded as the owner's policy (2026-11-13)**: no automatic access |
| Group whose teacher is no longer `approved` | its code answers `INVALID_GROUP_CODE` (no new requests) | fail closed, no disclosure |
| Student account without a profile | cannot join (`409 STUDENT_PROFILE_MISSING`) | no age record → no access request |
| Notification to a student whose account is not `approved` | skipped (logged by ids) | no mail to a suspended account |
| Teacher view of approved students | masked email as for pending | data minimisation (OD-S3-04 extended) |
| Latest request decides the role of a pending email challenge | a teacher request after a student one (or vice versa) replaces the token and the role | same model as Sprint 1 resend |

**Owner answer (2026-11-13, S3-FINAL-CLOSURE): "لا أقبلها الآن".**

**Owner answer (2026-11-13, S3-FINAL-CLOSURE-RESUME): each of the five defaults above (all rows except the departure policy) shown in full and answered "أقبله" — now OWNER APPROVED for the local MVP.** The departure policy remains the owner's recorded policy (24 h, a new pending request, no automatic access).

## 3. Backend tests (`alnajah_test`)

| Suite | Tests |
| --- | --- |
| Full backend (`npm test`) | **1394/1394** (baseline 1331; +63) — final run in §8 |
| `student-registration.test.ts` | 31: gate parsing (6 invalid values, production refusal), budgets per IP/identity (unit), registration-status, gate closed at all three steps, minor paths at both steps, strict bodies (birth date, guardian, consent, role…), full adult flow + login + `/auth/me`, optional phone, password policy, enumeration, injection, role crossing, expired/replayed tokens, generic codes, 10-failure budget, concurrency (5 completions → 1 account), failure injection at profile / user / duplicate / compensation / membership / token-cleanup boundaries, index guard (probe + real drop), role of resends |
| `memberships.test.ts` | 23: access matrix (anonymous / admin / cross-role / pending teacher / suspended student / Origin / JSON / no-store), join idempotency, 10 concurrent joins → 1 document, DB-level unique index, strict body, generic codes + per-account budget + shared IP budget, profile missing, 503, registration repair path, teacher queue (masked email, 23 → 20 + 3 stable pages, foreign = missing 404, invalid queries), approve, 4-way concurrent decisions → 1 winner, foreign teacher 404, reject reasons (invalid → 400), re-request before/after 24 h on the same document + concurrent re-requests, teacher removal (no rejoin after 30 days), leave (group-specific, foreign 404, safe default), leave vs remove, approve vs remove, cross-group isolation, failed update → 500 no notify, failing notifier → 200, rate limits (30/h student writes, 60/min decisions, group creation separate) |
| `membership-notifications.test.ts` | 9: template (subjects, RTL, escaping, no secrets, reason only when given), all transports, sent after persistence, stored reason, nothing for 400/401/403/404/409/500/removal, concurrent decisions → 1 email, mail failure keeps the decision, suspended student not mailed |

**Mutation checks** (each applied, run, reverted; every one caught): no age check at completion; no role check of the token; code failures not counted; no gate at register; no teacher ownership in decisions; no expected status in decisions; leave without the student filter; unscoped student list; teacher removal allowing rejoin; no 24 h cooldown; notifying suspended students; notifying the losing requests.

## 4. Frontend tests

`npm test` **133/133** (baseline 113; +10 registration, +10 memberships, messages count 23 → 29). Typecheck and lint clean; production build: 19 static routes (new: `/register/student`, `/register/student/check-email`, `/teacher/groups/students`).

## 5. HTTP integration (compiled API)

| Script | Result |
| --- | --- |
| `s3final-http.mjs` — copy of `dist` in the scratchpad (own `.local-mail`), `:4100`, `alnajah_test`, `STUDENT_REGISTRATION_ENABLED=true` (process env only) | **44/44**: minor 403 ×2 with nothing written, guardian field refused, adult 202, student email in the isolated outbox, verify role student, **503 before the indexes**, `db:ensure-indexes --scope memberships --execute` on `alnajah_test` (4 created), identical invalid-code bodies, 201 + pending, no secrets/code in responses, replay refused, student/teacher views (masked email), foreign teacher 404, admin 403, concurrent approvals 200 + 409, exactly one approval email, second group, idempotent join, rejection email with the stored reason, too-early 409, leave, optional phone never shown to the teacher, removal + rejoin refused, student isolation, 11th failed code 429, Sprint 1/2/groups regressions |
| groups smoke `s3u01` | **11/11** |
| admin smoke `s2u03` | **14/14** |

## 6. Real Chromium (isolated: Next `:3100` built for API `:4100` → API copy `:4100` → `alnajah_test`; requests to `:4000` blocked)

| Script | Result |
| --- | --- |
| `s3final-browser.mjs` — student registration + memberships | **57/57**: server gate closed → no form; three age categories; declaration wording; 13–17 and under 13 → explanation, no form, no request; adult → email; double click → one request; student email; student form, token removed from the URL; empty submit → field errors + focus, no request; unknown code → generic field error; network failure → "try logging in first", one attempt, no retry; double click → one completion; DB state; dashboard pending; role guards both ways; "إدارة الطلاب"; masked email; keyboard Enter opens the dialog with focus on cancel; Escape closes and returns focus; double confirm → one approve; approval email in the outbox; reject with invalid / valid reason; student sees approved, invalid codes, join second group (one request), leave dialog and result, group B unchanged; rejected student sees reason + date, too-early message; teacher removal and refused rejoin; teacher B → not found; anonymous → login with `next`; 320 / 375 / 768 / 1280 / 1440 px without overflow on three pages; `lang=ar`, `dir=rtl`, Cairo, no Latin outside LTR islands; Tab reaches the code input with a visible focus ring; no page exception; 0 requests to `:4000` |
| `s3u02` teacher groups (regression) | **43/43** |
| `s2u08` teacher registration (regression) | **59/59** — its GET allow-list check (O2) was extended by the documented G-D-09 reads (`/student/memberships`, `/auth/student/registration-status`); first run 58/59 for exactly that reason |
| `s2u04` admin (regression) | **80/80** |

## 7. Database and environment safety

- `alnajah_dev` **read only** throughout. Whole-database fingerprint `68ebd317d1c6d75d` before and after every run (and after the read-only index preview); decision fingerprint `ac83f7a78de91f9d`; users: 1 admin, 2 approved teachers; `groups` 0 documents; **no** `memberships` or `studentProfiles` collection.
- Every automated write went to `alnajah_test`. The owner's `.env` and `back/.local-mail` were not touched (listing hash identical before/after). Ports `:3000` / `:4000` were never used by tests (nothing was listening during this work).
- **Index plan for `alnajah_dev` (read-only preview, NOT executed — needs the owner's explicit approval):**

| Database | Collection (created by MongoDB with the index) | Index | Keys | Unique |
| --- | --- | --- | --- | --- |
| `alnajah_dev` | `studentProfiles` (absent) | `userId_1` | `{ userId: 1 }` | yes |
| `alnajah_dev` | `memberships` (absent) | `groupId_1_studentId_1` | `{ groupId: 1, studentId: 1 }` | yes |
| `alnajah_dev` | `memberships` | `groupId_1_status_1_requestedAt_-1__id_-1` | `{ groupId: 1, status: 1, requestedAt: -1, _id: -1 }` | no |
| `alnajah_dev` | `memberships` | `studentId_1_requestedAt_-1__id_-1` | `{ studentId: 1, requestedAt: -1, _id: -1 }` | no |

**Executed 2026-11-13 with the owner's explicit approval of these exact four indexes (S3-FINAL-CLOSURE-RESUME):** preflight again (target `alnajah_dev`, 4 missing, 0 conflicts) → `--execute --confirm-database alnajah_dev` → `Created:` the four, `After: 4 present`. Verified read-only: definitions and unique flags exactly as above (no other option); `studentProfiles` and `memberships` exist with **0 documents**; every other collection unchanged (document counts and index names identical; whole-database fingerprint `68ebd317d1c6d75d` before and after; users 1 admin + 2 approved teachers); no index dropped. The group capacity needs no index.

Preview (before execution): 0 present, 4 to create, 0 conflicts, no blockers. Command used: `npm run db:ensure-indexes -- --scope memberships --execute --confirm-database alnajah_dev`. Effects: two empty collections with their indexes; no document written; users, groups and auth indexes untouched. Rollback: the command never drops anything; removing an index or an empty collection would be a separate, manual operation. Until approved, student completion and join answer `503` in `alnajah_dev`; and with `STUDENT_REGISTRATION_ENABLED` unset (the owner's `.env` is not changed), student registration answers `403`.

## 8. Final verification run (after the last source and documentation change)

See the status document (`sprint3-implementation-status.md`, first row) for the commands and results of the final run.

## 9. Acceptance matrix

| ID | Criterion | Evidence | Result | Remaining |
| --- | --- | --- | --- | --- |
| F-01 | Teacher group APIs | groups tests, smoke 11/11 | PASS | — |
| F-02 | Teacher groups UI | Chromium 43/43 | PASS | — |
| F-03 | Adult student registration | §3, §5, §6 | PASS | gate off in `alnajah_dev` by default |
| F-04 | Student email verification | role-aware verify, student wording | PASS | real provider (OD-03) |
| F-05 | Student login | §3 full flow, §6 | PASS | — |
| F-06 | Optional phone | §3, §5 | PASS | — |
| F-07 | Membership requests | §3, §5, §6 | PASS | — |
| F-08 | Teacher approvals | §3–§6 | PASS | — |
| F-09 | Teacher rejections (optional reason) | §3–§6 | PASS | — |
| F-10 | Membership notifications | §3 (9 tests), §5, §6 outbox | PASS (local outbox) | internet delivery not possible without a provider |
| F-11 | Student membership listing | §3–§6 | PASS | — |
| F-12 | Student joining | §3–§6 | PASS | — |
| F-13 | Student leaving | §3–§6 | PASS | — |
| F-14 | Group ownership isolation | foreign 404 (API, UI) | PASS | — |
| F-15 | Student privacy (masked email, no phone to teachers, no code leak) | §3, §5, §6 | PASS | — |
| F-16 | Role authorization | access matrix §3, guards §6 | PASS | — |
| S-01 | Fail-closed registration gate | env tests, 3 boundaries | PASS | — |
| S-02 | Minor registration disabled at every API boundary | §3, §5, §6 | PASS | legal/guardian work (§10 plan) |
| S-03 | Group code rate limiting | unit + HTTP 429 | PASS | in memory only (P-04) |
| S-04 | No unauthorized group access | only approved membership counts; no content exists | PASS (for the rule) | content middleware: Sprint 4 |
| S-05 | No cross-teacher disclosure | §3, §5, §6 | PASS | — |
| S-06 | No student data leakage | allow-list mappers, SECRET regex checks | PASS | — |
| S-07 | Safe concurrency | §3 concurrency tests | PASS | — |
| S-08 | Secure sessions | unchanged Sprint 1 sessions; no session at registration | PASS | — |
| S-09 | Input validation | strict schemas, §3 | PASS | — |
| S-10 | Index readiness | 503 guard tested; CLI scope | PASS | dev indexes need approval (M-02) |
| M-01 | No automatic development account creation | dev fingerprint unchanged | PASS | — |
| M-02 | Real local flow in `alnajah_dev` | **OWNER-ATTESTED MANUAL TEST** (2026-11-14, §15) + agent read-only consistency check; not an automated test | **PASS** | — |
| F-17 | 200 approved students per group (S3-GROUP-CAPACITY-200) | §11 | PASS | — |
| T-01 | Reproducible E2E assets in the repository | `e2e/` (§12) | PASS (Sprint 3 suites) · PARTIAL (older suites not in the repository) | — |
| P-01 | Email provider | — | NOT APPLICABLE locally · **PRODUCTION BLOCKER** | OD-03 |
| P-02 | HTTPS / security headers | — | **PRODUCTION BLOCKER** | deployment work |
| P-03 | Admin MFA / recovery | — | **PRODUCTION BLOCKER** | Sprint 2 deferral |
| P-04 | Shared rate-limit store | — | **PRODUCTION BLOCKER** | OD-05 |
| P-05 | Production database readiness | — | NOT TESTED | — |
| P-06 | Legal review | — | **BLOCKED** | owner / counsel |
| P-07 | Minor safety architecture (guardian consent, age assurance, notices, retention, deletion) | plan §10 (documentation only) | **DEFERRED / BLOCKED** | not marked PASS by documentation |

## 11. S3-GROUP-CAPACITY-200 (2026-11-13)

Design and rules: contract §P.8. Evidence:

| Check | Result |
| --- | --- |
| `tests/group-capacity.test.ts` | **16/16**: 201st approval → `409 GROUP_CAPACITY_REACHED`, membership stays pending, no email; pending / rejected / removed do not count; 195 approved + 20 simultaneous approvals → exactly 5 succeed (200, never more); same membership approved 8× → one seat; per-group independence; leave and removal release the seat at once; approval update failure → seat compensated, retry fits; compensation failure → stale seat (stricter), reclaimed after the grace period; release failure after removal → reclaimed after the grace period while approved seats are kept; refreshed seat never reclaimed; injected race (refresh between reclaim read and pull) keeps the seat; teacher queue `capacity` = real approved count; seats never in any response; re-request then approval refused when full; groups without the field work |
| Mutation checks | no 200 bound; compensation freeing an approved seat; reclaim pull without the `reservedAt` condition; leave not releasing; no reservation; reclaim freeing approved seats — **all caught** |
| Defect found and fixed | Mongoose's cast of the reclaim `$pull` dropped the `reservedAt` clause (found by the race test); the reclaim now uses the native driver for that single update |
| Frontend | "الطلاب المقبولون: X من 200", progress bar, full notice, "قبول" disabled when full; `GROUP_CAPACITY_REACHED` Arabic text; unit tests |
| Schema / indexes | optional `groups.seats`; **no new index**; nothing changed in `alnajah_dev` |

## 12. S3-FINAL-CLOSURE (2026-11-13)

- **Index gate:** read-only preflight of `alnajah_dev` re-run: `studentProfiles` and `memberships` absent; the four indexes of §7 `MISSING`, 0 conflicts. **The owner did not authorize them**; nothing was executed.
- **Local gate:** with the owner's real `.env` (database and port overridden to `alnajah_test` / `4100`), `GET /auth/student/registration-status` → `enabled: false`; adult and minor `register` → `403 … disabled`; nothing written. To try it locally the owner adds `STUDENT_REGISTRATION_ENABLED=true` to `back/.env` (development only; it is refused with `NODE_ENV=production`; minors stay refused whatever the value).
- **Manual workflow M-02:** not executed — blocked by the declined index plan (completion and join would answer `503` in `alnajah_dev`). The owner-driven plan is ready (13 steps; tokens read with `npm run mail:outbox -- --latest`, never shown to the agent).
- **Reproducibility:** the two Sprint 3 suites are now repository assets under `e2e/` (README): paths derived from the repository, random password per run, `*_test`-only guard, a temporary API copy with its own outbox (the link to `node_modules` is unlinked, never deleted through), requests to `:3000` / `:4000` blocked, no dependency added. The older one-off suites (teacher registration 59, admin 80, teacher groups 43) are still outside the repository.

## 13. Final run after the last change (S3-GROUP-CAPACITY-200, 2026-11-13)

| Command | Result |
| --- | --- |
| Backend typecheck / build / `npm test` | ✅ / ✅ / **1410/1410** (42 files) |
| Frontend typecheck / lint / `npm test` / build | ✅ / ✅ / **134/134** / ✅ |
| `node e2e/student-membership.http.mjs` (repository) | **45/45** |
| `node e2e/student-membership.browser.mjs` (repository) | **58/58** |
| groups HTTP smoke / admin HTTP smoke (one-off scripts) | 11/11 / 14/14 |
| Chromium teacher groups / teacher registration / admin (one-off scripts) | 43/43 / 59/59 / 80/80 |
| `alnajah_dev` | read only; whole-database fingerprint `68ebd317d1c6d75d` unchanged; no `memberships` / `studentProfiles` |

## 14. M-02 — owner-driven manual verification (prepared, not executed by the agent)

Preconditions (owner): `STUDENT_REGISTRATION_ENABLED=true` and `MAIL_LOCAL_OUTBOX=true` in `back/.env`; restart `npm run dev` in `back/` and in `front/`. The agent writes nothing to `alnajah_dev` and never sees passwords, cookies or tokens.

| # | Owner action | Expected |
| --- | --- | --- |
| 1 | Log in as an approved teacher → "مجموعاتي" → create a test group | the group with an `XXXX-XXXX` code |
| 2 | Copy the code ("نسخ رمز الانضمام") | "تم نسخ الرمز" |
| 3 | In a private window: `/register/student` → "18 عامًا أو أكثر" → a new test email | `/register/student/check-email` |
| 4 | `npm run mail:outbox -- --latest` in `back/` (on your machine only) → open the link | "أكمل بيانات حساب الطالب" |
| 5 | Name, password, the code, tick the adult declaration → submit | "أُرسل طلب انضمامك إلى «…»، وهو الآن بانتظار موافقة المعلم." |
| 6 | Log in as the student → `/student` | the group under "طلبات قيد المراجعة" |
| 7 | As the teacher: group details → "إدارة الطلاب" | the request with name + masked email; "الطلاب المقبولون: 0 من 200" |
| 8 | "قبول" → "تأكيد القبول" | "تم قبول …"; "الطلاب المقبولون: 1 من 200" |
| 9 | As the student: refresh `/student` | the group under "مجموعاتي" |
| 10 | `npm run mail:outbox` | one `membership:approved` message, Arabic, the group name, no token |
| 11 | As the second teacher: open `/teacher/groups/students?id=<first group id>` | "لم يتم العثور على هذه المجموعة" |
| 12 | As the student: join another group's code without approval | pending only; no access to it |
| 13 | Check the 13–17 / under-13 choices on `/register/student` | explanation, no form |

Report back "M-02 passed" (or the step that differed). Afterwards remove `STUDENT_REGISTRATION_ENABLED` from `.env` if registration should be closed again.

## 15. Closure record (2026-11-14, S3-CLOSURE-AND-S4-PREPARATION)

**Owner authorization (explicit):** "I explicitly APPROVE closing Sprint 3 with the exact status: CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT — NOT PRODUCTION READY. I confirm that the owner-executed manual M-02 test passed successfully."

**M-02: PASSED — Evidence: OWNER-ATTESTED MANUAL TEST.** The owner ran it on `alnajah_dev` and reported: backend and frontend running; adult registration enabled locally; an approved teacher created a test group; an adult test student registered with a test email; email verification succeeded; the student entered the group code; the membership became pending; the teacher reviewed and approved it; the approved count changed from 0/200 to 1/200; the student saw the approved status; the Arabic acceptance email arrived; unauthorized group access was denied. The agent did not execute these steps and did not see any password, cookie, token or code.

**Read-only consistency check by the agent (aggregates only, nothing written):**

| Check | Result |
| --- | --- |
| Collections | `groups` 1, `memberships` 1, `studentProfiles` 1, `users` 4 (1 admin, 2 approved teachers, 1 approved student), `pendingRegistrations` 0 |
| Indexes | the four `--scope memberships` indexes present, `userId_1` and `groupId_1_studentId_1` unique; group and auth indexes unchanged |
| Membership | 1 `approved`; its `teacherId` equals the group owner |
| Capacity | the group: 1 approved, 1 seat, 0 approved memberships without a seat, ≤ 200 |
| Age record | the student has a profile: `adult` / `self_declared` |
| Local outbox | one `membership_decision:approved` message (counts only; no content read into the report) |

The owner-created test data is kept (not deleted). Note: `STUDENT_REGISTRATION_ENABLED=true` is still set in the owner's local `.env` (development only); the owner removes it when registration should be closed again.

**Tests at closure:** Backend 1410/1410 (42 files, includes `group-capacity.test.ts` 16/16 for concurrency and recovery); Frontend 208/208 on the current worktree (which also contains uncommitted UI redesign work, not part of this closure); last isolated E2E run: HTTP 45/45 + 11/11 + 14/14, Chromium 58/58 + 43/43 + 59/59 + 80/80 (§13).

**Deferred — not complete, production blockers:** minor registration; guardian consent verification; verified age assurance; legal / privacy review; production email provider; admin MFA; distributed rate limiting; production infrastructure. Minor registration stays closed at the API whatever the configuration.

## 10. Closure decision

Conditions 1–12 of the closure rules are met for the adult-only local scope (functional work implemented; isolated backend, frontend, HTTP and Chromium suites pass; no known critical defect within the enabled scope; minor registration closed at every API boundary; documentation matches the code; production and guardian blockers documented). Condition 13 (owner acceptance of the local deferrals: minor registration, safe defaults of §2) and condition 14 (development-database indexes, §7) need the owner. Therefore: **READY FOR ADULT-ONLY LOCAL CLOSURE, PENDING OWNER APPROVAL**.

**Update 2026-11-13:** still not closed — the owner declined the development indexes and the safe defaults for now, M-02 is BLOCKED, and the owner asked to postpone closure after adding the 200-student capacity (now IMPLEMENTED · TESTED, §11).

**Final (2026-11-14): CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT — NOT PRODUCTION READY.** Every closure condition is met for the adult-only local scope: indexes ready (§7), M-02 passed (owner-attested, §15), tests pass, the five safe defaults accepted, no known critical defect, minor registration disabled, documentation matches the code, owner authorization recorded (§15).

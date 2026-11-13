# Sprint 3 — Final verification (adult-only local development MVP)

_Date: 2026-11-13 · branch `development` · contract `contracts/sprint3-groups-membership-contract.md` v0.2 (§P binding) · plan `sprint3-student-implementation-plan.md`._

**Status: READY FOR ADULT-ONLY LOCAL CLOSURE, PENDING OWNER APPROVAL.** Minor registration: **DEFERRED / BLOCKED** (disabled at the API). Not production-ready (§9).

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

Deviations from the proposed contract, all documented in §P: `GET /auth/student/registration-status` added (so the UI follows the server gate); the student completion response carries `membershipStatus`; join returns `outcome`; the group-creation limiter now applies to `POST /teacher/groups` only (it previously counted every teacher POST, which would have charged membership decisions to the group budget).

## 2. Safe defaults chosen for undecided edge cases (owner may change them)

| Case | Default | Why |
| --- | --- | --- |
| Re-request after a student **left** | allowed after 24 h, back to `pending` (teacher approval required again) | never grants access by itself; mirrors OD-S3-05 |
| Group whose teacher is no longer `approved` | its code answers `INVALID_GROUP_CODE` (no new requests) | fail closed, no disclosure |
| Student account without a profile | cannot join (`409 STUDENT_PROFILE_MISSING`) | no age record → no access request |
| Notification to a student whose account is not `approved` | skipped (logged by ids) | no mail to a suspended account |
| Teacher view of approved students | masked email as for pending | data minimisation (OD-S3-04 extended) |
| Latest request decides the role of a pending email challenge | a teacher request after a student one (or vice versa) replaces the token and the role | same model as Sprint 1 resend |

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

Preview: 0 present, 4 to create, 0 conflicts, no blockers. Command after approval: `npm run db:ensure-indexes -- --scope memberships --execute --confirm-database alnajah_dev`. Effects: two empty collections with their indexes; no document written; users, groups and auth indexes untouched. Rollback: the command never drops anything; removing an index or an empty collection would be a separate, manual operation. Until approved, student completion and join answer `503` in `alnajah_dev`; and with `STUDENT_REGISTRATION_ENABLED` unset (the owner's `.env` is not changed), student registration answers `403`.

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
| M-02 | Real local flow in `alnajah_dev` | needs index approval + owner-set gate | **BLOCKED** (owner authorization) | §7 |
| P-01 | Email provider | — | NOT APPLICABLE locally · **PRODUCTION BLOCKER** | OD-03 |
| P-02 | HTTPS / security headers | — | **PRODUCTION BLOCKER** | deployment work |
| P-03 | Admin MFA / recovery | — | **PRODUCTION BLOCKER** | Sprint 2 deferral |
| P-04 | Shared rate-limit store | — | **PRODUCTION BLOCKER** | OD-05 |
| P-05 | Production database readiness | — | NOT TESTED | — |
| P-06 | Legal review | — | **BLOCKED** | owner / counsel |
| P-07 | Minor safety architecture (guardian consent, age assurance, notices, retention, deletion) | plan §10 (documentation only) | **DEFERRED / BLOCKED** | not marked PASS by documentation |

## 10. Closure decision

Conditions 1–12 of the closure rules are met for the adult-only local scope (functional work implemented; isolated backend, frontend, HTTP and Chromium suites pass; no known critical defect within the enabled scope; minor registration closed at every API boundary; documentation matches the code; production and guardian blockers documented). Condition 13 (owner acceptance of the local deferrals: minor registration, safe defaults of §2) and condition 14 (development-database indexes, §7) need the owner. Therefore: **READY FOR ADULT-ONLY LOCAL CLOSURE, PENDING OWNER APPROVAL**.

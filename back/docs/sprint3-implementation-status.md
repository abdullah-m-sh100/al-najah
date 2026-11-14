# Sprint 3 — implementation status

_Contract: `contracts/sprint3-groups-membership-contract.md` (v0.1) · branch `development` · Sprints 1 and 2 closed for local development._

| Pass | Summary |
| --- | --- |
| **Sprint 3 CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT (2026-11-14)** | Owner authorization recorded; **M-02 PASSED — OWNER-ATTESTED MANUAL TEST** (agent read-only check consistent: 1 group, 1 adult student, 1 approved membership holding a seat, approval email in the local outbox, four indexes present). Backend 1410/1410. **NOT PRODUCTION READY**: minor registration, guardian consent, age assurance, legal review, production email, admin MFA, distributed rate limiting and production infrastructure remain deferred. Details: `sprint3-final-verification.md` §15. |
| **S3-FINAL-CLOSURE-RESUME (2026-11-13)** | Owner authorized the four `--scope memberships` indexes → **created and verified in `alnajah_dev`** (empty collections, nothing else changed). Five safe defaults **accepted**. M-02 prepared (final verification §14), **awaiting the owner's manual run**. Sprint 3: **not closed yet**. |
| **S3-GROUP-CAPACITY-200 + S3-FINAL-CLOSURE (2026-11-13)** | **Not closed — READY FOR ADULT-ONLY LOCAL CLOSURE, PENDING OWNER APPROVAL.** New requirement: max 200 approved students per group (contract §P.8, G-D-10) — seats in the group document, compensation, stale-seat reclaim, "X من 200" in the teacher UI. Owner decisions (§P.9): development indexes **not authorized**, safe defaults **not accepted yet**, departure re-request policy recorded. M-02 **BLOCKED**. Reproducible E2E suites added under `e2e/`. Final run: see `sprint3-final-verification.md` §11–§13. `alnajah_dev` read only. |
| **Sprint 3 completion (2026-11-13)** | **READY FOR ADULT-ONLY LOCAL CLOSURE, PENDING OWNER APPROVAL.** Checkpoints `202ce73` (policies), `68e818a` (adult registration backend), `cf2d335` (memberships backend), `1d345e0` (decision emails), `ce17cf7` (registration UI), `492b4d2` (teacher students UI), `3a3d12b` (student dashboard), then `docs(sprint3): finalize local sprint verification`. Final run after the last change: Backend typecheck ✅, build ✅, **1394/1394**; Frontend typecheck ✅, lint ✅, **133/133**, build ✅. HTTP (compiled API): student/membership **44/44**, groups 11/11, admin 14/14. Chromium: student/membership **57/57**, groups 43/43, teacher registration 59/59, admin 80/80. `alnajah_dev` read only (fingerprint `68ebd317d1c6d75d` unchanged; no `memberships`/`studentProfiles`). Minor registration **DEFERRED / BLOCKED** (closed at the API). Details: `sprint3-final-verification.md`. |
| **Sprint 3 completion — Phase 0 (2026-11-13)** | Owner decisions **OD-S3-01 … 12 OWNER APPROVED**; binding design contract §P + `sprint3-student-implementation-plan.md` (adult-only local MVP, `STUDENT_REGISTRATION_ENABLED` default off, minor paths closed at the API, memberships model, limits, notifications, indexes). Legal review **PENDING**. Implementation: IMPLEMENTATION PENDING (phases 1–8). |
| **S3-UNIFIED-03 (2026-11-12)** | Checkpoints **`02b3400`** (`fix(db): isolate group index readiness checks`) and **`885ef2c`** (`feat(groups): implement teacher groups frontend`). **Student registration & membership architecture** written as a proposal (contract §O: lifecycle, membership model, code security, authorization, concurrency, privacy/minors options, endpoints, decision matrix OD-S3-01 … 12). **No student code.** Student implementation: **PENDING OWNER DECISION**. Backend 1331/1331, Frontend 113/113, Chromium 43/43, HTTP 11/11 + 14/14. `alnajah_dev` read only (groups: 0 documents, 2 indexes). The §O proposal is **not committed** (for owner review). |
| **S3-UNIFIED-02 (2026-11-12)** | Backend checkpoint **`e160a22`** (`feat(groups): implement teacher groups backend`). **Teacher groups UI** (`sprint3-frontend-teacher-groups.md`): `/teacher/groups`, `/teacher/groups/new`, `/teacher/groups/details?id=`, teacher nav and home actions. **Defect fixed:** the index planner applied the users-data inspection to every plan, so `--scope groups` was blocked once real users existed; it now runs only for plans containing `users` (auth scope unchanged). **Owner-approved:** the two group indexes created in `alnajah_dev` (empty `groups`, no document; users and auth indexes unchanged). Backend **1331/1331**, Frontend **113/113**, Chromium **43/43**, HTTP groups 11/11, admin 14/14. Committed in S3-UNIFIED-03: planner fix `02b3400` (`fix(db): isolate group index readiness checks`), frontend `feat(groups): implement teacher groups frontend`. |
| **S3-UNIFIED-01 (2026-11-12)** | **Teacher groups backend** (contract §A, §B, §G, §I, §J): `POST /api/v1/teacher/groups`, `GET /api/v1/teacher/groups`, `GET /api/v1/teacher/groups/:id`; secure 8-symbol invitation codes (40 bits, crypto, unique index, bounded retry on code collisions only); owner-scoped queries; per-teacher rate limits; index guard (`503` until `code_1` exists). Student identity, registration and membership: **contract only**. Backend **1330/1330** (+23), Frontend **98/98** (unchanged), groups HTTP smoke on the compiled API **11/11**, admin HTTP smoke 14/14. `alnajah_dev`: read only — no `groups` collection, no index created. Committed in S3-UNIFIED-02 as `feat(groups): implement teacher groups backend`. |

## 1. What exists

| Area | Files |
| --- | --- |
| Constants, code generator, indexes | `src/modules/groups/group.constants.ts`, `group-code.ts`, `group-indexes.ts` |
| Model | `src/modules/groups/models/group.model.ts` (`groups`; immutable `teacherId`, `code`, `schemaVersion`) |
| Validation, mapper | `groups.schemas.ts` (strict; plain text; bounded pagination), `group.mapper.ts` (allow-list; no `teacherId`) |
| Service | `teacher-groups.service.ts` (profile check, index guard, collision retry, owner-scoped list/details) |
| Routes | `teacher-groups.routes.ts` mounted at `/api/v1/teacher` (auth chain + per-teacher limits) |
| Wiring | `modules/index.ts`, `app.ts`, `middlewares/body-parsers.ts` (no-store, JSON-only, 16 kB), `middlewares/rate-limit.ts` (`createTeacherGroupRateLimiters`) |
| Index command | `maintenance/ensure-indexes.ts`: `--scope auth` (default, unchanged) \| `groups` \| `all` |
| Tests | `tests/teacher-groups.test.ts` (23), `tests/security.test.ts` (GET allow-list + 2, G-D-08) |

No dependency added. No Frontend change. Sprint 1/2 contracts untouched.

## 2. Decisions taken in this pass

- **G-D-04 index guard.** Discovered while auditing: outside tests nothing builds indexes, so the first group created in `alnajah_dev` would have created an unindexed `groups` collection and code uniqueness would no longer be enforced by MongoDB. Creation therefore answers `503 SERVICE_UNAVAILABLE` (nothing written) until `code_1` exists; the confirmation is cached per process. Reads are unaffected.
- **Exhaustion = 500** (no new error code): with 40 bits it means a broken generator, not bad luck; it is logged distinctly.
- **Profile required for creation** (`409 TEACHER_PROFILE_MISSING`), consistent with Sprint 1 invariant I-1 and the Sprint 2 code.
- **Group indexes separate from `AUTH_INDEXES`**, so `admin:create` readiness and the default `db:ensure-indexes` keep their exact scope.

## 3. Test evidence (`tests/teacher-groups.test.ts`, 23 tests, `alnajah_test`)

| Required case | Covered by |
| --- | --- |
| 1–5 create, code generated, format, uniqueness, ownership | create test; DB-level duplicate insert (`11000` on `code_1`); index plan `exists`; 2000 generated codes; uniform distribution over 4000 codes; source uses `node:crypto` and no `Math.random`/time/ObjectId |
| 6, 7, 29 injection, strict body | `teacherId`, `code`, `students`, `status`, `_id`, `role`, `ownerId`, array body → `400 unrecognized_key`, nothing written |
| 8–10 validation | 10 invalid cases (required, blank, short, long, control characters, wrong types); boundaries 80/500 accepted; HTML kept as text; tab collapsed; 20 kB body → 413 |
| 11–15 list, details, isolation | own groups only, newest first, exact pagination, 6 invalid queries; details; missing and foreign ids → identical `404`; malformed id → 400 |
| 16–20 access | anonymous 401; admin, student 403; pending 403 `ACCOUNT_NOT_APPROVED`; rejected/suspended 403 (fresh session each time); nothing written |
| 21–25 concurrency and failures | 25 concurrent creations → 25 distinct codes; forced collision → fresh code, one group; two requests drawing the same code → both succeed, distinct codes; exhaustion → 500, exactly 5 attempts, nothing new; network error and non-code duplicate → not retried, 500; list failure → 500 |
| guard | without `code_1` → `503`, no collection created, reads still fine |
| 26–28 regressions | `/auth/me` unchanged; teacher refused on `/admin`, admin allowed; no email sent |
| 30 privacy | no owner id / secret in responses; logs carry ids and counts, never names, descriptions or codes |
| module safety | no update/delete anywhere in the module (no code recycling or regeneration) |
| index command | `--scope groups` previews exactly the two group indexes; default scope unchanged; unknown scope refused |

Mutation checks (each made, run, reverted): retry every error as a collision → 1 failure; no owner filter on details → 1; no owner filter on list → 1; index guard removed → 1.

**HTTP smoke on the compiled API** (`dist/server.js`, `:4100`, `alnajah_test`, real logins): 11/11 — 401/403, create 201 with a valid code and `no-store`, injection 400, owner-only list, details, foreign 404, no secrets, owner in the database. **No browser test** (no UI yet).

## 4. Database safety

`alnajah_dev` read only: collections `pendingRegistrations`, `sessions`, `teacherProfiles`, `users` — **no `groups`**; 1 admin, 2 teachers, all `approved` (fingerprint `ac83f7a78de91f9d` before and after). No group inserted, no index created, no account touched. The owner-approved index step is described in the contract §J.

## 5. Next — S3-UNIFIED-02 (Teacher Groups Frontend Integration)

Requirements: contract §M. Prerequisite for using it on `alnajah_dev`: the owner-approved `db:ensure-indexes --scope groups` step (until then creation shows the `503` message). Open decisions before the student milestones: contract §N (OD-S3-01 … 10).

## 6. S3-UNIFIED-02 — frontend, planner fix, development indexes

- **Backend checkpoint:** `e160a22`.
- **Frontend:** `sprint3-frontend-teacher-groups.md` (routes, behaviour, accessibility, Chromium 43/43). Committed in S3-UNIFIED-03.
- **Planner defect (fixed; committed as `02b3400` in S3-UNIFIED-03):** `planIndexes` ran the Sprint 1 users-data inspection whenever `users` existed — designed for the first migration of an empty `users` — so with real accounts present (`SCHEMA_VERSION_PRESENT`, `LEGACY_DATA_PRESENT` findings) even `--scope groups` reported blockers and would have created nothing. The inspection now runs only when the plan includes `users` indexes; the auth plan is unchanged (test + mutation check in `tests/teacher-groups.test.ts`). `admin:create` is unaffected (it reads missing/conflicting indexes, not blockers).
- **Development indexes (owner-approved, executed once):** preview (2 missing, 0 conflicts, no blockers) → `npm run db:ensure-indexes -- --scope groups --execute --confirm-database alnajah_dev` → created `groups.code_1` (unique) and `groups.teacherId_1_createdAt_-1__id_-1`; MongoDB created the empty `groups` collection with them. After, read-only: `groups` 0 documents, indexes `_id_`, `code_1` (unique), `teacherId_1_createdAt_-1__id_-1`; users fingerprint `ac83f7a78de91f9d` unchanged; auth plan 10/10 present; no index dropped. No group was created.
- **Live local group creation:** possible from the owner's UI (the running API sees the index on its next attempt); not performed by the agent.

## 7. S3-UNIFIED-03 — checkpoints and student architecture

- **Commits:** `02b3400` (planner fix + regression test), `885ef2c` (teacher groups frontend + Sprint 3 docs).
- **Proposal:** contract §O (was PROPOSED; decided by the owner on 2026-11-13 — binding design §P). Nothing implemented in S3-UNIFIED-03.

### Dependency map for the student milestones

| Step | Needs | Delivers |
| --- | --- | --- |
| Owner Decision Gate | — | decisions OD-S3-01 … 12 — **OWNER APPROVED 2026-11-13** |
| S3-UNIFIED-04 Student registration backend | OD-S3-01, -02, -03, -11 | `pendingRegistrations.role` += student, student completion with group code, pending membership, `memberships` model + indexes (test DB) |
| S3-UNIFIED-05 Membership decisions backend | -04, -05, -07, -09, -12 | teacher queue, approve/reject/remove, student join/leave, rate limits |
| S3-UNIFIED-06 Student and teacher membership UI | 04, 05 | registration with code, student groups, teacher requests screens |
| Development indexes for `memberships` | owner approval | `db:ensure-indexes --scope` extension, executed only after approval |
| Notifications | -08, OD-03 for production | membership decision emails (local outbox in development) |
| Group content (Sprint 4) | approved memberships | lessons, files, quizzes — out of Sprint 3 |

## 8. Sprint 3 completion — adult-only local MVP (2026-11-13)

- **Scope delivered:** contract §P / plan §2–§9 — gate, age policy, adult registration with recovery, `studentProfiles`, `memberships`, student and teacher APIs and screens, decision emails. Evidence and acceptance matrix: `sprint3-final-verification.md`.
- **Not delivered (by decision):** minor registration and guardian consent (DEFERRED / BLOCKED), group content (Sprint 4), archive/regeneration (OD-S3-06).
- **Pending the owner:** (1) the four `--scope memberships` indexes in `alnajah_dev` (exact plan: final verification §7); (2) `STUDENT_REGISTRATION_ENABLED=true` in the owner's own `.env` if local student registration should be tried by hand; (3) acceptance of the local deferrals and safe defaults (final verification §2).

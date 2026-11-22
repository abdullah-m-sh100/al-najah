# Sprint 5 — Online Quizzes & Automatic Grading: implementation status

| | |
| --- | --- |
| **Contract** | `docs/contracts/sprint5-quizzes-contract.md` v1.0 (owner decisions Q-1…Q-14, 2026-11-21) |
| **Status** | `IMPLEMENTATION COMMITTED — FINAL ACCEPTANCE DEFERRED` (G-COMMIT approved 2026-11-22; see §6 for the verification evidence) |
| **Gates** | G-CODE and G-COMMIT only. No index, migration or data was created on `alnajah_dev` (a separate G-IDX is required). No manual acceptance was performed (G-ACC and G-CLOSE not executed). **Not production ready.** |
| **Baseline** | branch `development`, HEAD `e68aef5`, clean tree at the start |

## 1. What exists

| Layer | Files |
| --- | --- |
| Contract | `back/docs/contracts/sprint5-quizzes-contract.md` (includes the Q-12 decision record) |
| Backend module `back/src/modules/quizzes/` | `quiz.constants.ts`, `quiz-indexes.ts`, `models/quiz.model.ts`, `models/quiz-attempt.model.ts`, `quiz-rules.ts` (grading, percent, deadline, availability, release — pure), `quiz.schemas.ts`, `quiz.errors.ts`, `quiz.mapper.ts`, `quiz-access.ts` (ownership, membership, index guard, Q-12 check), `quiz-attempts.ts` (lazy finalisation), `teacher-quiz.service.ts`, `student-quiz.service.ts`, `quiz.routes.ts`, `quiz.module.ts` |
| Wiring (modified) | `src/modules/index.ts` (module + routers), `src/app.ts` (`quizzes` option), `src/maintenance/ensure-indexes.ts` (`--scope quizzes`) |
| Frontend `front/src/features/quizzes/` | `types.ts`, `quizzes.ts` (pure rules), `copy.ts`, `api.ts`, `components/` (`use-load`, `quiz-ui`, `quiz-editor`, `quiz-form-views`, `teacher-quizzes-view`, `teacher-quiz-results-view`, `student-quizzes-view`, `student-quiz-view`, `student-quiz-take-view`, `student-quiz-result-view`), eight static route pages under `src/app/{teacher,student}/…` |
| Frontend (modified) | error codes + Arabic messages (`auth/types.ts`, `auth/messages.ts`, `lib/api-client.ts`), shells (`teacher-shell.ts`, `student-shell.ts`), entry links (`group-details-view.tsx`, `student-dashboard.tsx`) |
| Tests | backend `quiz-rules`, `quizzes`, `quiz-indexes`; frontend `quizzes`; `e2e/quizzes.http.mjs`; four existing tests adjusted for new facts (see §5) |

## 2. Collections and indexes

`quizzes` (embedded questions ≤ 50, `revision`, `lockedAt`) and `quizAttempts` (one per quiz and student).

| Collection | Index | Notes |
| --- | --- | --- |
| `quizzes` | `groupId_1_status_1__id_-1` | group lists |
| `quizAttempts` | `quizId_1_studentId_1` **unique** | one attempt per student: the authority |
| `quizAttempts` | `quizId_1__id_1` | the teacher's list |

**All three need a separate G-IDX before live use on `alnajah_dev`** (`npm run db:ensure-indexes -- --scope quizzes --execute --confirm-database alnajah_dev`, after owner approval). Until then quiz creation and the start of an attempt answer `503 SERVICE_UNAVAILABLE` there (reads and empty lists work).

## 3. Endpoints

Teacher (`/api/v1/teacher`): `GET/POST groups/:id/quizzes`, `GET quizzes/:id`, `POST quizzes/:id/update`, `POST quizzes/:id/publish`, `GET quizzes/:id/attempts`, `GET quizzes/:id/attempts/:attemptId`. Student (`/api/v1/student/quizzes`, own router mounted before the Sprint 3 student router): `GET /?groupId=`, `GET /:id`, `POST /:id/start`, `GET /:id/attempt`, `POST /:id/attempt/answers`, `POST /:id/attempt/submit`, `GET /:id/result`. No administrator route exists.

## 4. Consistency model and known limitations

- No transactions are assumed. Every state change is ONE conditional update (`status`, `revision`, `lockedAt`, deadline in the filter). Lock-then-insert on the first start may leave a **locked quiz without an attempt** if the insert fails (conservative).
- Lazy finalisation: an expired attempt that nobody reads stays `in_progress` in storage until the next read; every reader finalises first. The effective cutoff is `deadlineAt`, never the moment of finalisation.
- Per-process, in-memory rate limiters (as in every earlier sprint). No quota of quizzes per group. No unpublish/delete/clone/retake/notifications (no approved rule). Q-12: no `workspaceId`; the workspace check runs at quiz creation only (owner-acknowledged 2026-11-22), so existing quizzes stay accessible if a group later receives a workspace — a **P3 dependency** (classification and migration need their own authorization).
- Not covered by owner decisions and therefore listed, not invented: contract §19.

## 5. Existing tests that had to change (and why)

- `front/tests/messages.test.ts`: the catalogue count is now 52 (ten new error codes, each with an Arabic message).
- `front/tests/student-dashboard.test.ts` ("no fake data"): the guard forbids the words اختبار/درجة… on the student dashboard copy. Sprint 5 adds four REAL page titles to the student shell («اختبارات المجموعة», «الاختبار», «حل الاختبار», «نتيجة الاختبار»); only those four entries are set aside, every other string stays under the same regex.
- `back/tests/audit-service.test.ts`: the message of an unknown `--scope` now lists `quizzes` among the valid scopes.
- `back/tests/security.test.ts` (AC-CSRF-09): the GET allow-list gains the eight read-only quiz routes (four teacher, four student), as the earlier sprints did for their read routes.

## 6. Verification

Recorded in the final report of the delivery (commands, counts and exit codes), not repeated here to avoid stale numbers.

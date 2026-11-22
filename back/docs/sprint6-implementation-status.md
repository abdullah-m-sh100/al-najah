# Sprint 6 — Assignments, Submissions & Private Educational Q&A: implementation status

| | |
| --- | --- |
| **Contract** | `docs/contracts/sprint6-assignments-discussions-contract.md` (owner decisions S6-01…S6-24, S6-22b included, S6-23 overridden: the landing page is not changed) |
| **Status** | `SPRINT 6 — IMPLEMENTATION COMPLETE — PENDING G-COMMIT AND FINAL ACCEPTANCE` |
| **Gates** | G-CODE only. Nothing is committed. No index, migration or data was created on `alnajah_dev` (a separate G-IDX is required for six indexes). No manual acceptance was performed (G-ACC and G-CLOSE not executed). **Not production ready.** |
| **Baseline** | branch `development`, HEAD `e2ffe86` (Sprint 5 committed), Sprint 4.5 G-ACC still paused |

## 1. What exists

| Layer | Files |
| --- | --- |
| Contract | `back/docs/contracts/sprint6-assignments-discussions-contract.md` (includes the independent Workspace decision record §3 and the Sprint 3 §L exception record §4) |
| Backend `back/src/modules/assignments/` | `assignment.constants.ts`, `assignment-indexes.ts`, `models/{assignment,submission}.model.ts`, `assignment-rules.ts` (pure: closure, modes, score, percent), `assignment.schemas.ts`, `assignment.errors.ts`, `assignment.mapper.ts`, `assignment-access.ts` (ownership, membership, index guard, Workspace check), `submission-storage.ts` (dedicated storage + isolation assertion), `teacher-assignment.service.ts`, `student-assignment.service.ts`, `submission-writes.ts`, `submission-upload.service.ts`, `assignment.routes.ts`, `assignment.module.ts` |
| Backend `back/src/modules/qa/` | `qa.constants.ts`, `qa-indexes.ts`, `models/{qa-thread,qa-post}.model.ts`, `qa.schemas.ts`, `qa.errors.ts`, `qa.mapper.ts`, `qa-core.ts`, `qa-access.ts`, `student-qa.service.ts`, `teacher-qa.service.ts`, `qa.routes.ts`, `qa.module.ts` |
| Wiring (modified) | `src/modules/index.ts`, `src/app.ts` (`assignments`, `qa` options; the submission upload mount), `src/middlewares/body-parsers.ts`, `src/maintenance/ensure-indexes.ts` (`--scope assignments`, `--scope qa`), `src/config/env.ts` + `.env.example` (`SUBMISSION_STORAGE_DIR`), `vitest.config.ts` |
| Frontend `front/src/features/assignments/` | `types.ts`, `assignments.ts` (pure rules), `copy.ts`, `api.ts` (incl. XHR upload with progress), `components/` (`assignment-ui`, `teacher-assignments-view`, `assignment-form-views`, `teacher-assignment-results-view`, `student-assignments-view`, `student-assignment-view`) |
| Frontend `front/src/features/qa/` | `types.ts`, `qa.ts` (pure rules), `copy.ts`, `api.ts`, `components/` (`thread-panel`, `thread-views`, `qa-list-views`) |
| Frontend routes | ten static pages under `src/app/{teacher,student}/…` (teacher: assignments, new, edit, results, Q&A, thread; student: assignments, assignment, Q&A, thread) |
| Frontend (modified) | error codes + Arabic messages (`auth/types.ts`, `auth/messages.ts`, `lib/api-client.ts`), shells (`teacher-shell.ts`, `student-shell.ts`), entry links (`group-details-view.tsx`, `student-dashboard.tsx`). **The landing page is untouched.** |
| Tests | backend `assignment-rules` (25, incl. the cross-package error-code parity), `assignments` (45), `qa` (25), `assignment-indexes` (5) — 100 focused backend tests in total; frontend `assignments`, `qa`; `e2e/assignments.http.mjs` (76 checks); existing guard tests adjusted (see §5) |

## 2. Collections and indexes

`assignments`, `assignmentSubmissions`, `qaThreads`, `qaPosts`. None carries a `workspaceId`.

| Collection | Index | Notes |
| --- | --- | --- |
| `assignments` | `groupId_1_status_1__id_-1` | group lists |
| `assignmentSubmissions` | `assignmentId_1_studentId_1` **unique** | one submission per student: the authority |
| `assignmentSubmissions` | `assignmentId_1__id_1` | the teacher's list |
| `qaThreads` | `groupId_1_lastPostAt_-1__id_-1` | the teacher's inbox |
| `qaThreads` | `groupId_1_studentId_1_lastPostAt_-1__id_-1` | the student's own threads |
| `qaPosts` | `threadId_1__id_1` | posts of a thread |

**All six need a separate G-IDX before live use on `alnajah_dev`** (`db:ensure-indexes --scope assignments|qa --execute --confirm-database alnajah_dev`, after owner approval). Until then assignment, submission and Q&A writes answer `503 SERVICE_UNAVAILABLE` there (reads and empty lists work).

## 3. Endpoints

Teacher (`/api/v1/teacher`): `GET/POST groups/:id/assignments`, `GET assignments/:id`, `POST assignments/:id/update`, `POST assignments/:id/publish`, `GET assignments/:id/submissions`, `GET assignments/:id/submissions/:submissionId` (+ `/file`), `POST assignments/:id/submissions/:submissionId/grade`; `GET/POST groups/:id/qa/threads`, `GET qa/threads/:id`, `POST qa/threads/:id/posts`, `POST qa/threads/:id/delete`, `POST qa/posts/:id/update`, `POST qa/posts/:id/delete`. Student (own routers mounted before the Sprint 3 student router): `/api/v1/student/assignments` (`GET /?groupId=`, `GET /:id`, `POST /:id/submission`, `GET /:id/submission/file`) and `/api/v1/student/qa` (`GET /threads?groupId=`, `POST /threads`, `GET /threads/:id`, `POST /threads/:id/posts`, `POST /threads/:id/delete`, `POST /posts/:id/update`, `POST /posts/:id/delete`). The PDF is a raw upload: `POST /api/v1/submission-uploads/assignments/:id/pdf?revision=&filename=`. No administrator route exists.

## 4. Consistency model and known limitations

- No transactions are assumed. Every state change is ONE conditional update (`status`, `revision`, `gradeRevision`, `lockedAt` in the filter); the unique index is the authority for one submission per student. Lock-then-insert on the first submission may leave a **locked assignment without a submission** if the insert fails (conservative).
- The deadline is checked immediately before the write and re-read after an upload; a submission that races the deadline by milliseconds is decided by the server clock at that check (documented gap, no client time is trusted).
- Storage is local and private, **separate from the lesson storage** (`SUBMISSION_STORAGE_DIR`; the API refuses to start if the two roots are equal or one is inside the other's `tmp`/`pdf`). `content:cleanup` reads only the lesson root and a test proves a submission survives it. A replaced (superseded) PDF is kept; only a never-committed new file is removed after a failed commit. There is no antivirus, no quota, no retention policy and no deletion of committed submissions.
- Grades: manual, an integer `0…maxScore`; one current grade with `gradeRevision` (no history); visible to that student immediately. A regrade needs the grade revision the teacher read.
- Q&A: per-process, in-memory limit of 20 new posts per hour per student (as every earlier limiter). Deleting erases the text (`body`/`title` become `null`) and leaves a tombstone; nothing else about the deleted text is kept (moderation evidence is not retained — §18 of the contract). `lastPostAt` is advanced with `$max` (best effort) and post counts are computed per listed page.
- No notifications and no e-mail (S6-24). Workspace: the check runs at creation and fails closed with dedicated codes (`ASSIGNMENT_WORKSPACE_UNSUPPORTED`, `QA_WORKSPACE_UNSUPPORTED`); records already created stay accessible if a group later receives a workspace — a **P3 dependency** (its own authorization).
- **Landing page (S6-23):** untouched and still lists «الاختبارات» and «الواجبات» as «قريبًا». A content review is deferred to the activation phase.

## 5. Existing tests that had to change (and why)

- `front/tests/messages.test.ts`: the catalogue count is now 67 (fifteen new error codes, each with an Arabic message).
- `front/tests/student-dashboard.test.ts` ("no fake data"): the guard forbids the word واجب on the student dashboard copy. Sprint 6 adds two REAL page titles to the student shell («واجبات المجموعة», «الواجب»); only those two entries are set aside (next to Sprint 5's four), every other string stays under the same regex.
- `back/tests/audit-service.test.ts`: the message of an unknown `--scope` now lists `assignments` and `qa`.
- `back/tests/security.test.ts` (AC-CSRF-09): the GET allow-list gains the twelve read-only Sprint 6 routes (seven teacher, five student).
- `back/tests/helpers/student-fixtures.ts`, `back/vitest.config.ts`: Sprint 6 module stand-ins and a temporary submission storage that is never inside the lesson storage.

## 6. Verification

Recorded in the final report of the delivery (commands, counts and exit codes), not repeated here to avoid stale numbers.

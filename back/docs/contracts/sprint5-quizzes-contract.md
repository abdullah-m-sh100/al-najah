# Sprint 5 — Online Quizzes & Automatic Grading Contract

| | |
| --- | --- |
| **Version** | 1.0 (2026-11-21) — written from the owner decisions of `S5-CONTRACT-AND-FULL-IMPLEMENTATION` |
| **Builds on** | Sprint 1 Auth v0.4, Sprint 2 Teacher Approval v1.0, Sprint 3 Groups & Membership v0.2, Sprint 4 Content v1.0, Sprint 4.5 P2 (account suspension) — **none of them edited** |
| **Status** | Authoring record + implementation contract. Implementation is G-CODE only: **not committed, indexes not created on `alnajah_dev`, not accepted** |
| **Owner decisions** | Q-1 … Q-14 **approved by the owner on 2026-11-21** (recommended defaults, with the Q-12 exception and the clarifications of §2) |
| **Source of "no earlier contract"** | Sprint 4 §1 *excluded* quizzes; Sprint 3 §G only says quizzes belong to one group and are created by its owner; Sprint 4.5 `09 §9` sets future-data rules (see §3). No Sprint 5 text existed before this file |

Decisions are numbered **Q-nn** (owner) and **S5-nn** (derived rules that follow directly from them).

## 1. Scope

| Implemented | Excluded (not built, not promised) |
| --- | --- |
| Group-based quizzes: create, list, read, edit (until locked), publish | Retakes, several attempts, highest/latest/first policies |
| Two question types: single-answer MCQ and true/false | Multiple answers, short answer, essays, files, question banks |
| Optional availability window and optional attempt duration | Shuffling, per-student time extensions, scheduled/background jobs |
| One attempt per student, server-side autosave, resume, final submit | Manual grading, grade adjustment, teacher feedback, comments |
| Lazy timeout finalisation, automatic grading, two result-release modes | Letter grades, weights, negative marking, partial credit, curves |
| Teacher participation / attempts / per-question review | Cancel, unpublish, delete, clone, archive of quizzes (**no rule approved**) |
| Student list, quiz-taking, result with answer review | Administrator access to individual results; analytics; exports; notifications |
| Index definitions + `db:ensure-indexes --scope quizzes` | Index creation / migration / backfill on `alnajah_dev`; Workspaces (P3) |

## 2. Approved decisions (verbatim substance)

| ID | Decision |
| --- | --- |
| Q-1 | Exactly two question types: `mcq` (single answer, 2–6 options) and `true_false`. Exactly one correct answer each. |
| Q-2 | Automatic grading only; no manual grading or adjustment; the client never sends a score. |
| Q-3/Q-4 | **One attempt per student per quiz.** No retakes. A second attempt after submission or expiry is refused. Uniqueness is a unique index plus atomic operations. |
| Q-5 | Optional `durationMinutes`. The server computes the deadline from `startedAt`; the client timer is informational. On expiry the latest **saved** answers are persisted and graded by **lazy finalisation** on the next relevant request. No background worker. Effective deadline = the earlier of `startedAt + duration` and `closesAt`; none if neither applies. Finalisation is idempotent and concurrency-safe. Lazy finalisation may run after the deadline; the effective **cutoff** is the deadline (§8). |
| Q-6 | Optional `opensAt` / `closesAt`, valid UTC instants; `opensAt < closesAt`; no start outside the window. |
| Q-7 | `resultRelease`: `immediate` (after finalisation) or `after_close` (valid only with `closesAt`). Correct answers and question-level review appear only with the released result. Teachers see results of their own quizzes. Administrators never receive individual results. |
| Q-8 | Points per question: integer 1–100, default 1. No negative marking; unanswered = 0; no weights. Earned and maximum points are stored as integers; the percentage is computed on the server and rounded **half up** to a whole number with integer arithmetic. |
| Q-9 | Content is editable until the **first attempt is created**; from then on questions, correct answers, points (and, conservatively, every setting) are frozen. No cancel/delete/clone. |
| Q-10 | No shuffling: questions and options keep their stored order. |
| Q-11 | Server-side autosave (idempotent, `revision`-guarded), resume of the same attempt while eligible, submit is final, no change after finalisation. |
| Q-12 | **Limited Sprint 5 exception to `09 §9`** — see §3. |
| Q-13 | No administrator access to individual attempts, answers or grades. |
| Q-14 | Index definitions and maintenance integration live in source; indexes are created and tested on `alnajah_test` only; `alnajah_dev` needs a separate **G-IDX**. |

Derived rules:

- **S5-01** Publishing is one-way (`draft → published`). Editing is allowed while `lockedAt` is `null` (draft or published-and-untouched).
- **S5-02** A quiz needs at least one question to be published.
- **S5-03** Teachers see a finalised attempt's answers at once, regardless of the release mode (they own the quiz); in-progress attempts expose no answers.
- **S5-04** A student's access to the quiz, the attempt **and the result** requires an `approved` membership of the quiz's group and a still-approved group owner (the Sprint 4 student rule). Leaving or removal closes access; the stored data is kept.

## 3. Q-12 — Decision record: Workspace compatibility exception

**The conflict.** The frozen document `docs/sprint4.5/09-SECURITY-AND-PRIVACY.md §9` says every future exam/results dataset carries a mandatory, immutable `workspaceId` and indexes start with it. The Subject Workspaces of P3 are **not implemented** and `WORKSPACES_ENABLED` is off: no Workspace model, collection or service exists in the code (verified: the only references to `workspaceId` are a read-only optional field on `groups` read by the admin directory, and audit constants). A quiz therefore cannot satisfy §9 literally.

**The owner-approved exception (2026-11-21).** Sprint 5 may ship Group-based quizzes **without** `workspaceId`, under these limits:

1. A quiz belongs to an existing group that the creating teacher owns; ownership and `approved` membership stay mandatory.
2. `workspaceId` is **absent** on a quiz and on an attempt while the group has no approved Workspace association. The field is not declared in the schemas, so no fake or null placeholder is written.
3. If a group document **already carries** a `workspaceId`, the code cannot validate that association (no Workspace model exists). It therefore **fails closed**: creating a quiz in such a group answers `409 QUIZ_WORKSPACE_UNSUPPORTED` until P3 defines the rules. (Verified by test.)
4. Nothing generates Workspace ids, creates or activates Workspaces, or touches `WORKSPACES_ENABLED`.
5. Group and membership authorization is not weakened.
6. Legacy quiz records are **not** backfilled; P3 classification and the migration need their own authorization.

**What this is not.** It is not P3 and does not authorize any P3 behaviour. It does not claim unconditional compliance with `09 §9`: the points of `§9` that Sprint 5 **does** keep are 1 (`teacherId`, `groupId` immutable), 2 (ownership-based permissions), 5 (results private to the student; not shown to administrators or other teachers) and 6 (no cross-workspace aggregation: every query is by `groupId`/`quizId`). Points 3 (workspace-first indexes) and 4 (dependency registry) are **deferred**: indexes start with `groupId`/`quizId`.

**Future compatibility.** P3 will have to (a) classify groups, (b) decide how existing quizzes inherit `workspaceId` (a backfill under G-IDX/migration authorization, not automatic), (c) register `quizzes` and `quizAttempts` in the Workspace dependency registry (06 §9.3) and (d) re-index. Quizzes created before P3 are identifiable by the missing `workspaceId`.

**Owner acknowledgement (2026-11-22, `S5-G-COMMIT-EXECUTION`).** The owner explicitly accepted the fail-closed interpretation of rule 3: the check runs **when a quiz is created**. A quiz that already exists stays readable and playable if its group later receives a workspace association; nothing in Sprint 5 re-checks it. This is a **P3 dependency** that needs its own authorization (classification, migration, dependency registry). The acknowledgement does not authorize P3, any migration, or the activation of Workspaces.

No frozen P0/P2 document was edited.

## 4. Roles and permissions

| Actor | Allowed | Otherwise |
| --- | --- | --- |
| Approved teacher | everything in §10 for quizzes of **groups they own** (`teacherId` of the stored group/quiz = session user) | `404 NOT_FOUND`, identical to missing |
| Approved student | quiz list/detail/attempt/result of groups where their membership is `approved` and whose owner is approved; only their own attempt | `404` (other group, draft, pending/rejected/removed/left membership, another student's attempt) |
| Administrator, pending/rejected/suspended teacher or student, wrong role | — | `403` by the Sprint 1 chain (`FORBIDDEN`, `ACCOUNT_NOT_APPROVED`, …); suspended accounts have no valid session (P2) |
| Anonymous | nothing | `401` |

The student of every query is `req.auth.user._id`; no request field chooses a student, teacher, group, score, time or status.

## 5. Quiz lifecycle — `quizzes`

`status`: `draft` → `published`. `lockedAt` is set (once, `null → date`) by the first attempt start and never cleared. `revision` (starts 1, +1 on every change) is the optimistic-concurrency counter.

| Field | Rule |
| --- | --- |
| `groupId`, `teacherId` | immutable; `teacherId` is copied from the stored group |
| `title` | plain text, trimmed, whitespace collapsed, 3–120 characters, no control/bidi-override characters |
| `description` | optional instructions, plain text ≤ 3000, CR/LF → LF, `null` when blank |
| `questions` | embedded, ordered, **0–50** (≥ 1 to publish); see §6 |
| `totalPoints` | derived on every write: the integer sum of the questions' points |
| `opensAt`, `closesAt` | `null` or an ISO-8601 UTC instant (`…Z`); `opensAt < closesAt` when both |
| `durationMinutes` | `null` or an integer **1–600** (a validation bound, not a product policy) |
| `resultRelease` | `immediate` (default) or `after_close` (requires `closesAt`) |
| `status`, `publishedAt`, `lockedAt`, `revision`, `createdAt`, `updatedAt`, `schemaVersion` | system fields |

Availability (computed against the server clock, never stored): `scheduled` (before `opensAt`), `open`, `closed` (at or after `closesAt`; `closesAt` itself is closed). A quiz without a window is always `open` once published. There is no cap on quizzes per group (paginated lists, §10); this is an open limitation.

**Edit** is one conditional update `{ _id, teacherId, lockedAt: null, revision }` that replaces title, description, settings and the **whole** question set. A stale revision is `409 QUIZ_REVISION_CONFLICT`; a locked quiz `409 QUIZ_LOCKED`.

**Lock race.** The first attempt start first claims `lockedAt` with `updateOne({ _id, status: "published", lockedAt: null }, { $set: { lockedAt } })` (idempotent), **then** inserts the attempt. An edit and a start are both single-document atomic operations on the quiz: either the edit wins (the start then reads the new content) or the lock wins (the edit is refused). A failed insert after the lock leaves a locked quiz without an attempt (conservative, documented).

## 6. Questions

```
question = {
  id: ObjectId (server-assigned),
  type: "mcq" | "true_false",
  text: 1–1000 chars, plain text, LF allowed,
  options: [{ id: ObjectId (server-assigned), text: 1–300 chars single line }],   // mcq: 2–6; true_false: exactly two, stored with the fixed English identifiers `true` / `false` (the Frontend shows «صحيح» / «خطأ»; the backend source holds no Arabic outside the mail module, AC-LANG-05)
  correctOptionId: ObjectId (one of the options),
  points: integer 1–100 (default 1)
}
```

Input (teacher): `{ type: "mcq", text, options: [{ text }, …], correctIndex, points? }` or `{ type: "true_false", text, correct: boolean, points? }`. The server assigns every id; ids are regenerated on every edit (allowed only before the lock). Strict objects: unknown keys (`id`, `correctOptionId`, …) are `unrecognized_key`.

The student DTO never contains `correctOptionId`, `correctIndex` or anything derived from the key before release (§11).

## 7. Attempts — `quizAttempts`

One document per (quiz, student): `quizId`, `groupId`, `teacherId`, `studentId` (immutable), `status` (`in_progress` | `submitted`), `startedAt`, `deadlineAt` (`null` when no limit), `answers` (≤ 50 `{ questionId, optionId }`, only answered questions), `revision` (starts 1, +1 per saved change), `submittedAt`, `finalizedBy` (`student` | `deadline`), `earnedPoints`, `maxPoints`, `percent` (all `null` until finalised), `schemaVersion`, timestamps. **Unique index `(quizId, studentId)`**: a concurrent second start fails on the index and is answered with the existing attempt.

`deadlineAt = min(startedAt + duration, closesAt)` over the values that exist, fixed at start. A start needs: published quiz, availability `open`, approved membership/owner (§4). If an attempt already exists: `in_progress` and not past its deadline → `200` (resume, **never** a new attempt); otherwise → `409 ATTEMPT_FINALIZED` (after lazy finalisation).

## 8. Autosave, submit, timeout, concurrency

All three changes are single conditional updates on the attempt:

- **Autosave** `answers`: filter `{ _id, studentId, status: "in_progress", revision, deadline not passed }` (`deadlineAt: null` or `> now`), set the **whole** answer set and `$inc revision`. A stale `revision` → re-read: if the stored answers equal the submitted ones the request **is the retry of a saved write → `200`** (idempotent); otherwise `409 ATTEMPT_REVISION_CONFLICT` with the current `revision` (an older request never overwrites a newer save). Validation: each `questionId` belongs to the quiz, each `optionId` to that question, no question twice; a question may be omitted (= unanswered).
- **Submit** `{ revision, answers }`: the same filter, sets the answers and, in the same update, `status: "submitted"`, `submittedAt`, `finalizedBy: "student"` and the grade computed from **these** answers server-side. Two parallel submits: one wins, the other gets `409 ATTEMPT_FINALIZED`.
- **Lazy finalisation**: every request that reads an `in_progress` attempt past its `deadlineAt` first finalises it (`finalizedBy: "deadline"`, `submittedAt = deadlineAt`, grade of the **saved** answers) with a conditional update on `{ status: "in_progress", revision }` (retried on a revision miss). Finalisation can happen after the deadline; **the answers that count are those saved before the deadline**, because every write filter excludes a passed deadline. A save or submit that arrives past the deadline gets `409 ATTEMPT_EXPIRED` after finalisation.
- **Finalised attempts are immutable**: no code path updates an attempt whose `status` is not `in_progress`.

MongoDB transactions are **not** assumed (standalone server). The only cross-document step is lock-then-insert (§5); the unique index is the authority for one attempt per student. Remaining limitation: a finalisation is triggered by a request, so an attempt nobody reads stays `in_progress` (with an expired deadline) in storage until the next read; every reader (student, teacher list/detail, release) finalises before it shows anything.

## 9. Grading

For each question the student's `optionId` equals `correctOptionId` ⇒ the question's `points`, else 0 (unanswered 0). `earnedPoints` = sum, `maxPoints` = `totalPoints` (≥ 1 because a published quiz has questions). `percent = floor((earned × 200 + max) / (2 × max))` — integers only, half up (e.g. 1/8 → 12.5 → 13). The grade is computed on the server from stored data only.

## 10. API (existing conventions: `/api/v1`, envelope `{ success, data, message }`, state changes `POST`, id params 24-hex, strict bodies)

Teacher (on the existing `/teacher` router: `requireAuth → requireRole("teacher") → requireApproved`, read budget 120/min; Sprint 5 writes 120/min):

| Method & path | Purpose |
| --- | --- |
| `GET /teacher/groups/:id/quizzes?page&pageSize` | the group's quizzes (summary + participation counts) |
| `POST /teacher/groups/:id/quizzes` | create a draft (`201`) |
| `GET /teacher/quizzes/:id` | full quiz **with the answer key**, `locked`, participation |
| `POST /teacher/quizzes/:id/update` | edit (`revision`) |
| `POST /teacher/quizzes/:id/publish` | publish (`revision`) |
| `GET /teacher/quizzes/:id/attempts?page&pageSize` | one row per attempt: student name, status, score |
| `GET /teacher/quizzes/:id/attempts/:attemptId` | a finalised attempt with the per-question review |

Student (own router at `/student/quizzes`, **mounted before** the Sprint 3 student router so the 30/hour join/leave budget does not throttle autosave; same auth chain; own budgets: reads 120/min, writes 120/min):

| Method & path | Purpose |
| --- | --- |
| `GET /student/quizzes?groupId=&page&pageSize` | published quizzes of one group with the student's attempt state |
| `GET /student/quizzes/:id` | instructions, window, duration, question count, total points, own state (no questions) |
| `POST /student/quizzes/:id/start` | start or resume; returns the questions **without the key**, the saved answers, `revision`, `deadlineAt`, `serverNow` |
| `GET /student/quizzes/:id/attempt` | the same payload for an `in_progress` attempt (reload) |
| `POST /student/quizzes/:id/attempt/answers` | autosave `{ revision, answers }` → `{ revision, savedAt }` |
| `POST /student/quizzes/:id/attempt/submit` | final `{ revision, answers }` |
| `GET /student/quizzes/:id/result` | `{ released, availableAt }` and, when released, the score and the review |

Errors (`409` unless noted): `QUIZ_REVISION_CONFLICT{revision}`, `QUIZ_LOCKED`, `QUIZ_STATUS_CONFLICT{status}`, `QUIZ_INVALID{reason:"no_questions"}` (`422`), `QUIZ_WORKSPACE_UNSUPPORTED`, `QUIZ_NOT_OPEN{reason:"scheduled"|"closed", opensAt, closesAt}`, `ATTEMPT_FINALIZED`, `ATTEMPT_EXPIRED`, `ATTEMPT_REVISION_CONFLICT{revision}`, `ATTEMPT_NOT_FINALIZED`; validation `400 VALIDATION_ERROR` with the project's field codes; `404 NOT_FOUND`; `401/403` from the auth chain; `429 RATE_LIMITED`; `503 SERVICE_UNAVAILABLE` when a write needs an index that is not installed (§12). Messages are English; the Frontend maps the codes to Arabic.

## 11. Privacy and result release

A student's result exists in a response only when **finalised ∧ (mode `immediate` ∨ now ≥ `closesAt`)**. Before that, every student DTO exposes only the state (`in_progress` / `submitted`) and, for `after_close`, `availableAt`. Teacher DTOs carry names (`fullName`) but no email, phone or ids of users; student DTOs never contain `teacherId`, `correctOptionId`, scores of others or other students' data. Mappers are allow-lists; no document is serialised. There is **no administrator route** to quizzes or attempts.

## 12. Database

| Collection | Index | Purpose |
| --- | --- | --- |
| `quizzes` | `groupId_1_status_1__id_-1` | a group's quiz lists (teacher: both statuses; student: `published`), newest first |
| `quizAttempts` | `quizId_1_studentId_1` **unique** | one attempt per student per quiz; the student's own attempt lookup |
| `quizAttempts` | `quizId_1__id_1` | the teacher's attempt list, paginated |

Defined once in `quiz-indexes.ts`, read by the Mongoose schemas (built automatically under `NODE_ENV=test` only) and by `db:ensure-indexes --scope quizzes` (preview by default; `--execute` creates missing indexes only, `*_test` unless `--confirm-database`). Quiz writes (`create`, `start`) answer `503` until the unique/list indexes exist (the Sprint 4 guard pattern). **All three indexes need G-IDX before live use on `alnajah_dev`.** Documents carry `schemaVersion: 1`.

## 13. Frontend

Teacher: a «الاختبارات» area per group (`/teacher/groups/quizzes?id=`), a creation page, an editor (settings + questions builder; read-only once locked), a quiz page (participation, attempts, per-question review). Student: the group's quizzes (`/student/groups/quizzes?id=`), the quiz page, the taking page (one question per screen with navigation, autosave states «جارٍ الحفظ / تم الحفظ / تعذّر الحفظ»), a submission confirmation dialog, the result page. Arabic RTL, Cairo, the existing tokens and components, no Dark Mode. The page may show a timer from `deadlineAt − serverNow`, informational only; on `ATTEMPT_EXPIRED` it reloads the server state. Static routes with `?id=` (project convention).

## 14. Security requirements

Each is covered by a named test (§16): answer key absent from every student response before release; scores never accepted from the client (strict bodies); one attempt per student under parallel starts; other students' attempts/results unreachable by id; other groups' quizzes `404`; suspended/removed/pending students denied; foreign teacher `404`; administrators `403`; no selector injection (`id` is 24-hex, bodies strict, queries built from typed values); finalised attempts immutable; double submit yields one finalisation; CSRF/session protections inherited from the routers (Origin check, JSON-only bodies, cookie session).

## 15. Error handling and validation

Zod strict schemas with the project's field codes (`required`, `too_short`, `too_long`, `invalid_format`, `invalid_enum`, `too_few_items`, `too_many_items`, `out_of_range`, `unrecognized_key`). Cross-field rules (window order, `after_close` needs `closesAt`, correct index in range) are `custom` issues mapped to `out_of_range` / `invalid_format` on the offending path.

## 16. Test matrix (alnajah_test only)

Pure: grading, percent rounding boundaries (0, max, half-up, 1/3, 2/3, tiny max), deadline = min(), availability states, schema validation. API: ownership and group isolation, membership gates, suspended student, admin denial, create/edit/lock/publish, editing after the first attempt, window/duration enforcement, start/resume/uniqueness (parallel), autosave revisions and idempotent retry, stale write refusal, submit (once), timeout finalisation (lazy, idempotent, saved answers only), release modes, key secrecy, student/teacher privacy, 503 without indexes, index definitions and the `quizzes` maintenance scope, the Q-12 fail-closed. An end-to-end HTTP flow: teacher creates → student starts → saves → submits → graded → release per mode.

## 17. Acceptance criteria (automated, development verification — not owner UAT)

All matrix tests pass; backend/frontend typecheck, lint, build and complete suites pass; the existing HTTP regressions pass; `alnajah_dev` is byte-identical (no indexes, no quiz data).

## 18. Deferred features and production limitations

- Deferred (no approved rule): unpublish, delete, cancel, clone, archive; post-lock setting edits; per-student extensions; retakes; notifications; analytics; export; quotas per group/teacher; cleanup/retention of attempts.
- Rate limiters are per process (in memory), as in every earlier sprint.
- Lazy finalisation leaves unread expired attempts unfinalised in storage (§8).
- No transactions: lock-then-insert may leave a locked quiz without an attempt.
- Index activation on development/production requires G-IDX; Workspace compatibility requires P3 (§3). **Not production ready.**

## 19. Essential rules not covered by the owner decisions (listed, not invented)

1. Quota of quizzes per group or teacher (none applied).
2. Behaviour of post-lock *settings* edits (frozen conservatively).
3. Whether students who left a group may still read their old result (S5-04 closes it; data is kept).
4. Retention/cleanup of attempts and quizzes.
5. Question text length, options per MCQ, questions per quiz and the duration ceiling are technical bounds chosen for validation; the owner may change them.

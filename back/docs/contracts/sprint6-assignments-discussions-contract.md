# Sprint 6 — Assignments, Submissions & Private Educational Q&A Contract

| | |
| --- | --- |
| **Version** | 1.0 (2026-11-22) — written from the owner decisions of `S6-CONTRACT-AND-COMPLETE-IMPLEMENTATION` |
| **Builds on** | Sprint 1 Auth v0.4, Sprint 2, Sprint 3 Groups & Membership v0.2, Sprint 4 Content v1.0, Sprint 4.5 P2, Sprint 5 Quizzes v1.0 — **none of them edited** |
| **Status** | Authoring record + implementation contract. Implementation is G-CODE only: **not committed, no index created on `alnajah_dev`, not accepted** |
| **Owner decisions** | S6-01 … S6-24 (incl. S6-22b) **approved on 2026-11-22**, with the S6-23 override (§2) |
| **Earlier text** | Sprint 3 §L (planned): assignments and discussions belong to one group and "are created only by its owner". Sprint 4 §1 excluded homework and discussions. No Sprint 6 text existed before this file |

Decisions are numbered **S6-nn** (owner) and **D6-nn** (derived rules that follow directly from them).

## 1. Scope

| Implemented | Excluded (not built, not promised) |
| --- | --- |
| Teacher assignments: create, list, read, edit, publish | Unpublish, delete, archive, restore, clone of assignments |
| Student submissions: text and/or one PDF, replacement before the deadline | Late submissions, multiple versions, resubmission after grading |
| Manual grading (integer score) and feedback, regrading | Weights, fractions, rubrics, grade history, bulk grading, exports |
| Student result (grade + feedback) | Teacher attachments on assignments, other file types, images |
| **Private** Q&A «اسأل المعلم»: student ↔ teacher threads | Public group forum, student-to-student replies, lesson-linked threads, attachments, reports, votes, reactions, direct messages, "resolved" state |
| Index definitions, scopes `assignments` and `qa`, readiness guards | Announcements and **all** notifications (Sprint 7); Workspaces (P3); index creation on `alnajah_dev` |
| Dedicated private storage for submission PDFs | Production storage, antivirus scanning, retention/cleanup of submissions |

## 2. Approved decisions

| ID | Decision (substance) |
| --- | --- |
| S6-01 | Scope as §1. Announcements and notifications wait for Sprint 7. |
| S6-02 | **Workspace:** records carry `groupId` only, never `workspaceId`. Creating an assignment or a thread in a group that already has a non-null workspace association is refused (§3). P3 stays disabled. |
| S6-03 | **Privacy:** submissions, grades, feedback and private Q&A are protected student educational data — the owning student and the group's owning teacher only. Other students, other teachers and administrators have no access, and no generic admin/group/public DTO carries them. |
| S6-04 | Index definitions + `db:ensure-indexes` scopes + a fail-closed `503` before affected writes when a critical index is missing. Development activation needs a separate G-IDX. |
| S6-05 | No extension of the administrative Audit module. |
| S6-06 | Assignment lifecycle `draft → published`, one-way; "closed" is derived from the deadline. |
| S6-07 | `submissionMode` ∈ `text`, `pdf`, `text_or_pdf`; at most one PDF per submission; no other file type. |
| S6-08 | Title 3–120, instructions ≤ 5000, submission text ≤ 10000, one PDF ≤ 20 MiB, no teacher attachments. |
| S6-09 | `dueAt` optional; when present a strict server-authoritative cutoff (`now ≥ dueAt` is closed); no late exception. |
| S6-11 | One logical submission per student per assignment; replaceable before the deadline while ungraded, guarded by `revision`; frozen after grading. |
| S6-12 | Manual grading; `maxScore` integer 1–100 (default 100); score integer `0…maxScore`, mandatory; feedback ≤ 2000, optional; percentage = Sprint 5 half-up integer rounding. |
| S6-13 | Grade and feedback are visible to the student as soon as the teacher saves. No separate publication. |
| S6-14 | The owning teacher may regrade/re-comment with `gradeRevision` protection; no grade history (limitation). |
| S6-15 | After submissions exist: `maxScore` and `submissionMode` are frozen; title, instructions and deadline stay editable; submissions are never rewritten. |
| S6-16 | A student who leaves or loses the approved membership loses access to the assignment records and results (as Sprint 5); the records stay for the teacher. Suspended students stay blocked by the existing authentication chain. |
| S6-17 | No deletion of committed submissions or their files; no cleanup of them. Only never-committed upload artifacts are removed. |
| S6-18 | No quota of assignments; bounded pagination. |
| S6-10 | **Narrow exception to Sprint 3 §L (§4).** Approved students may start private questions; the owning teacher replies and may start a private thread addressed to one approved student; the student may answer inside their own thread only. |
| S6-19 | Private Q&A only: a student sees only their own threads; the teacher sees the threads of their own groups. Not a forum. UI label «اسأل المعلم». |
| S6-21 | Threads belong to a group only. |
| S6-22 | Authors edit their own posts (marked «معدَّل»); authors soft-delete their own content; the owning teacher may soft-delete any post or thread of the group. Deleted content shows a tombstone. |
| S6-22b | Title 3–120, body/reply ≤ 3000, plain text, no attachments; 20 new posts per hour per student (in-memory, per process). |
| S6-20 | Dedicated submission storage (§7). |
| S6-23 | **Override:** the landing page is **not** changed by Sprint 6. It still lists the planned modules; availability claims stay truthful until activation and acceptance. A separate landing-page content review is recorded for the activation/release phase (§17). |
| S6-24 | No emails or notifications of any kind. |

## 3. Workspace policy — independent decision record (S6-02)

**Facts (verified in `back/src`).** No Workspace model, collection or service exists and `WORKSPACES_ENABLED` is not referenced; `groups.workspaceId` is only an optional field that the admin directory reads. The frozen Sprint 4.5 `09 §9` lists exams/results/attendance/fees as datasets that must carry `workspaceId`; assignments and discussions are **not listed**, and Sprint 4.5 `03` says lessons resolve their workspace through the immutable `groupId`. Sprint 6 therefore follows the **lesson model**, not the Sprint 5 exception, and does not inherit Q-12.

**Rules.** (1) `assignments`, `assignmentSubmissions`, `qaThreads`, `qaPosts` have no `workspaceId` field (not declared in the schemas). (2) Creating an assignment or a thread in a group whose `workspaceId` is non-null is refused: `409 ASSIGNMENT_WORKSPACE_UNSUPPORTED` / `409 QA_WORKSPACE_UNSUPPORTED` (an absent or `null` value means "no workspace"). The check runs at creation only. (3) Nothing creates or activates Workspaces or touches `WORKSPACES_ENABLED`. (4) Group and membership authorization is unchanged.

**Future P3.** Existing records resolve through `groupId`, so no backfill is needed to find their workspace; P3 must (a) decide the behaviour for records of a group that later gains a workspace (they stay readable), (b) register the four collections in the workspace dependency registry (06 §9.3), (c) decide whether any of them should copy `workspaceId`. All of it needs its own authorization. Not P3 and not a migration.

## 4. Sprint 3 §L exception — decision record (S6-10)

Sprint 3 §L (PLANNED text) says assignments and discussions are "created only by [the group's] owner". For **assignments** that is kept exactly (only the owner creates them). For **discussions** the approved product is a private question-and-answer between a student and the owning teacher, which a student must be able to start. The owner approved this **narrow exception on 2026-11-22**: an approved student may create a thread in a group they belong to, and may post inside their own thread. It does not allow a student to see, answer or reference any other student's thread, and it creates no public forum. Sprint 3 is not edited; this record is the only place the exception lives.

## 5. Roles and permissions

| Actor | Allowed | Otherwise |
| --- | --- | --- |
| Approved teacher | everything in §9 for groups they own (`teacherId` of the stored group = session user) | `404 NOT_FOUND`, identical to missing |
| Approved student | published assignments of groups where their membership is `approved` and whose owner is approved; their **own** submission, grade, feedback; their **own** threads | `404` (other group, draft, pending/rejected/removed membership, another student's record) |
| Administrator, pending/rejected/suspended accounts, wrong role | — | `403` by the Sprint 1 chain; a suspended student has no valid session |
| Anonymous | nothing | `401` |

The student of every query is `req.auth.user._id`. No request field chooses a student, teacher, group owner, status, score, time or author. The one id a teacher sends to address a student is a **membership id** (the teacher DTOs never carry user ids).

## 6. Assignments — `assignments`

| Field | Rule |
| --- | --- |
| `groupId`, `teacherId` | immutable; `teacherId` copied from the stored group |
| `title` | plain text, trimmed, whitespace collapsed, 3–120, no control/bidi characters |
| `instructions` | optional, plain text ≤ 5000, CR/LF → LF, `null` when blank |
| `status` | `draft` → `published` (one-way); `publishedAt` |
| `submissionMode` | `text` \| `pdf` \| `text_or_pdf` |
| `maxScore` | integer 1–100, default 100 |
| `dueAt` | `null` or an ISO-8601 UTC instant (`…Z`) |
| `revision`, `lockedAt`, timestamps, `schemaVersion` | system fields |

`closed` (derived, never stored): `dueAt !== null && now ≥ dueAt`. **Edit** is one conditional update. While `lockedAt` is `null` every field may change. Once locked (the first submission exists) only `title`, `instructions`, `dueAt` change and the filter additionally pins `maxScore` and `submissionMode` to their stored values; an edit that tries to change them is `409 ASSIGNMENT_LOCKED`. A stale `revision` is `409 ASSIGNMENT_REVISION_CONFLICT`. D6-01: moving the deadline earlier after submissions exist is allowed (S6-15 allows deadline edits); it only changes whether a student can still replace — it never rewrites a submission. **Publish** needs a draft and the current `revision`.

**Lock race.** The first submission claims `lockedAt` (`updateOne({ _id, status: "published", lockedAt: null }, …)`, idempotent) **before** it inserts. Limitation (as Sprint 5): a failed insert leaves a locked assignment without a submission (conservative, documented).

## 7. Submissions and file storage

`assignmentSubmissions`, one per `(assignmentId, studentId)` (unique index): `assignmentId`, `groupId`, `teacherId`, `studentId` (immutable), `text` (`null` or ≤ 10000), `file` (`null` or `{ storageKey, originalName, sizeBytes, sha256 }`), `status` (`submitted` | `graded`), `revision` (student changes, starts 1), `gradeRevision` (teacher changes, starts 0), `submittedAt`, `replacedAt`, `score`, `feedback`, `gradedAt`.

**Create / replace.** Text: `POST /student/assignments/:id/submission { revision, text }`; PDF: a raw `application/pdf` body on the dedicated upload mount with `?revision=`. `revision: 0` means "create"; any other value must equal the stored one. Allowed only for a published assignment, an approved membership, `now < dueAt` (server clock) and, for a replacement, `status: "submitted"`. Mode rules: `text` refuses a PDF, `pdf` refuses text (`422 SUBMISSION_INVALID`, `reason: "mode_*_not_allowed"`); after every change at least one component must exist (`text_or_pdf` may empty the text only while a PDF exists). A replacement is ONE conditional update `{ _id, studentId, status: "submitted", revision }` + `$inc revision`; losers get `409 SUBMISSION_REVISION_CONFLICT{revision}`; after grading `409 SUBMISSION_GRADED`; after the cutoff `409 ASSIGNMENT_CLOSED`. The deadline is checked just before the write (time-of-check ≈ milliseconds; a deadline moved in that instant is not re-checked — documented).

**PDF upload protocol** (the Sprint 4 pipeline, pointed at a **different storage**): authorise → declared size ≤ 20 MiB → per-student concurrency ≤ 2 → stream to `tmp/<key>.part` (bounded, hashed, `%PDF-` … `%%EOF`) → fsync + rename to `pdf/<key>` → ONE conditional update that commits the new `file`. If that update loses (conflict, graded, closed, mode) the **new, never-committed** file is removed and nothing else changes. A replaced (superseded) file is **kept**: S6-17 forbids deleting committed files, and nothing deletes it.

**Storage (S6-20).** `SUBMISSION_STORAGE_DIR` (default `back/.local-storage/submissions`, git-ignored, never static) is a **separate** root with its own `tmp/` and `pdf/`; the lesson storage is `CONTENT_STORAGE_DIR` (`…/.local-storage/{tmp,pdf}`). `content:cleanup` only reads the lesson root, so it can never see or remove a submission file. The API **refuses to start** (module construction throws) if the two roots are equal or one lies inside the other's `tmp`/`pdf`. The same safety rules as Sprint 4 apply: opaque 32-hex keys re-checked before every path join, real directories only (no links), exclusive `0600` creates, authorisation on every download, `Cache-Control: private, no-store`, `nosniff`, restrictive CSP. Never served statically.

**Limitations (development storage only):** local disk, no antivirus (the PDF check is signature + trailer, not a guarantee of harmlessness), no quota, superseded files and the files of departed students stay forever, an orphan can remain after a crash between the rename and the commit (no cleanup exists for this root by decision), not production-ready.

## 8. Grading and results

`POST /teacher/assignments/:id/submissions/:submissionId/grade { revision, gradeRevision, score, feedback }`: the teacher names the submission `revision` they read and the `gradeRevision` they read (`0` before the first grade). ONE conditional update `{ _id, assignmentId, teacherId, revision, gradeRevision }`: `status: "graded"`, `score` (integer `0…maxScore`), `feedback` (`null` or ≤ 2000), `gradedAt`, `$inc gradeRevision`. A moved `revision` (the student replaced meanwhile) is `409 SUBMISSION_REVISION_CONFLICT`, a moved `gradeRevision` is `409 GRADE_REVISION_CONFLICT`. Regrading repeats the call. The student sees grade and feedback from that moment; before it `grade` is `null`. `percent = floor((score·200 + maxScore) / (2·maxScore))` (the Sprint 5 half-up integer rule). No history of earlier grades is kept (limitation).

## 9. Private Q&A — `qaThreads`, `qaPosts`

`qaThreads`: `groupId`, `teacherId`, `studentId` (the one student of the thread), `createdBy` (`student`|`teacher`), `title` (3–120; **immutable**), `lastPostAt`, `deletedAt`, `deletedBy`. `qaPosts`: `threadId`, `groupId`, `teacherId`, `studentId`, `authorId`, `authorRole`, `body` (1–3000, plain text), `isOpening`, `revision`, `editedAt`, `deletedAt`, `deletedBy`.

- **Start.** Student: `POST /student/qa/threads { groupId, title, body }` (approved membership, approved owner). Teacher: `POST /teacher/groups/:id/qa/threads { membershipId, title, body }` — the membership must belong to the teacher's group and be `approved`; the server derives the student.
- **Reply.** The owning teacher in any thread of their group; the student only in their own thread. Never in a deleted thread.
- **Edit.** Own post only (`revision`-guarded); sets `editedAt` (shown «معدَّل»). The teacher cannot edit a student's text.
- **Delete (soft).** Authors delete their own posts; a student deletes a thread only if they created it; the owning teacher deletes any post or thread of their group. **Deleting erases the text** (`body`/`title` become `null`; the record stays as a tombstone with `deletedBy`), so no response can leak it. Deleting a thread also erases its posts' bodies (best effort, idempotent).
- **Visibility (S6-19).** A student reaches only threads whose `studentId` is theirs; any other id is `404`. The teacher inbox lists threads of their own group with the student's `fullName` only. Administrators and other teachers get `403`/`404`.
- **Rate limit.** 20 new posts (threads + replies) per hour per student, in memory, per process — **not sufficient for a multi-instance production**.
- Counters: `lastPostAt` is advanced after each post (`$max`, idempotent); post counts are computed from the posts of the listed page (bounded), never trusted from the thread.

## 10. API

Teacher (existing `/teacher` router: `requireAuth → requireRole("teacher") → requireApproved`, read budget 120/min; Sprint 6 writes 120/min):

| Method & path | Purpose |
| --- | --- |
| `GET/POST /teacher/groups/:id/assignments` | list / create a draft (`201`) |
| `GET /teacher/assignments/:id` | details + participation |
| `POST /teacher/assignments/:id/update`, `…/publish` | edit, publish (`revision`) |
| `GET /teacher/assignments/:id/submissions` | one row per submission (no text) |
| `GET /teacher/assignments/:id/submissions/:submissionId` | detail incl. text |
| `GET /teacher/assignments/:id/submissions/:submissionId/file?download=1` | the student's PDF |
| `POST /teacher/assignments/:id/submissions/:submissionId/grade` | grade / regrade |
| `GET/POST /teacher/groups/:id/qa/threads` | inbox / start a thread for a student |
| `GET /teacher/qa/threads/:id` | thread + posts (paginated) |
| `POST /teacher/qa/threads/:id/posts`, `/delete` | reply, delete thread |
| `POST /teacher/qa/posts/:id/update`, `/delete` | edit own post, moderate |

Student (own routers `/student/assignments` and `/student/qa`, **mounted before** the Sprint 3 student router, same auth chain, own budgets):

| Method & path | Purpose |
| --- | --- |
| `GET /student/assignments?groupId=` | published assignments + own status |
| `GET /student/assignments/:id` | instructions, mode, limits, own submission |
| `POST /student/assignments/:id/submission` | text create/replace |
| `GET /student/assignments/:id/submission/file` | own PDF |
| `POST /api/v1/submission-uploads/assignments/:id/pdf?revision=&filename=` | PDF create/replace (raw body, student only, 20/hour, 2 concurrent) |
| `GET/POST /student/qa/threads` | own threads (`?groupId=`) / start a question |
| `GET /student/qa/threads/:id` | own thread + posts |
| `POST /student/qa/threads/:id/posts`, `/delete` | reply, delete own thread |
| `POST /student/qa/posts/:id/update`, `/delete` | edit / delete own post |

Errors (`409` unless noted): `ASSIGNMENT_REVISION_CONFLICT{revision}`, `ASSIGNMENT_STATUS_CONFLICT{status}`, `ASSIGNMENT_LOCKED`, `ASSIGNMENT_WORKSPACE_UNSUPPORTED`, `ASSIGNMENT_CLOSED`, `SUBMISSION_REVISION_CONFLICT{revision}`, `SUBMISSION_GRADED`, `SUBMISSION_INVALID{reason}` (`422`), `GRADE_REVISION_CONFLICT{gradeRevision}`, `SUBMISSION_FILE_TOO_LARGE` (`413`), `SUBMISSION_FILE_INVALID_TYPE` (`415`), `SUBMISSION_FILE_INVALID` (`422`), `SUBMISSION_UPLOAD_INCOMPLETE` (`400`), `QA_WORKSPACE_UNSUPPORTED`, `QA_POST_REVISION_CONFLICT{revision}`; `400 VALIDATION_ERROR`, `404 NOT_FOUND`, `401/403`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE` when a write needs a missing index. Messages are English; the Frontend maps the codes to Arabic.

## 11. Database and indexes (definitions in source; none created on `alnajah_dev`)

| Collection | Index | Purpose |
| --- | --- | --- |
| `assignments` | `groupId_1_status_1__id_-1` | a group's list (teacher both statuses, student `published`) |
| `assignmentSubmissions` | `assignmentId_1_studentId_1` **unique** | one submission per student; the student's lookup |
| `assignmentSubmissions` | `assignmentId_1__id_1` | the teacher's list |
| `qaThreads` | `groupId_1_lastPostAt_-1__id_-1` | the teacher inbox |
| `qaThreads` | `groupId_1_studentId_1_lastPostAt_-1__id_-1` | the student's list |
| `qaPosts` | `threadId_1__id_1` | a thread's posts in order |

Scopes `db:ensure-indexes --scope assignments` and `--scope qa` (preview by default, `--execute` creates missing indexes only, `*_test` unless `--confirm-database`); both are included in `all`. Writes that need them (create assignment, first submission, create thread/post) answer `503` until the guards find the named indexes. **All six need a separate G-IDX before use on `alnajah_dev`.** Mongoose builds them automatically only under `NODE_ENV=test`.

## 12. Concurrency

Every state change is one conditional update (`status`, `revision`, `gradeRevision`, `lockedAt`); no transaction is assumed. Documented gaps: lock-then-insert may leave a locked assignment without a submission; the deadline is checked immediately before the write, not inside it; thread `lastPostAt` can lag a post by one failed update (the post itself is never lost); a crash between a PDF's rename and its commit leaves an orphan file (no cleanup by decision).

## 13. Security requirements

Each is covered by a named test (§15): no cross-teacher or cross-group access; no student reaches another student's submission, grade, feedback, file or thread; administrators `403`; no unauthenticated download; opaque keys only, no path from a request; PDF signature/size enforced; no client-supplied status/score/time/author (strict bodies); no duplicate logical submission under parallel requests; stale revisions never overwrite; graded submissions frozen; deadline decided by the server clock; plain text rendered as text; deleted content never in a response; `content:cleanup` cannot touch submissions; no selector injection (24-hex ids, strict bodies).

## 14. Frontend

Teacher: «الواجبات» per group (list, create, edit, results page with participation, submissions, grading), «أسئلة الطلاب» (inbox, start a thread for a student, thread page). Student: «الواجبات» (list, assignment page with the submission form), «اسأل المعلم» (own list with the new-question form, thread page). Static routes with `?id=`; Arabic RTL, Cairo, existing tokens, no Dark Mode. The Q&A is labelled private everywhere. The landing page is not touched (S6-23).

## 15. Test matrix (alnajah_test only)

Pure rules (percent, deadline, mode/component rules); schemas; API (ownership, isolation, lock race, replacement, parallel first submissions, deadline boundaries, PDF validation and authorisation, grading and regrading conflicts, feedback privacy, suspended and removed students, administrator denial, Q&A start/reply/edit/delete/moderation, tombstones, privacy between students, rate limit, 503 without indexes, Workspace refusal); storage isolation (startup refusal, `content:cleanup` leaves submissions); indexes and scopes; HTTP flows (assignment → submit → grade → result; question → reply → read); frontend pure rules and source scans.

## 16. Acceptance (automated engineering verification — not owner UAT)

All matrix tests pass; backend/frontend typecheck, lint, build and complete suites pass; existing HTTP regressions pass; `alnajah_dev` is byte-identical.

## 17. Known limitations and deferred items

- Not production ready: local PDF storage (no AV, no quota, no retention), per-process rate limits, no grade history, no notifications.
- **Landing page (S6-23):** untouched. The planned-modules section still lists «الاختبارات», «الواجبات», «النقاشات» and «الإعلانات» as «قريبًا». A content review (and its tests) is deferred to the activation/release phase; if a wording correction becomes essential to avoid a currently false claim, the exact text is proposed and approved first.
- Deferred product: group forum, lesson-linked threads, announcements, notifications, late policy, grade history, retention/cleanup of submissions, quotas.
- Needs separate authorization: G-IDX (six indexes), activation of the submission storage in any shared environment, P3 compatibility (§3).

## 18. Rules not covered by the owner decisions (listed, not invented)

1. Whether a superseded PDF should eventually be purged (kept for now).
2. Teacher moderation evidence after a deletion (the text is erased).
3. Display of student names in the teacher's inbox (full name, as in the other teacher views).
4. Technical numbers not in the decision table: rate limits other than the 20 posts per hour (submission text 60/hour, uploads 20/hour and 2 concurrent per student, teacher writes 120/min), page sizes (20 default, 50 maximum).

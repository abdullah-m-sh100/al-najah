# Sprint 4 — Educational Content Management: design and implementation plan

_Status (original): PROPOSED (2026-11-14)._

**Superseded:** implemented under the Sprint 4 execution directive with its provisional local defaults — the binding description of what was built is `contracts/sprint4-content-contract.md`; evidence `sprint4-implementation-status.md`. Deviations from this proposal: POST actions instead of PATCH/DELETE, a dedicated upload mount, move up/down, `teacherId_1_groupId_1` dropped, a unique (lesson, SHA-256) index added. §10 owner decisions remain open as product approvals; the directive's values are local defaults, not production approvals.

Builds on Sprint 3 (closed for adult-only local development): groups owned by one approved teacher, memberships (`pending` / `approved` / `rejected` / `removed`), 200 approved students per group, and the decided content rule of contract §G / plan §6.

## 1. Scope

| In Sprint 4 (proposed) | Out of Sprint 4 |
| --- | --- |
| Lessons inside a group (title, description, ordering, draft / published) | Quizzes, homework, discussions, announcements (later sprints) |
| PDF attachments on lessons (private files, authorized delivery) | Video **uploads**, transcoding, streaming CDN (deferred, §5) |
| Video lessons as **links** to an approved provider (embed) | Live classes, comments, progress tracking, certificates |
| Teacher management in owned groups; approved-student reading | Admin content moderation (no admin content permission exists) |

## 2. Authorization model (backend is authoritative, checked on every request)

| Actor | Allowed | Refused |
| --- | --- | --- |
| Approved teacher | create, edit, reorder, publish, unpublish, delete lessons and attachments **only in groups they own** (`teacherId` from the session in every filter); preview drafts | anything in another teacher's group → `404` identical to missing |
| Approved student account | read **published** lessons and **ready** attachments of groups where their membership is **`approved`**, re-checked per request | drafts, deleted items, other groups |
| Pending / rejected / removed / left student | nothing (`404` for content of that group) | — |
| Suspended / rejected account | stopped by `requireAuth` (Sprint 1) | — |
| Admin | **no content permission** (current policy: admin has no `/teacher` or `/student` access); none invented | `403` |
| Anonymous | nothing private (`401`) | — |

One shared guard, `requireGroupContentAccess(groupId)`: student → an `approved` membership for **that exact group** (indexed lookup `groupId_1_studentId_1`) + account `approved`; teacher → owns the group. Built **with** the first content endpoint and tested with it (no unused generic middleware). Losing the membership (leave, removal) removes access on the next request; no cached permission.

## 3. Data model (proposed)

### `lessons`

| Field | Rule |
| --- | --- |
| `groupId`, `teacherId` | immutable; `teacherId` copied from the stored group (never from the request) |
| `title` | plain text, trimmed, 3–120 characters, no control characters |
| `description` | optional plain text ≤ 3000, LF allowed; never rendered as HTML |
| `status` | `draft` \| `published` (+ `deleted` = soft delete) |
| `position` | integer; ordering inside the group (gaps of 1024, renumbered by the reorder operation) |
| `publishedAt`, `createdAt`, `updatedAt` | dates |
| `revision` | integer for optimistic concurrency: every edit sends the revision it read; a stale edit → `409 LESSON_REVISION_CONFLICT` |
| `history` | last 50 `{ action, at, actorId }` (created, edited, published, unpublished, deleted, restored) — audit evidence |
| `schemaVersion` | 1 |

### `lessonAttachments`

| Field | Rule |
| --- | --- |
| `lessonId`, `groupId`, `teacherId` | immutable, copied from the stored lesson |
| `kind` | `pdf` \| `video_link` |
| `title` | plain text 1–120 |
| `position` | ordering inside the lesson |
| `status` | `uploading` \| `ready` \| `failed` \| `deleted` (PDF); `ready` \| `deleted` (link) |
| PDF only | `storageKey` (random 128-bit, never a user name), `originalName` (sanitized, display only), `sizeBytes`, `sha256`, `mimeType: application/pdf` (verified by magic bytes `%PDF-`), `pageCount?` (optional, not required) |
| Video link only | `provider` (`youtube` \| `vimeo`, allow-list), `providerVideoId` (validated pattern), the canonical embed URL is **built by the server**, never stored from the client |
| audit | `createdAt`, `createdBy`, `deletedAt`, `deletedBy`; `schemaVersion: 1` |

Limits (proposed, owner decision OD-S4-03): ≤ 10 attachments per lesson, PDF ≤ 20 MB, ≤ 300 lessons per group.

### Editing and deletion

- Edits are conditional updates on `{ _id, teacherId, revision }`; publish / unpublish are status transitions with the expected status in the filter (Sprint 3 pattern).
- Deleting is **soft** (`status: deleted`): the item disappears for students immediately; the stored PDF is removed by an explicit maintenance command after a grace period (OD-S4-05), never by a request handler. No cross-collection transaction is claimed: a lesson deleted while an attachment upload completes leaves an attachment of a deleted lesson, invisible (filters check both) and swept later.

## 4. Indexes (defined in code, created in `alnajah_test` only; `alnajah_dev` only after a separate owner approval of the exact plan)

| Collection | Index | Purpose |
| --- | --- | --- |
| `lessons` | `groupId_1_status_1_position_1__id_1` | student list (published, ordered) and teacher list |
| `lessons` | `teacherId_1_groupId_1` | owner-scoped lookups |
| `lessonAttachments` | `lessonId_1_status_1_position_1` | attachments of a lesson |
| `lessonAttachments` | `storageKey_1` **unique, partial** (`storageKey` is a string) | one record per stored file |

New `db:ensure-indexes --scope content`; runtime guard `503` until the unique index exists (Sprint 3 pattern). Ordering is per group, so no global uniqueness on `position` (renumbering is done by one bounded update per lesson, positions only order).

## 5. Video and file storage — options

| Option | Security / access control | Cost | Complexity | Size limits | Dev environment | Production |
| --- | --- | --- | --- | --- | --- | --- |
| **A. Server-managed private disk** (PDFs; behind a `ContentStorage` interface) | file never public: streamed only by an authorized endpoint, random keys, outside any served folder | none | low–medium | fine for PDFs (≤ 20 MB); unsuitable for large video | yes: `back/.local-storage/` (git-ignored) | only with one server + backups; does not scale horizontally |
| **B. Object storage** (S3-compatible: AWS S3, Cloudflare R2, Backblaze B2…) with **short-lived signed URLs** | strong if the bucket is private and URLs expire in minutes | pay per GB stored / transferred | medium (SDK = new dependency) | large files OK | needs an account or a local emulator | the scalable path |
| **C. External video links** (YouTube unlisted / Vimeo) embedded | **weak**: whoever has the link can watch outside the platform; the platform controls only who sees the embed | free (YouTube) / paid (Vimeo privacy options) | low | provider limits | yes | yes, with the privacy caveat stated to teachers |
| **D. Uploaded video on our server** | possible with range-request streaming behind authorization | storage + bandwidth | high (range streaming, transcoding, size, timeouts) | very large files | heavy | not recommended without a video platform |

**Recommendation (for owner approval):**
1. **PDFs: option A now**, implemented behind a `ContentStorage` interface (`put`, `stream`, `remove`) so option B can replace it later without touching the API. Upload as a **single raw binary request** (`Content-Type: application/pdf`, streamed to disk with a hard size limit, SHA-256 computed, magic bytes checked) — **no new dependency** (no multipart parser).
2. **Videos: option C now**, restricted to an allow-list (`youtube`, `vimeo`), the server parses and rebuilds the embed URL (`youtube-nocookie.com`), and the teacher UI states plainly that the video's own privacy is the provider's. **Option B/D for video is a later, separate decision** (cost and provider).
3. **Never** a public, unauthenticated or long-lived file URL. Delivery headers: `Cache-Control: private, no-store`, `Content-Disposition: inline; filename*=…`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox` on the file response.

## 6. Backend API (proposed, prefix `/api/v1`)

Teacher (behind `requireAuth → requireRole("teacher") → requireApproved`, ownership in every filter):

| Method and path | Purpose |
| --- | --- |
| `GET /teacher/groups/:groupId/lessons?status=&page=` | all lessons of an owned group (drafts included), ordered |
| `POST /teacher/groups/:groupId/lessons` | create a draft `{ title, description? }` |
| `GET /teacher/lessons/:id` | one lesson with its attachments |
| `POST /teacher/lessons/:id/update` | `{ revision, title?, description? }` |
| `POST /teacher/lessons/:id/publish` · `/unpublish` · `/delete` | status transitions (`{ revision }`) |
| `POST /teacher/groups/:groupId/lessons/reorder` | `{ order: [lessonId…] }` (complete list of the group's lessons) |
| `POST /teacher/lessons/:id/attachments/video` | `{ title, url }` → provider + id validated |
| `PUT /teacher/lessons/:id/attachments/pdf?title=` | raw PDF body (separate size limit on this route only) |
| `POST /teacher/attachments/:id/delete` · `/teacher/lessons/:id/attachments/reorder` | manage attachments |
| `GET /teacher/attachments/:id/file` | the owner's preview of a PDF |

Student (behind `requireAuth → requireRole("student") → requireApproved` + an approved membership for the group of the item):

| Method and path | Purpose |
| --- | --- |
| `GET /student/groups/:groupId/lessons?page=` | published lessons of an approved group |
| `GET /student/lessons/:id` | a published lesson with ready attachments (video: server-built embed URL) |
| `GET /student/attachments/:id/file` | the PDF stream (authorized per request) |

Conventions: Sprint 1 envelopes, strict Zod bodies, Origin + JSON (except the PDF `PUT`, which accepts only `application/pdf`), per-user rate limits (uploads: e.g. 30 per hour per teacher), foreign ids `404`, every new `GET` documented as an S-3 allow-list extension. New error codes (proposal): `LESSON_REVISION_CONFLICT`, `LESSON_STATUS_CONFLICT`, `ATTACHMENT_TOO_LARGE`, `ATTACHMENT_INVALID_TYPE`, `ATTACHMENT_LIMIT_REACHED`, `VIDEO_PROVIDER_NOT_ALLOWED` — each with Arabic text.

## 7. Frontend (PROPOSED pages — none exists), inside the current dashboard shells, Arabic RTL, Cairo

Teacher (reached from the group, like "إدارة الطلاب"; no new global menu entry):

- `/teacher/groups/lessons?id=<groupId>` — "دروس المجموعة": ordered list, status badges (مسودة / منشور), add, reorder (buttons up / down — keyboard-accessible, no drag-only), publish / unpublish with confirmation.
- `/teacher/groups/lessons/new?groupId=` — create a draft.
- `/teacher/lessons/edit?id=` — title, description, attachments (add PDF with progress and size check, add video link with provider preview), delete with confirmation; revision conflicts → "تم تعديل الدرس من مكان آخر، حدّث الصفحة".

Student:

- `/student/groups/content?id=<groupId>` — "محتوى المجموعة": published lessons of an approved group (others: a "not available" card, same as not found).
- `/student/lessons/view?id=` — lesson details, the PDF in an in-page viewer served by the authorized endpoint (and a download button), the video in a privacy-enhanced embed.

Static routes with the id in the query (the Sprint 3 convention under Cache Components). Responsive 320–1440 px, keyboard and screen-reader support, no false success, no automatic retries of writes; the existing dashboard designs are not changed.

## 8. Implementation stages

| Task | Scope | Depends on | Backend | Frontend | Security | Tests | Done when |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **S4-00** Contract & decisions | contract `sprint4-content-contract.md` from §10 answers | owner decisions | — | — | review | doc checks | owner-approved contract committed |
| **S4-01** Lessons backend | `lessons` model, indexes, guard, teacher CRUD + publish + reorder, student read | S4-00 | yes | — | ownership in filters, approved-membership guard, revision conflicts | access matrix, concurrency (edit/edit, publish/delete), isolation, mutation checks | tests green in `alnajah_test` |
| **S4-02** Video links | allow-list parser, attachment records | S4-01 | yes | — | no client-built URLs, provider allow-list | URL parsing fuzz cases, injection | — |
| **S4-03** PDF storage | `ContentStorage` (local private disk), raw upload, authorized streaming, sweep command | S4-01, OD-S4-01/03 | yes | — | size cap before buffering, magic bytes, random keys, headers, no path traversal | upload limits, wrong types, interrupted upload, unauthorized download, deleted lesson, capacity of storage folder | — |
| **S4-04** Teacher content UI | three teacher pages | S4-01..03 | — | yes | no secret URLs in the client | unit + Chromium (isolated) | — |
| **S4-05** Student content UI | two student pages | S4-01..03 | — | yes | access only via API | Chromium: approved vs pending / removed / other group | — |
| **S4-06** Verification & closure | HTTP + Chromium E2E in `e2e/`, owner manual test, docs | all | — | — | review | full regression | owner-approved closure |

Safest order: S4-00 → S4-01 → S4-02 → S4-03 → S4-04 → S4-05 → S4-06 (backend authorization before any screen; links before files, the riskier part).

## 9. Acceptance criteria (summary)

Teachers manage content only in owned groups; approved students read only published content of approved groups; pending / rejected / removed / left students and other groups get nothing; admin and anonymous get nothing; drafts never reach students; deleted items vanish immediately; no file is reachable without a per-request authorization; uploads are size- and type-checked before storage; concurrent edits never overwrite silently; Arabic RTL, responsive, accessible; every automated write in `alnajah_test`; no `alnajah_dev` index without approval.

## 10. Owner decisions needed before coding

| Id | Question | Recommendation |
| --- | --- | --- |
| OD-S4-01 | PDF storage now: private server disk behind an interface, or an object-storage provider? | private disk now (no dependency, no cost); provider later |
| OD-S4-02 | Video: external links (YouTube/Vimeo) now, uploads later? | links now with the stated privacy caveat |
| OD-S4-03 | Limits: PDF size, attachments per lesson, lessons per group | 20 MB · 10 · 300 |
| OD-S4-04 | Statuses: draft / published only (no scheduling)? may a teacher unpublish? | yes / yes |
| OD-S4-05 | Deletion: soft delete; physical PDF removal after how long? restore possible? | soft delete; files removed by the maintenance command after 30 days; restore within that time |
| OD-S4-06 | Students may download PDFs (cannot be technically prevented in a browser) | allow viewing and downloading; no promise of copy protection |
| OD-S4-07 | Notify students when a lesson is published? | not in Sprint 4 |
| OD-S4-08 | Admin access to content | none (current policy) |
| OD-S4-09 | Upload without a new dependency (raw binary request) | yes |
| OD-S4-10 | Local storage folder `back/.local-storage/` (git-ignored, never served statically) | yes |

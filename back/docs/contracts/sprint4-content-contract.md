# Sprint 4 — Educational Content Contract

| | |
| --- | --- |
| **Version** | 1.0 (2026-11-14) — implemented and manually verified (owner-attested, 2026-11-14) · **Sprint 4 CLOSED FOR LOCAL DEVELOPMENT — NOT PRODUCTION READY (2026-11-17)** — local closure only; the contract's requirements, access rules and meaning are unchanged |
| **Builds on** | Sprint 1 Auth v0.4, Sprint 2 Teacher Approval v1.0, Sprint 3 Groups & Membership v0.2 (closed for adult-only local development; **not edited**) |
| **Status of the provisional values** | The numbers of §5 and the storage choices of §8 are the **local-development defaults of the Sprint 4 execution directive**, not production approvals |
| **Evidence** | `docs/sprint4-implementation-status.md` (closure decision, accepted exceptions E1–E3 and the 2026-11-17 evidence: §14) |
| **Owner decisions** | OD-S4-01 … OD-S4-04 **approved by the owner on 2026-11-14** (S4-LOCAL-ENABLEMENT) — see below |

Decisions are numbered **C-D-nn**.

## 1. Scope

| Implemented | Excluded (not built) |
| --- | --- |
| Lessons in a group: create, list, read, edit, publish / unpublish, reorder, soft delete | Quizzes, homework, discussions, announcements |
| Video attachments as YouTube / Vimeo references | Video **file** uploads, transcoding, streaming |
| Private PDF attachments: upload, view, download, delete | External / cloud storage, public file URLs |
| Retention and repair command (`content:cleanup`) | Publish notifications, scheduled publishing |
| Teacher and student screens | Progress, completion, certificates, analytics; admin content management |

## 2. Authorization (backend authoritative, every request, stored records only)

| Actor | Allowed | Answer otherwise |
| --- | --- | --- |
| Approved teacher | everything in §9 **inside groups they own** (`teacherId` of the stored group / lesson / attachment = session user) | `404 NOT_FOUND`, identical to missing |
| Approved student account | `GET` published lessons and ready attachments of groups where their membership for **that exact group** is `approved`; PDF view and download | `404` (pending, rejected, removed, left, another group, draft, deleted) |
| Pending / rejected / suspended teacher, any student on teacher routes, any teacher on student routes, admin | — | `403` (`ACCOUNT_NOT_APPROVED`, `FORBIDDEN`, …) by the Sprint 1 chain |
| Anonymous | nothing | `401` |

**Owner-approved decisions (2026-11-14, S4-LOCAL-ENABLEMENT)** — exactly these four, nothing more:

| ID | Decision |
| --- | --- |
| OD-S4-01 | Students lose content access when the group's teacher is no longer approved. |
| OD-S4-02 | A duplicate **active** PDF (same SHA-256, status `ready`) in the same lesson is rejected (`409 ATTACHMENT_DUPLICATE`); re-uploading after deletion or after a failed upload is allowed (and the same file in another lesson). |
| OD-S4-03 | At most **two** concurrent PDF uploads per teacher (the third: `429 UPLOADS_BUSY`). |
| OD-S4-04 | Attachments are ordered by creation time; manual attachment reordering is deferred. |

**C-D-02 (OWNER-APPROVED, OD-S4-01):** a group whose owner is no longer an approved teacher is closed to students (consistent with Sprint 3: its code is invalid). A valid invitation code never grants content access; only an `approved` membership does. Access is not cached: unpublishing, deleting, removing a membership or suspending the owner revokes it on the next request.

## 3. Lessons — `lessons`

| Field | Rule |
| --- | --- |
| `groupId`, `teacherId` | immutable; `teacherId` copied from the stored group |
| `title` | plain text, trimmed, whitespace collapsed, 3–120 characters, no control or bidi-override characters |
| `description` | optional plain text ≤ 3000, CR/LF → LF, no control characters except LF; `null` when blank |
| `status` | `draft` (new) · `published` · `deleted` (soft delete, `deletedAt`) |
| `position` | ordering inside the group (handed out by the quota update; swapped by moves) |
| `revision` | optimistic-concurrency counter, starts at 1, +1 on every change |
| `publishedAt`, `deletedAt`, `createdAt`, `updatedAt` | dates |
| `attachmentSlots`, `attachmentSeq` | the attachment quota and order (§5) — never returned |
| `history` | last 50 `{ action, at, actorId }` (created, edited, published, unpublished, deleted) — audit, never returned |

## 4. Attachments — `lessonAttachments`

| Field | Rule |
| --- | --- |
| `lessonId`, `groupId`, `teacherId` | immutable, copied from the stored lesson |
| `kind` | `pdf` \| `video_link` |
| `title` | plain text 1–120 |
| `position` | order inside the lesson (creation order; no attachment reordering in Sprint 4) |
| `status` | `uploading` (PDF, never visible) → `ready`; `failed`; `deleted` |
| `pdf` | `storageKey` (128 random bits, hex — the only thing joined to a path), `originalName` (sanitised, display / download name only), `sizeBytes`, `sha256`, `mimeType: application/pdf` |
| `video` | `provider` (`youtube` \| `vimeo`), `videoId`, `hash` (Vimeo unlisted, validated) |
| `deletedAt`, `failedAt`, `fileRemovedAt` | lifecycle and retention |

Never returned: `storageKey`, any path, `sha256`, `teacherId`, `history`, slots, `schemaVersion`.

## 5. Quotas and ordering on a standalone MongoDB (C-D-03)

| Quota | Mechanism |
| --- | --- |
| **300 lessons per group** (non-deleted) | `groups.content.lessonSlots` (≤ 300 `{ id, reservedAt }`): ONE conditional update pushes the slot only while position 300 is empty, **before** the lesson is inserted; the same update hands out the position and bumps `orderVersion` |
| **10 attachments per lesson** (non-failed, non-deleted) | `lessons.attachmentSlots` (≤ 10), the same way, before the attachment is inserted |

Single-document updates are atomic, so concurrent creations can never exceed a quota. A failed insert releases its slot; a crash leaves at most an **extra** slot (stricter, never higher). Extra slots are reclaimed when a quota looks full (or by `content:cleanup`): a slot whose record is deleted/failed at once, a slot whose record does not exist only after 15 minutes, with pulls conditional on `reservedAt` (native-driver updates: Mongoose's cast of such `$pull`s drops clauses — Sprint 3 finding). The 200-seat membership algorithm is unchanged.

**Ordering (C-D-04).** Lists are sorted by `(position, _id)` — always total and deterministic. `move` (up / down) claims the group's `orderVersion` with one conditional update (creation and deletion bump it too), then swaps the two positions. A stale `orderVersion` → `409 LESSON_ORDER_CONFLICT`. The two position writes are not atomic together: after a crash between them both lessons share a position and `_id` decides — still deterministic; the next move repairs it.

**Edits (C-D-05).** Update / publish / unpublish / delete are conditional on `{ _id, teacherId, revision[, status] }`. A stale revision → `409 LESSON_REVISION_CONFLICT` with `details.revision` (the current one); a wrong state → `409 LESSON_STATUS_CONFLICT` with `details.status`. Nothing is overwritten silently.

## 6. Indexes (`db:ensure-indexes --scope content`; `--scope all` includes it)

| Collection | Index | Purpose |
| --- | --- | --- |
| `lessons` | `groupId_1_status_1_position_1__id_1` | teacher and student lists, ordered |
| `lessonAttachments` | `lessonId_1_status_1_position_1` | attachments of a lesson |
| `lessonAttachments` | `pdf.storageKey_1` **unique**, partial `{ "pdf.storageKey": { $type: "string" } }` | one record per stored file |
| `lessonAttachments` | `lessonId_1_pdf.sha256_1` **unique**, partial `{ status: "ready", kind: "pdf" }` | the same PDF cannot be attached twice to one lesson |

The proposed `teacherId_1_groupId_1` was **not** created: no query uses it. Built automatically in `alnajah_test` only. **Runtime guard:** lesson creation, video attachments and uploads answer `503 SERVICE_UNAVAILABLE` until the required indexes exist; reads keep working. **`alnajah_dev`:** the four indexes were created on 2026-11-14 with a separate owner authorization (`docs/sprint4-implementation-status.md` §7) and were confirmed present (4 present, 0 conflicting) by a read-only preview on 2026-11-17. _(Before 2026-11-14 this line read: not created — needs a new, separate owner authorization.)_

## 7. Video links (C-D-06)

Accepted (http/https, no credentials, no port): `youtube.com/watch?v=ID`, `m.youtube.com/watch?v=ID`, `youtu.be/ID`, `youtube.com/embed|shorts|live/ID`, `youtube-nocookie.com/embed/ID` (ID 11 × `[A-Za-z0-9_-]`); `vimeo.com/ID`, `vimeo.com/ID/HASH`, `player.vimeo.com/video/ID?h=HASH` (ID 6–12 digits, HASH 6–20 hex). Everything else → `422 VIDEO_LINK_INVALID`. The backend **never fetches** the link (no SSRF surface), never stores the client URL and never accepts HTML (`embedHtml`, `iframe`, `embedUrl` → `unrecognized_key`). The embed URL is rebuilt by the server: `https://www.youtube-nocookie.com/embed/ID?rel=0`, `https://player.vimeo.com/video/ID[?h=HASH]&dnt=1`. The client iframe is sandboxed (`allow-scripts allow-same-origin allow-presentation allow-popups`, no top navigation), `referrerpolicy=strict-origin-when-cross-origin`, lazy, 16:9. **Privacy limitation (stated in the UI):** the video's own privacy is the provider's; anyone with the provider link may watch it outside the platform. The platform controls only who sees the embed.

## 8. Private PDF storage and upload (C-D-07)

- **Storage:** local filesystem, `CONTENT_STORAGE_DIR` (default `back/.local-storage`, git-ignored, not inside any static folder). Layout `tmp/<key>.part` and `pdf/<key>`. Keys are checked again before every path join; resolved paths must stay inside the root; the root folders must be real directories (a symbolic link or junction is refused); files are created exclusively (`wx`, 0600).
- **Transport:** a bounded **raw-binary** request — `POST /api/v1/content-uploads/lessons/:id/pdf?title=…&filename=…` with `Content-Type: application/pdf` and the file as the body (no multipart parser, no new dependency; the dedicated mount exists because `/teacher` accepts JSON only). Origin check, approved teacher, owned non-deleted lesson, 30 uploads/hour and at most 2 concurrent uploads per teacher.
- **Checks:** declared `Content-Length` > 20 MiB → `413` before reading; the stream is counted while written (mid-stream limit); signature `%PDF-` and an `%%EOF` marker in the last 2 KiB (basic structure — **not** a guarantee that a PDF is harmless; the platform never executes or renders uploads server-side).
- **Protocol (no transaction spans the record and the file):** reserve an attachment slot → insert the record `uploading` → stream to `tmp/` (hash, checks) → fsync → atomic rename to `pdf/` → ONE conditional update `uploading → ready` (+ size, SHA-256). Each failure compensates its own step: temp removed, record `failed`, slot released, final file removed. A duplicate (same SHA-256 in the lesson) → `409 ATTACHMENT_DUPLICATE`; a lesson deleted during the upload → `404` and the file removed. Only `ready` records are served, so a reader never sees a partial file. A crash leaves an `uploading` record and/or a temp file, repaired by `content:cleanup`.

## 9. API (prefix `/api/v1`; state changes are POST — project convention S-1/S-4)

| Capability | Method and path | Body / query | Success |
| --- | --- | --- | --- |
| List group lessons | `GET /teacher/groups/:id/lessons?page=&pageSize=` | — | `200 { group, lessons, pagination, quota: { lessons, max }, orderVersion }` (drafts + published) |
| Create lesson | `POST /teacher/groups/:id/lessons` | `{ title, description? }` | `201 { lesson }` (draft) |
| Lesson details | `GET /teacher/lessons/:id` | — | `200 { lesson (with attachments), group }` |
| Edit ("PATCH") | `POST /teacher/lessons/:id/update` | `{ revision, title, description? }` | `200 { lesson }` |
| Publish / unpublish | `POST /teacher/lessons/:id/publish` · `/unpublish` | `{ revision }` | `200 { lesson }` |
| Soft delete ("DELETE") | `POST /teacher/lessons/:id/delete` | `{ revision }` | `200` |
| Reorder | `POST /teacher/lessons/:id/move` | `{ direction: "up"\|"down", orderVersion }` | `200 { orderVersion }` |
| Add video | `POST /teacher/lessons/:id/attachments/video` | `{ title, url }` | `201 { attachment }` |
| Upload PDF | `POST /content-uploads/lessons/:id/pdf?title=&filename=` | raw PDF | `201 { attachment }` |
| Teacher PDF | `GET /teacher/attachments/:id/file[?download=1]` | — | `200` PDF stream |
| Delete attachment ("DELETE") | `POST /teacher/attachments/:id/delete` | `{}` | `200` |
| Student list | `GET /student/groups/:id/lessons?page=&pageSize=` | — | `200 { group, lessons, pagination }` (published only) |
| Student lesson | `GET /student/lessons/:id` | — | `200 { lesson: { …, attachments, group, navigation: { previousId, nextId } } }` |
| Student PDF | `GET /student/attachments/:id/file[?download=1]` | — | `200` PDF stream |

The prompt's `PATCH` / `DELETE` capabilities are mapped to POST actions to keep the existing contract (state changes are POST; the CSRF and JSON guards are proven for POST). Teacher writes 120/min per teacher; reads use the existing teacher / student read budgets. **C-D-01 (documented S-3 extension):** the read-only `GET` routes above (registered on both routers) join the allow-list.

**File responses:** `Content-Type: application/pdf`, `Content-Length`, `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`, `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: no-referrer`, `Content-Disposition: inline|attachment; filename="document.pdf"; filename*=UTF-8''…`. Streamed from disk (never buffered). A missing physical file → `404` and an integrity log line by id.

**Error codes** (each with Arabic Frontend text): `LESSON_LIMIT_REACHED` 409 · `ATTACHMENT_LIMIT_REACHED` 409 · `LESSON_REVISION_CONFLICT` 409 · `LESSON_STATUS_CONFLICT` 409 · `LESSON_ORDER_CONFLICT` 409 · `VIDEO_LINK_INVALID` 422 · `ATTACHMENT_TOO_LARGE` 413 · `ATTACHMENT_INVALID_TYPE` 415 · `ATTACHMENT_INVALID_FILE` 422 · `ATTACHMENT_DUPLICATE` 409 · `UPLOAD_INCOMPLETE` 400; existing: `VALIDATION_ERROR` 400, `NOT_FOUND` 404, `RATE_LIMITED` 429, `SERVICE_UNAVAILABLE` 503, `INTERNAL_SERVER_ERROR` 500.

## 10. Deletion, retention and repair (C-D-08)

- Deleting a lesson or an attachment is **soft** and revokes access immediately (every read requires a non-deleted published lesson and a `ready` attachment). Deleting a lesson marks its attachments `deleted`; the quota slots are released.
- Physical files of `deleted` / `failed` attachments are kept **30 days**, then removed by `npm run content:cleanup` — there is **no scheduled job**. The command: dry run by default; `--execute` only on `*_test` databases unless `--confirm-database <name>`; refused with `NODE_ENV=production`; bounded (`--max`, default 500); idempotent; it reports ids and counts only. Steps: stale `uploading` (> 1 h) → `failed` + temp removed; `ready` attachments of lessons deleted > 30 days → `deleted`; expired files → claimed (`fileRemovedAt`) then removed; orphan files (no record, or record already removed) and orphan temp files older than 24 h → removed; stale quota slots reclaimed. It can never remove the file of a `ready` attachment.

## 11. Frontend (Arabic, RTL, Cairo; inside the existing dashboard shells)

Teacher (reached from the group details page — no new sidebar entry; «مجموعاتي» stays active): `/teacher/groups/lessons?id=<groupId>` (list, quota, order, publish / unpublish / delete dialogs, move up/down), `/teacher/groups/lessons/new?groupId=` (create a draft), `/teacher/groups/lessons/edit?id=<lessonId>` (details with revision-conflict handling that keeps the typed text, status panel, attachments: video link with preview, PDF upload with real XHR progress, open / download, delete). Student (from an **approved** membership on `/student`): `/student/groups/content?id=<groupId>`, `/student/lessons/view?id=<lessonId>` (description, videos, PDF open / download, previous / next).

## 12. Known limitations (honest)

- External video privacy is the provider's (§7).
- A browser can always save a PDF it may view; nothing claims copy protection.
- PDF validation is structural only (§8); no malware scanning.
- Rate limits and the upload concurrency limit are per process, in memory (OD-05).
- Local disk storage does not scale across servers and needs backups — production would need an approved object store behind the same `ContentStorage` interface.
- No transaction spans MongoDB and the filesystem; the ordered protocol plus `content:cleanup` repair is the guarantee (§8, §10).
- **Local closure only (2026-11-17).** These limitations and the production blockers of `docs/sprint4-implementation-status.md` §12 and §14 (including: no production mail provider, admin MFA pending, minor registration disabled, guardian consent / age verification / legal review outstanding, `content:cleanup` not scheduled) **remain open**; the local closure does not resolve them.

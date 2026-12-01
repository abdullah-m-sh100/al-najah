# Sprint 7 — Group Announcements & In-App Notifications Contract

| | |
| --- | --- |
| **Version** | 1.1 (2026-12-01: §10.1 Q&A privacy, owner decision); 1.0 (2026-11-23) — Authoritative contract approved under `ALNAJAH-S7-CONTRACT-AND-COMPLETE-IMPLEMENTATION` |
| **Builds on** | Sprint 1 Auth v0.4, Sprint 2 Teacher Approval v1.0, Sprint 3 Groups & Membership v0.2, Sprint 4 Content v1.0, Sprint 4.5 P2, Sprint 5 Quizzes v1.0, Sprint 6 Assignments & Q&A v1.0 — **none of them edited** |
| **Status** | Authoring record + implementation contract. Implementation committed under G-COMMIT (2026-12-01): **no index created on `alnajah_dev`, not accepted** |
| **Owner decisions** | S7-01 … S7-12 **approved on 2026-11-23**, with refinements for S7-07, S7-10, S7-12 |

Decisions are numbered **S7-nn** (owner) and **D7-nn** (derived rules).

---

## 1. Scope

| Implemented | Excluded (not built, not promised) |
| --- | --- |
| Teacher announcements: create draft, list, read, edit, publish, soft-delete | Archival, unpublish, clone, scheduled publishing, restore |
| Student announcement list and details for approved memberships | Announcement comments, replies, reactions, student posting |
| Plain text announcements (title: 3–120, body: 1–5000 chars) | Rich text / WYSIWYG editor, HTML markup, file/image attachments |
| In-app notification center for teachers and students | WebSockets, SSE, Web Push, background workers, Redis |
| Nine approved educational notification event types | Email notifications for new educational events (mail service untouched) |
| Per-recipient notification storage with stable `sourceEventId` idempotency | Atomic cross-document transactions, guaranteed eventual delivery queue |
| Notification read state: mark single read, mark all read, unread count | Deletion or restoration of notification records |
| Bounded pagination (default 20, max 50 per request) | Automated retention purge, TTL index |
| Complete Frontend integration: Header bell, badge, drawer/dropdown, full pages | Dark mode, landing page claims update (S6-23 remains active) |
| Database indexes, scopes `announcements` and `notifications`, fail-closed guards | Index activation on `alnajah_dev` (requires future separate G-IDX) |

---

## 2. Approved Decisions

| ID | Decision (substance) |
| --- | --- |
| S7-01 | **Announcement Lifecycle:** `draft → published` (one-way). Teacher may edit published content (`title`, `body`). Soft-delete via `deletedAt` / `deletedBy`. Revision-guarded concurrency. Only initial publication triggers `announcement_published`. Soft-deleted content never leaks in list or details. |
| S7-02 | **Announcement Ordering:** Chronological, newest published first (`publishedAt: -1, _id: -1`). No pinning. No expiration date. Bounded pagination. |
| S7-03 | **Content Validation:** Plain text only. Title: 3–120 characters, trimmed. Body: 1–5000 characters. No HTML, no file attachments. Rendered safely with Cairo RTL. |
| S7-04 | **Workspace Compatibility:** Records carry `groupId` only, never `workspaceId`. Creating an announcement in a group with non-null `workspaceId` is refused: `409 ANNOUNCEMENT_WORKSPACE_UNSUPPORTED`. P3 remains disabled. |
| S7-05 | **Delivery Channel:** In-app notification center only over authenticated HTTP API. Loaded on page load / navigation. No WebSockets, SSE, WebPush, Redis, or email notifications for educational events. Transactional emails for auth and membership decisions remain unchanged. |
| S7-06 | **Nine Approved Event Types:**<br>Students: `announcement_published`, `lesson_published`, `quiz_published`, `assignment_published`, `assignment_graded` (initial grade only), `qa_reply_received`, `membership_approved`.<br>Teachers: `qa_thread_created`, `qa_student_replied`.<br>Actors never notified of their own actions. No notification backfill. |
| S7-07 | **Per-Recipient Data Model & Idempotency:** One document per recipient. Stable `sourceEventId` grounded in real committed source entity and transition. Compound unique constraint `{ sourceEventId: 1, recipientId: 1 }`. Bounded fan-out (max 200 members) with safe partial failure handling (`ordered: false`). Duplicate retries ignored cleanly. |
| S7-08 | **Read/Unread Operations:** Per-user listing, unread count badge, mark one read (`POST /notifications/:id/read`), mark all read (`POST /notifications/read-all`). Updates strictly scoped to authenticated user `recipientId`. |
| S7-09 | **Failure & Consistency Model:** Educational action commits first. Notification creation runs second (best effort). Notification failure is logged as warning and **never** rolls back committed educational operations. Missing notification indexes do not block source writes. |
| S7-10 | **Pagination & Retention:** Bounded pagination (default 20, max 50 per request). No TTL index, no automatic cleanup in S7. Storage growth documented as operational consideration. |
| S7-11 | **Frontend Experience:** Header notification bell with unread badge, popover/drawer for recent items, mark-all-as-read, link to full `/teacher/notifications` or `/student/notifications`. Group announcements embedded in teacher group details and student group view. Arabic RTL, Cairo font, Light mode only. Landing page unchanged (S6-23). |
| S7-12 | **Indexes & Guards:** Scopes `announcements` (2 indexes) and `notifications` (3 indexes). Runtime fail-closed guards return `503 SERVICE_UNAVAILABLE` on `alnajah_dev` before direct writes if required indexes are missing. |

---

## 3. Workspace Policy — Dedicated Decision Record (S7-04)

1. Announcements belong to a single Group (`groupId`).
2. Announcements do not declare or store `workspaceId`.
3. If an existing group carries a non-null `workspaceId`, creating an announcement fails closed with `409 ANNOUNCEMENT_WORKSPACE_UNSUPPORTED`.
4. Notifications carry optional target metadata (`groupId`, `entityId`, `targetType`), but never store `workspaceId`.
5. P3 Workspaces remain off (`WORKSPACES_ENABLED` is disabled; no Workspace model or collections exist).
6. **Future limitation:** If a group later receives a workspace association under future P3 rules, existing announcements remain accessible via `groupId`.

---

## 4. Roles and Authorization

| Actor | Allowed Actions | Otherwise |
| --- | --- | --- |
| Approved Teacher | Create, edit, publish, soft-delete announcements for owned groups (`group.teacherId === req.auth.user._id`). View teacher notifications, mark own notifications read, get unread count. | `404 NOT_FOUND` for foreign group / announcement; `403` for non-teacher role. |
| Approved Student | View published, non-deleted announcements for groups where membership is `approved` and teacher is approved. View student notifications, mark own notifications read, get unread count. | `404 NOT_FOUND` for draft/deleted announcements, or groups where student is not approved member. |
| Administrator | System administration only; no access to teacher/student announcements or private notification inboxes. | `403 FORBIDDEN` via role middleware. |
| Suspended Student | Live sessions revoked; login blocked. | `403 FORBIDDEN` / `401 UNAUTHORIZED`. |
| Anonymous | No access. | `401 UNAUTHORIZED`. |

Target reauthorization: When navigating to a notification target (e.g., assignment result or quiz), the destination endpoint independently re-enforces full membership, ownership, and role authorization. A notification record never serves as a bypass.

---

## 5. Group Announcements (`announcements`)

### 5.1 Data Model
Collection: `announcements`
- `groupId`: `ObjectId` (immutable, required, indexed)
- `teacherId`: `ObjectId` (immutable, copied from stored group, required, indexed)
- `title`: `string` (trimmed, 3–120 characters, plain text)
- `body`: `string` (trimmed, 1–5000 characters, plain text)
- `status`: `"draft" | "published"` (default `"draft"`)
- `publishedAt`: `Date | null` (set on first publication, immutable once published)
- `revision`: `number` (starts at 1, incremented atomically on updates)
- `deletedAt`: `Date | null` (null while live; set on soft-delete)
- `deletedBy`: `ObjectId | null` (actor who deleted)
- `schemaVersion`: `number` (constant `1`)
- `createdAt`: `Date`
- `updatedAt`: `Date`

### 5.2 Lifecycle and Transitions
- **Create Draft:** `POST /api/v1/teacher/groups/:id/announcements` `{ title, body }`. Status starts as `draft`.
- **Edit Announcement:** `POST /api/v1/teacher/announcements/:id/update` `{ revision, title, body }`. Allowed in both `draft` and `published` states while `deletedAt: null`. Requires stored `revision`.
- **Publish:** `POST /api/v1/teacher/announcements/:id/publish` `{ revision }`. One-way transition from `draft` to `published`. Sets `status: "published"`, `publishedAt: new Date()`, increments `revision`. Dispatches `announcement_published` event to approved group members.
- **Soft Delete:** `POST /api/v1/teacher/announcements/:id/delete` `{ revision }`. Sets `deletedAt: new Date()`, `deletedBy: req.auth.user._id`, increments `revision`. Content is immediately hidden from all student listings and details queries.

---

## 6. Notification System (`notifications`)

### 6.1 Data Model
Collection: `notifications`
- `recipientId`: `ObjectId` (required, indexed)
- `recipientRole`: `"teacher" | "student"` (required)
- `sourceEventId`: `string` (stable event identifier, required, indexed)
- `type`: `NotificationType` (one of the 9 approved types)
- `title`: `string` (short descriptive title in Arabic, 3–120 chars)
- `body`: `string` (brief role-safe description in Arabic, 1–500 chars)
- `targetType`: `"announcement" | "lesson" | "quiz" | "assignment" | "qa" | "membership"`
- `targetId`: `ObjectId` (target entity ID)
- `groupId`: `ObjectId` (associated group ID)
- `groupName`: `string` (name of the group for clear display)
- `readAt`: `Date | null` (default `null`)
- `schemaVersion`: `number` (constant `1`)
- `createdAt`: `Date`
- `updatedAt`: `Date`

### 6.2 Event Taxonomy & Source Identifiers

| Event Type | Recipient | Trigger / Source Transition | Stable `sourceEventId` |
| --- | --- | --- | --- |
| `announcement_published` | Approved Students | Announcement first published | `announcement:${announcementId}:publish` |
| `lesson_published` | Approved Students | Lesson published (`status: "published"`) | `lesson:${lessonId}:publish:${publishedAt.getTime()}` |
| `quiz_published` | Approved Students | Quiz published (`status: "published"`) | `quiz:${quizId}:publish` |
| `assignment_published` | Approved Students | Assignment published (`status: "published"`) | `assignment:${assignmentId}:publish` |
| `assignment_graded` | Submission Student | Submission first graded (`gradeRevision === 1`) | `submission:${submissionId}:grade:1` |
| `qa_reply_received` | Thread Student | Teacher creates reply post in Q&A thread | `qa_post:${postId}:created` |
| `membership_approved` | Student | Membership status transitioned to `approved` | `membership:${membershipId}:approved` |
| `qa_thread_created` | Group Teacher | Student creates new Q&A thread | `qa_thread:${threadId}:created` |
| `qa_student_replied` | Group Teacher | Student creates reply post in Q&A thread | `qa_post:${postId}:created` |

### 6.3 Idempotent Fan-Out & Partial Failure
- For broadcast events (`announcement_published`, `lesson_published`, `quiz_published`, `assignment_published`), recipients are fetched from active `memberships` with `status: "approved"` (up to 200).
- Notifications are created using `insertMany(docs, { ordered: false })`.
- If duplicate key errors (`code: 11000`) occur on `{ sourceEventId: 1, recipientId: 1 }`, they are caught and ignored, ensuring idempotent retries.
- If MongoDB operations fail partially, errors are logged with diagnostic metadata; the source educational operation is **never** rolled back.

---

## 7. API Endpoints

### 7.1 Teacher Announcements (`/api/v1/teacher`)
- `GET /groups/:id/announcements?page=1&limit=20` — list announcements for owned group (drafts + published).
- `POST /groups/:id/announcements` — create draft announcement `{ title, body }`.
- `GET /announcements/:id` — get announcement details.
- `POST /announcements/:id/update` — edit announcement `{ revision, title, body }`.
- `POST /announcements/:id/publish` — publish announcement `{ revision }`.
- `POST /announcements/:id/delete` — soft-delete announcement `{ revision }`.

### 7.2 Student Announcements (`/api/v1/student`)
- `GET /groups/:id/announcements?page=1&limit=20` — list published announcements for approved group.
- `GET /announcements/:id` — get published announcement details.

### 7.3 Shared / Role Notifications (`/api/v1/teacher/notifications` & `/api/v1/student/notifications`)
- `GET /notifications?page=1&limit=20&unreadOnly=false` — paginated notifications for current user.
- `GET /notifications/unread-count` — lightweight `{ count: number }` for header badge.
- `POST /notifications/:id/read` — mark single notification as read `{ readAt: string }`.
- `POST /notifications/read-all` — mark all unread notifications as read `{ readCount: number }`.

---

## 8. Database Indexes and Scopes

### 8.1 Announcements Scope (`--scope announcements`)
Collection: `announcements`
1. `{ groupId: 1, status: 1, publishedAt: -1, _id: -1 }` (name: `groupId_1_status_1_publishedAt_-1__id_-1`) — student list query.
2. `{ groupId: 1, teacherId: 1, deletedAt: 1, _id: -1 }` (name: `groupId_1_teacherId_1_deletedAt_1__id_-1`) — teacher list query.

### 8.2 Notifications Scope (`--scope notifications`)
Collection: `notifications`
1. `{ recipientId: 1, readAt: 1, createdAt: -1, _id: -1 }` (name: `recipientId_1_readAt_1_createdAt_-1__id_-1`) — unread list & count.
2. `{ recipientId: 1, createdAt: -1, _id: -1 }` (name: `recipientId_1_createdAt_-1__id_-1`) — full list query.
3. `{ sourceEventId: 1, recipientId: 1 }` (name: `sourceEventId_1_recipientId_1`, `unique: true`) — idempotency authority.

### 8.3 Fail-Closed Index Guards
- `createAnnouncementIndexGuard`: rejects direct announcement writes with `503 SERVICE_UNAVAILABLE` if required announcement indexes are missing.
- `createNotificationIndexGuard`: rejects direct notification mutations (e.g., mark-read) with `503 SERVICE_UNAVAILABLE` if required notification indexes are missing.
- Background/in-service notification fan-out catches missing index errors safely without aborting educational writes.

---

## 9. Frontend Architecture and Navigation

1. **DashboardHeader Integration:**
   - Bell icon with unread count badge.
   - Popover panel displaying recent notifications (latest 5).
   - "Mark all as read" button.
   - Link to full notifications page (`/teacher/notifications` or `/student/notifications`).
2. **Teacher Announcements Views:**
   - Group Details (`/teacher/groups/details?id=`) includes button/card linking to `/teacher/groups/announcements?id=`.
   - List view with draft/published badges, create button, edit/delete actions.
   - New/Edit announcement form view with revision handling and live validation counter.
3. **Student Announcements Views:**
   - Group Content / Student Dashboard links to `/student/groups/announcements?id=`.
   - Card list of published announcements with formatted Arabic dates, empty state.
4. **Target Navigation:**
   - Notification cards contain direct links to target resources (e.g. `/student/assignments/view?id=...`, `/teacher/groups/qa/thread?id=...`).
   - If a target is deleted or membership revoked, standard 404/denial card displays cleanly without crash.

---

## 10. Security & Privacy Rules

1. **Payload Secrecy:** Notification payloads never contain grades, percentages, teacher feedback, quiz answers, private Q&A thread titles or bodies, or email addresses. The three Q&A events (`qa_thread_created`, `qa_student_replied`, `qa_reply_received`) use fixed, generic, role-appropriate text plus the group name; they carry only the identifiers needed to open the target, which authorizes again (owner decision of 2026-12-01).
2. **Strict Recipient Scoping:** Every notification query enforces `recipientId: req.auth.user._id`.
3. **Cross-Group Isolation:** Teachers cannot publish announcements to groups they do not own; students cannot read announcements of foreign groups.
4. **Soft-Deleted Safety:** Deleted announcements are filtered out of all student queries (`deletedAt: null`).
5. **Rate Limiting:** Teacher announcement creation adheres to teacher write rate limit (120/min). Notification mark-read adheres to standard user limits.

---

## 11. Known Limitations & Production Blockers

1. **Standalone MongoDB:** No multi-document transaction replica set; partial fan-out handled via best effort and stable event IDs.
2. **No Realtime Push:** Updates require page load or user navigation.
3. **Deferred Database Indexes:** 5 Sprint 7 indexes join the 9 pending indexes from Sprints 5 and 6 awaiting development activation under G-IDX.
4. **Storage Growth:** Notifications do not auto-expire; operational TTL or archival deferred to maintenance phase.

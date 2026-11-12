# Sprint 3 — Groups & Membership Contract

| | |
| --- | --- |
| **Version** | 0.1 (S3-UNIFIED-01, 2026-11-12) |
| **Builds on** | Sprint 1 Auth v0.4 and Sprint 2 Teacher Approval v1.0 — both closed for local development and **not edited** |
| **Implemented in this version** | §A, §B (teacher groups and invitation codes), §G for the teacher routes, §J group indexes (defined; created in `alnajah_test` only) |
| **Contract only** | §C–§F, §H (student identity, registration, membership), §L, §M |

Labels: **IMPLEMENTED** (code + tests) · **DECIDED** (binding, not built yet) · **PLANNED** (direction, details may change) · **OPEN DECISION** (owner, see §N). Decisions are numbered **G-D-nn**.

---

## A. Teacher groups — IMPLEMENTED

**G-D-01.** A group belongs to exactly one approved teacher; a teacher may own many groups. The owner (`teacherId`) is taken **only** from the authenticated session (`req.auth.user._id`), never from the request, and is immutable.

Collection `groups` (explicit name), Mongoose model `Group`:

| Field | Type | Rules |
| --- | --- | --- |
| `_id` | ObjectId | exposed as `id` |
| `teacherId` | ObjectId → `users` | required, immutable; **never returned** |
| `name` | string | trimmed, whitespace collapsed, 3–80 characters, no control character |
| `description` | string \| null | optional; CR/LF → LF, trimmed, blank → `null`, ≤ 500 characters, no control character except LF |
| `code` | string | §B; required, immutable, unique |
| `schemaVersion` | number | `1`, immutable; every query filters on it; **never returned** |
| `createdAt`, `updatedAt` | Date | automatic |

**G-D-02.** No member list is embedded in a group: memberships are a separate collection (§E), so a group document never grows with its students. No lessons, files, quizzes or statuses on groups in this version (no archive/delete either).

Names and descriptions are **plain text**: nothing is HTML-stripped or turned into "safe HTML"; clients render them as text only.

## B. Invitation codes — IMPLEMENTED

**G-D-03.**

| Property | Value |
| --- | --- |
| Generator | `crypto.randomBytes` only (never `Math.random`, time, counters, teacher ids or ObjectIds) |
| Alphabet | `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` — 32 symbols, without the confusable `0 O 1 I` |
| Length | 8 symbols, stored without separators (display: `K7M3-QX9P`) |
| Entropy | 8 × 5 = **40 bits** (≈ 1.1 × 10¹²); each symbol is one random byte `& 31` — exactly uniform |
| Normalisation (future input) | trim, remove spaces and hyphens, upper-case; any symbol outside the alphabet → invalid (no look-alike mapping) |
| Uniqueness | the **unique index `code_1`** — not an application check |
| Collision policy | only a duplicate-key error **on `code_1`** is retried, each time with a fresh code, **at most 5 attempts**; every other error (other duplicate key, connection, validation) is not retried |
| Exhaustion | `500 INTERNAL_SERVER_ERROR` (no internal detail), logged `groups.code_exhausted` |
| Visibility | returned only to the owning teacher (§G); no public code lookup exists yet |
| Recycling | **never**. No deletion and no regeneration exist. Any future archive keeps the document (and therefore the code). A future *physical* deletion requires a permanent code reservation (e.g. a `retiredCodes` collection with its own unique index, checked by the same insert) — uniqueness does **not** survive physical deletion by itself |

**G-D-04 (guard).** Outside `NODE_ENV=test` nothing creates indexes by itself (Sprint 1 R-DB4). Until `code_1` exists, group creation is refused with **`503 SERVICE_UNAVAILABLE`** and nothing is written (otherwise an insert would create an unindexed collection). The check runs once per process and is cached after success. Reads still work.

## C. Student identity — DECIDED / PLANNED

**G-D-05 (DECIDED).** A student has **one** `users` document (`role = student`) and any number of memberships (§E). The account status (`users.status`) describes the **account** only — verified and usable — and is **not** a membership decision: a student rejected by one teacher is still a valid account and may belong to other groups.

PLANNED: account statuses for students follow Sprint 1 §2.2 (`approved` once the email is proven; `suspended` by an admin later). Registration data: full name, email, phone (E.164), password with the Sprint 1 policy — see the open decisions OD-S3-01 … 04.

## D. Student registration — PLANNED (contract only)

Direction: reuse the Sprint 1 v0.4 **email-first** flow (request → verified link → completion), so no student account exists before the mailbox is proven; the group code is entered at completion (or right after login) and creates a **pending membership**, not an approved one. Abuse protections as for teachers (§I). Exact fields, phone uniqueness, minors/guardian consent: **OPEN** (§N).

## E. Membership — DECIDED model, PLANNED endpoints

**G-D-06 (DECIDED).** Collection `memberships`, one document per (group, student):

| Field | Meaning |
| --- | --- |
| `groupId`, `studentId` | immutable |
| `teacherId` | owner of the group, copied at creation for owner-scoped queries; immutable |
| `status` | `pending` → `approved` \| `rejected`; `approved` → `removed` (access revoked) |
| `requestedAt`, `decidedAt`, `decidedBy` | audit of the latest decision (as in Sprint 2) |
| `schemaVersion` | `1` |

Indexes (PLANNED): `{ groupId: 1, studentId: 1 }` **unique** (one membership per student per group — duplicate requests are impossible by construction); `{ groupId: 1, status: 1, requestedAt: -1 }` (teacher's queue); `{ studentId: 1, status: 1 }` (student's groups).

## F. Teacher decisions on students — PLANNED

The teacher who owns the group approves or rejects a pending membership, and may remove an approved one. Same pattern as Sprint 2: one **conditional atomic update** whose filter includes `teacherId` (ownership) and the expected `status`; conflicts → `409`; foreign groups/memberships → `404`. Removal takes effect on the next request (permissions are evaluated per request, §G).

## G. Authorization and isolation

**IMPLEMENTED (teacher routes).** `/api/v1/teacher/*` sits behind `requireAuth → requireRole("teacher") → requireApproved` (Sprint 1 §5.2), mounted once for the router: anonymous `401`; admin, student `403 FORBIDDEN`; pending teacher `403 ACCOUNT_NOT_APPROVED`; rejected/suspended `403 ACCOUNT_REJECTED/SUSPENDED` (session revoked). Every query is filtered by the authenticated teacher's id; a group of another teacher is `404 NOT_FOUND`, byte-identical to a missing one. Creation also requires the teacher's profile (Sprint 1 invariant I-1): missing → `409 TEACHER_PROFILE_MISSING`, nothing written.

**DECIDED (future content).** Access to anything inside a group requires, on every request: `role = student`, account `approved`, **and** an `approved` membership in **that** group — or `role = teacher` owning the group. Never inferred from client state.

## H. Status transitions

| Entity | From → to | By | State |
| --- | --- | --- | --- |
| Group | (create) | owner teacher | IMPLEMENTED; no other transition exists |
| Membership | (request) → `pending` | student with a valid code | PLANNED |
| Membership | `pending` → `approved` / `rejected` | owner teacher | PLANNED |
| Membership | `approved` → `removed` | owner teacher | PLANNED |
| Membership | `rejected`/`removed` → `pending` (re-request) | — | **OPEN** (OD-S3-05) |

## I. API conventions and errors — IMPLEMENTED for groups

Sprint 1 envelopes and field-issue codes; strict bodies (`unrecognized_key`); English `message`, Arabic text chosen by code on the Frontend. `/api/v1/teacher` gets the `/auth` and `/admin` treatment: Origin check, JSON-only writes (`415`), 16 kB bodies (`413`), `Cache-Control: no-store`.

**G-D-07 (rate limits, per authenticated teacher, in memory — OD-05):** reads 120 per minute; group creation 20 per hour; `429 RATE_LIMITED` + `Retry-After`.

**G-D-08 (GET allow-list, documented update of Sprint 1 §2.11.3 S-3):** two read-only, owner-scoped routes are added — `GET /teacher/groups` and `GET /teacher/groups/:id` (signatures `2:/groups`, `2:/groups/:id`). Any further GET route needs its own decision.

### Endpoints (IMPLEMENTED)

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/v1/teacher/groups` | `{ "name": string, "description"?: string \| null }` — nothing else | `201`, `message: "Group created"`, `data: { group }` |
| `GET /api/v1/teacher/groups?page=&pageSize=` | page 1–1000, pageSize 1–50 (default 20), plain integers | `200`, `data: { groups, pagination: { page, pageSize, total, totalPages } }`, newest first (`createdAt`, then `_id`) |
| `GET /api/v1/teacher/groups/:id` | 24-hex id (any case) | `200`, `data: { group }` |

```json
{
  "success": true,
  "data": {
    "group": {
      "id": "6745a1c2e4b0f3a1d2c3b4a5",
      "name": "الرياضيات للصف العاشر",
      "description": "مجموعة تقوية أسبوعية",
      "code": "K7M3QX9P",
      "createdAt": "2026-11-12T09:15:00.000Z",
      "updatedAt": "2026-11-12T09:15:00.000Z"
    }
  },
  "message": "Group created"
}
```

| Error | When |
| --- | --- |
| `400 VALIDATION_ERROR` | body, query or id invalid; unknown field |
| `401` / `403` | §G |
| `404 NOT_FOUND` | missing or foreign group |
| `409 TEACHER_PROFILE_MISSING` | damaged teacher account |
| `413`, `415`, `429` | guards above |
| `500 INTERNAL_SERVER_ERROR` | database failure; code exhaustion |
| `503 SERVICE_UNAVAILABLE` *(new)* | the `code_1` index does not exist yet (G-D-04) |

## J. Indexes

| Collection | Index | Purpose | State |
| --- | --- | --- | --- |
| `groups` | `code_1` **unique** | the code invariant | defined (`src/modules/groups/group-indexes.ts`); built in `alnajah_test` |
| `groups` | `teacherId_1_createdAt_-1__id_-1` | owner list, exact sort | same |
| `memberships` | see §E | | PLANNED |

They are **separate from `AUTH_INDEXES`**: the admin bootstrap's readiness check and the default `db:ensure-indexes` keep their Sprint 1/2 scope. New option: `npm run db:ensure-indexes -- --scope groups` (preview) / `--scope all`.

**Development database — executed 2026-11-12 with the owner's explicit approval (S3-UNIFIED-02):** the two indexes exist in `alnajah_dev` (empty `groups` collection created by MongoDB with them). The procedure, for any other database: from `back/`, `npm run db:ensure-indexes -- --scope groups` (preview: two `missing` indexes on an absent collection), then `npm run db:ensure-indexes -- --scope groups --execute --confirm-database alnajah_dev`, then the preview again (two `exists`). Read-only before and after: users unchanged. Until then group creation in `alnajah_dev` answers `503` (G-D-04).

## K. Concurrency

IMPLEMENTED: concurrent creations get distinct codes (unique index + retry on code collisions only); a single request creates at most one group. **No idempotency key:** two independent identical requests create two groups (a retried submit is the client's concern; the UI disables the button while sending). PLANNED: membership requests are idempotent by the unique `(groupId, studentId)` index; decisions are conditional atomic updates (§F).

## L. Future content ownership — PLANNED

Lessons, videos, PDFs, quizzes, assignments and discussions belong to **one group** (`groupId`) and are created only by its owner. Reads follow §G. Files are never served from a public path without a per-request authorization check. Details per module in later contracts.

## M. Frontend integration — IMPLEMENTED for teacher groups (S3-UNIFIED-02, see `docs/sprint3-frontend-teacher-groups.md`)

Teacher area navigation with "مجموعاتي"; groups list (paginated, empty state "لم تنشئ أي مجموعة بعد."); create form (name 3–80, optional description ≤ 500 with counter); details page; the code displayed as `XXXX-XXXX` in an LTR island, with a copy button ("نسخ الرمز" → "تم نسخ الرمز") and a note that the code lets students request to join; loading, validation, `409`, `429`, `503` ("إنشاء المجموعات غير متاح حاليًا") and network states; Arabic only, RTL, Cairo, existing components, 320–1440 px, keyboard and screen-reader support. New error code for the Frontend catalogue: `SERVICE_UNAVAILABLE` (and the existing `TEACHER_PROFILE_MISSING`).

## N. Open decisions (owner)

| Id | Question | Recommendation |
| --- | --- | --- |
| OD-S3-01 | Student registration: email-first like teachers, with the code at completion? | Yes — reuse v0.4 |
| OD-S3-02 | Student phone: required? unique? visible to the teacher? | Required, not unique (OD-06), visible to the group's teacher only after approval |
| OD-S3-03 | Minors: age, guardian consent, terms (OD-10) | Decide before student registration |
| OD-S3-04 | Which student fields the teacher sees for a pending request | Name and email only |
| OD-S3-05 | Re-request after rejection or removal; cooldown | Allowed after 24 h, same document back to `pending` |
| OD-S3-06 | Group archive, code regeneration (old codes stay reserved) | Later; never recycle |
| OD-S3-07 | Student leaving a group by itself | Allowed (`removed` by the student) |
| OD-S3-08 | Membership notifications by email (through `MailService`) | Yes, after commit, as TA-D-08 |
| OD-S3-09 | Code-entry abuse limits (per IP / per account) | e.g. 10 attempts per hour per account and per IP, generic "invalid code" error |
| OD-S3-10 | Unique group names per teacher? | No (not required) |

# Sprint 3 — Groups & Membership Contract

| | |
| --- | --- |
| **Version** | 0.2 (Sprint 3 completion, 2026-11-13) — owner decisions OD-S3-01 … 12 **OWNER APPROVED**; §P binding · **Sprint 3 CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT — NOT PRODUCTION READY (2026-11-14)** |
| **Builds on** | Sprint 1 Auth v0.4 and Sprint 2 Teacher Approval v1.0 — both closed for local development and **not edited** |
| **Implemented in this version** | §A, §B (teacher groups and invitation codes), §G, §J; **§P adult student registration and memberships (IMPLEMENTED · TESTED, 2026-11-13 — evidence `docs/sprint3-final-verification.md`)** |
| **Contract only** | §L (future content). Student registration and membership: §P (binding; implementation status in `docs/sprint3-implementation-status.md`) |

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
| `studentProfiles` | `userId_1` **unique** | one profile per student | defined (`src/modules/memberships/membership-indexes.ts`); built in `alnajah_test`; **created in `alnajah_dev` 2026-11-13 with the owner's approval** |
| `memberships` | `groupId_1_studentId_1` **unique**, `groupId_1_status_1_requestedAt_-1__id_-1`, `studentId_1_requestedAt_-1__id_-1` | one document per pair; teacher queue; student list | same (`--scope memberships`) |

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

**Status of §N (S3-UNIFIED-03):** every recommendation above was a **proposal**.

**Status of §N (2026-11-13): OWNER APPROVED.** The owner approved OD-S3-01 … 12 with the wording of §P.1, which **supersedes** the recommendations above where they differ (phone optional, pending request shows name + masked email, age policy). Legal review: **PENDING**.

---

## O. Student registration & membership — PROPOSAL (S3-UNIFIED-03) · superseded by §P

_Added in S3-UNIFIED-03 as a proposal. The owner decided §O.10 on 2026-11-13; the binding design is §P. Where §O and §P differ, §P wins (kept for history)._

### O.1 What exists today (audited)

| Item | Fact |
| --- | --- |
| Role | `student` exists in `USER_ROLES`; `requireRole("student")` works; the Frontend has a `/student` placeholder and its guard |
| Account status | Sprint 1 §2.2 (DECIDED): a student account becomes `approved` once its email is proven; Sprint 2 never applies teacher approval to students |
| Email-first flow | v0.4: `pendingRegistrations` (`role` enum **`["teacher"]` only**, unique email, token hash, TTL) → `verify-email` (check) → `complete-registration` (teacher-specific: `users` + `teacherProfiles`, compensation instead of transactions) |
| Email uniqueness | `users.email` is unique across **all** roles: one email = one identity |
| Groups | `groups` with unique `code_1` (IMPLEMENTED); no membership code |
| Database | standalone `mongod`: **no multi-document transactions** |

### O.2 Proposed lifecycle (depends on OD-S3-01, -02, -03)

1. `POST /auth/student/register { email }` → `202`, generic answer (same anti-enumeration rules as Sprint 1 §4.1); a `pendingRegistrations` record with `role: "student"`.
2. Single-use emailed link → `POST /auth/verify-email { token }` (existing, returns `role: "student"`).
3. `POST /auth/student/complete-registration { token, fullName, password, [phone], groupCode }`:
   1. validate everything **without writing** — token valid, password policy, **group code exists** (else `400` field issue on `groupCode`, generic);
   2. insert the `users` document (`role: "student"`, `status: "approved"`, `emailVerifiedAt`, `schemaVersion: 1`) — a duplicate email → `409 EMAIL_ALREADY_REGISTERED`, nothing else written;
   3. consume the token (delete the pending record);
   4. insert the `pending` membership (§O.3).
   Response `201 { user, membership }`; no session (login afterwards, as teachers).
4. The student logs in, sees "طلبك قيد مراجعة المعلم" for that group.
5. The owning teacher approves or rejects (§O.6).
6. An `approved` membership grants access to **that group only**; other groups need their own approved membership.
7. An existing student joins another group with `POST /student/memberships { groupCode }` (no new account).

**Partial failure (no transactions):** the account is the primary write, the membership the secondary. If step 3.4 fails after 3.2, the account stays valid and the response is `201` with `membership: null` plus a flag; the student re-enters the code from "join a group" (idempotent by the unique index). No compensation deletes a created user. If 3.3 fails after 3.2, the next attempt with the same token sees the email taken (`409`) and the sweeper/TTL removes the pending record — same pattern as v0.4.

### O.3 Membership model (PROPOSED)

Collection `memberships`:

| Field | Type | Rule |
| --- | --- | --- |
| `groupId` | ObjectId | immutable |
| `studentId` | ObjectId | immutable; always the session's user |
| `teacherId` | ObjectId | the group owner at creation; immutable; used to scope every teacher query |
| `status` | `pending` \| `approved` \| `rejected` \| `removed` | no other value without a decision |
| `requestedAt` | Date | set on (re-)request |
| `statusChangedAt` | Date \| null | |
| `statusChangedBy` | ObjectId \| null | teacher or the student itself (leaving); never returned to students |
| `statusReason` | string \| null | rejection only, ≤ 500, Arabic (as TA-D-06) — only if OD-S3-05/-08 keep it |
| `schemaVersion` | 1 | |
| timestamps | | |

Indexes: `groupId_1_studentId_1` **unique** (one document per pair, ever — re-requests reuse it, OD-S3-05); `teacherId_1_status_1_requestedAt_-1` (teacher queue); `studentId_1_status_1` (student's groups). Created like the group indexes: test database automatically, development only after owner approval.

Transitions — each one **conditional atomic update** with the expected status (and owner) in the filter:

| From → to | Actor | Filter |
| --- | --- | --- |
| (none) → `pending` | student | insert; duplicate pair → idempotent answer with the existing state |
| `pending` → `approved` / `rejected` | owning teacher | `{ _id, teacherId, status: "pending" }` |
| `approved` → `removed` | owning teacher, or the student (leave, OD-S3-07) | `{ _id, status: "approved", teacherId \| studentId }` |
| `pending` → `removed` | student withdraws | `{ _id, studentId, status: "pending" }` |
| `rejected` / `removed` → `pending` | student re-request | **OPEN** (OD-S3-05) |

### O.4 Group code on the student side

Normalisation `normalizeGroupCode` (IMPLEMENTED helper): trim, drop spaces/hyphens, upper-case, refuse any symbol outside the alphabet. Lookups are **exact on the unique index**; there is no search, prefix match or listing. Errors are generic ("رمز المجموعة غير صحيح") — the same for a malformed and an unknown code, and the response never reveals the group's name or owner before a membership exists. Abuse limits (OD-S3-09): per account and per IP, failures counted; a valid code that already has the student's membership answers idempotently. **Knowing a code never grants access:** only an `approved` membership does. 40 bits + limits make guessing impractical; archived groups (OD-S3-06) would answer like unknown codes.

### O.5 Authorization

| Actor | May | Never |
| --- | --- | --- |
| Teacher (approved) | list/decide memberships of **own** groups (`teacherId` in every filter); remove members | see other teachers' groups or students; see a student's data beyond OD-S3-04 |
| Student (approved account) | create own membership requests; list own memberships; withdraw/leave; read group content only with an `approved` membership in that group | see other students; see a group's details before approval (beyond name after a valid code — OD-S3-04) |
| Admin | nothing in groups/memberships unless a later contract grants it | implicit content access |
| Anonymous | register (email step) only | any group, membership or student data |

All checks in the backend, per request (S-6 pattern).

### O.6 Concurrency and recovery

| Case | Outcome |
| --- | --- |
| Two simultaneous join requests (same student, same group) | unique `(groupId, studentId)`: one insert wins, the other returns the existing membership (idempotent `200`) |
| Approve vs reject, two tabs/teachers | conditional update on `status: "pending"`: one wins, the other `409 MEMBERSHIP_STATUS_CONFLICT` with the current status |
| Leave vs approve | both conditional: whichever matches first wins; the other `409` |
| One student, many groups | independent documents; no global status touched |
| Duplicate registration completion | unique `users.email` → `409`; token single-use |
| Membership insert fails after account creation | §O.2 recovery (no deletion of the account) |
| Notification failure | never undoes the decision (TA-D-08 rule) |

Idempotency: join (by the unique pair); decisions (conditional updates → `409` on repeats). Registration completion is not idempotent by design (a second call is `409`).

### O.7 Notifications (PROPOSED, OD-S3-08)

`MailService.sendMembershipDecisionEmail` (approval / rejection), Arabic RTL, after the committed update, from the persisted records, failures logged by ids and never undoing the decision; local outbox in development; production blocked by OD-03.

### O.8 Privacy and minors (OD-S3-03 — decision required)

The platform may serve school-age students. **No legal assessment has been made and none is assumed**: whether parental consent is needed, and from which age, depends on the jurisdictions served and must be confirmed by the owner (with legal advice). Options:

| Option | Description | Data collected | Note |
| --- | --- | --- | --- |
| A | Self-registration only for students the owner confirms may register themselves (e.g. university or an age the owner validates legally); younger students are not admitted yet | name, email, password (+ phone if OD-S3-02) | smallest scope; needs an attestation question, not a birth date |
| B | Guardian-managed account: a guardian registers and consents, the student uses it | + guardian email (verified) | adds a guardian identity and consent records |
| C | Teacher/school-provisioned accounts; consent handled offline by the school | minimal online data | needs a provisioning flow and an admin/teacher agreement |

**Recommended privacy-focused path:** decide the target audience first; start with Option A if acceptable; collect no birth date and no guardian data "just in case"; phone optional unless a concrete use exists; teachers see the minimum (OD-S3-04); define access/deletion requests and retention (account deletion removes memberships; decision logs keep ids only). **Student registration code is not written until OD-S3-03 is decided.**

### O.9 Proposed endpoints (PROPOSED — none exists)

| Method and path | Who | Body | Success | Main errors |
| --- | --- | --- | --- | --- |
| `POST /auth/student/register` | anyone | `{ email }` | `202` generic | 400, 429 |
| `POST /auth/verify-email` | anyone | `{ token }` (existing) | `200 { email, role: "student" }` | 400 token |
| `POST /auth/student/complete-registration` | token holder | `{ token, fullName, password, phone?, groupCode }` | `201 { user, membership }` | 400 (field issues incl. `groupCode`), 409, 429 |
| `GET /student/memberships?status=&page=` | student | — | `200 { memberships, pagination }` (group name, status, dates) | 401, 403 |
| `POST /student/memberships` | student | `{ groupCode }` | `201` new / `200` existing | 400 generic code error, 429 |
| `POST /student/memberships/:id/leave` | student | `{}` | `200` | 404, 409 |
| `GET /teacher/groups/:id/memberships?status=&page=` | owning teacher | — | `200` (fields per OD-S3-04) | 404 foreign group |
| `POST /teacher/memberships/:id/approve` | owning teacher | `{}` | `200` | 404, 409 |
| `POST /teacher/memberships/:id/reject` | owning teacher | `{ reason? }` (if kept) | `200` | 400, 404, 409 |
| `POST /teacher/memberships/:id/remove` | owning teacher | `{}` | `200` | 404, 409 |

Conventions: Sprint 1 envelopes, strict Zod bodies, Origin/JSON/16 kB/`no-store`, per-user limits, foreign ids `404`, pagination 20/50 bounded, POST-only state changes; new GET routes need their documented S-3 extension. New error code candidates: `MEMBERSHIP_STATUS_CONFLICT`, `INVALID_GROUP_CODE` (or `VALIDATION_ERROR` on `groupCode`).

### O.10 Owner decision matrix

| Id | Exact question | Current assumption | Recommended MVP | Alternative | Security / privacy impact | Implementation changes | Blocks student coding | Owner approval |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| OD-S3-01 | Email-first registration with the code at completion? | v0.4 pattern | Yes (§O.2) | code at the first step | email proof before any account; code checked before writes | `pendingRegistrations.role` += `student`; student completion service | **Yes** | **OWNER APPROVED** (2026-11-13) |
| OD-S3-02 | Phone: required? unique? who sees it? | required, not unique | **optional**, not unique, never shown to teachers until a need is decided | required | less personal data | schema field + validation | Yes (fields) | **OWNER APPROVED** (2026-11-13) |
| OD-S3-03 | Minors, guardian consent, terms | none | decide audience; Option A (§O.8) | B or C | legal and child-privacy risk | possibly guardian identity, consent records | **Yes — hard gate** | **OWNER APPROVED** (2026-11-13) |
| OD-S3-04 | What a teacher sees of a pending request | name + email | name only (email after approval) | name + email | data minimisation | mapper allow-list | Yes (API shape) | **OWNER APPROVED** (2026-11-13) |
| OD-S3-05 | Re-request after rejection/removal; cooldown | 24 h, same document | allowed after 24 h, same document | never / teacher re-invites | spam vs. fairness | transition + timer | Yes (transitions) | **OWNER APPROVED** (2026-11-13) |
| OD-S3-06 | Group archive / code regeneration | later; never recycle | later (not needed for MVP) | now | code leak response | archive state, reserved codes | No | **OWNER APPROVED** (2026-11-13) |
| OD-S3-07 | Student may leave a group | allowed | allowed | via teacher only | student autonomy | one transition | Partly | **OWNER APPROVED** (2026-11-13) |
| OD-S3-08 | Membership decision emails | after commit | yes, after commit | in-app only | reveals group to inbox | MailService method | No (can follow) | **OWNER APPROVED** (2026-11-13) |
| OD-S3-09 | Code-entry abuse limits | 10/h per account and IP | 10 failures/h per account and per IP, generic error | stricter | enumeration resistance | limiters | Yes | **OWNER APPROVED** (2026-11-13) |
| OD-S3-10 | Unique group names per teacher | no | no | yes | none | index | No | **OWNER APPROVED** (2026-11-13) |
| OD-S3-11 *(new)* | One email = one identity across roles (a teacher's email cannot also register as a student)? | follows `users.email` unique | keep (separate addresses per role) | multi-role accounts | role confusion avoided | none | Yes (clarity) | **OWNER APPROVED** (2026-11-13) |
| OD-S3-12 *(new)* | Is a rejection reason sent/shown to students? | as TA-D-06 | optional Arabic reason, shown to the student | no reason | teacher-written text reaches the student | field + template | Partly | **OWNER APPROVED** (2026-11-13) |

**Gate (S3-UNIFIED-03):** OD-S3-01, -02, -03, -04, -05, -09, -11 had to be decided before any student backend code; OD-S3-03 was a hard gate. **All decided 2026-11-13 (§P.1).** OD-S3-03 opens the **adult** path only; minor registration stays closed.

---

## P. Student registration & membership — OWNER APPROVED (binding, adult-only local MVP)

_Added 2026-11-13. Detailed lifecycle, recovery, transitions, limits and indexes: `docs/sprint3-student-implementation-plan.md` (part of this contract). Implementation state per item: `docs/sprint3-implementation-status.md`._

### P.1 Owner decisions (OWNER APPROVED 2026-11-13)

| Id | Decision | Status |
| --- | --- | --- |
| OD-S3-01 | Student email-first registration; group code during completion; a separate, consent-gated minor flow | OWNER APPROVED · adult path IMPLEMENTED · TESTED · minor flow **not built (DEFERRED / BLOCKED)** |
| OD-S3-02 | Phone **optional**, not globally unique, not visible to teachers by default | OWNER APPROVED · IMPLEMENTED · TESTED |
| OD-S3-03 | 18+: self-registration within the release safeguards · 13–17: verified consent of a legally authorized guardian required **before** completion · under 13: independent self-registration prohibited; guardian-managed accounts need separate implementation · **all minor registration disabled** until safeguards and legal review are complete | OWNER APPROVED · minor paths closed at the API (IMPLEMENTED · TESTED) · LEGAL REVIEW PENDING · PRODUCTION BLOCKER (age assurance, guardian consent) |
| OD-S3-04 | A pending request exposes the student's name and **masked** email only — never phone, guardian details or consent evidence | OWNER APPROVED · IMPLEMENTED · TESTED |
| OD-S3-05 | A rejected membership may re-apply after **24 hours**, reusing the same document; teacher removal never allows automatic rejoining | OWNER APPROVED · IMPLEMENTED · TESTED |
| OD-S3-06 | Group archive and code regeneration deferred; codes are never reused | OWNER APPROVED · DEFERRED |
| OD-S3-07 | A student can leave a group; leaving revokes group access immediately | OWNER APPROVED · IMPLEMENTED · TESTED (re-request after leaving: SAFE DEFAULT, plan §5) |
| OD-S3-08 | Arabic membership decision emails; persist the decision first, notify second | OWNER APPROVED · IMPLEMENTED · TESTED (local outbox; no provider — OD-03) |
| OD-S3-09 | Failed code attempts: 10 per hour per account **and** 10 per hour per IP (independent budgets); pre-registration attempts protected too | OWNER APPROVED · IMPLEMENTED · TESTED (in memory — PRODUCTION BLOCKER for multi-instance) |
| OD-S3-10 | Group names may repeat; codes globally unique | OWNER APPROVED · IMPLEMENTED (S3-01) |
| OD-S3-11 | One email = one user identity and one role | OWNER APPROVED · IMPLEMENTED (unique `users.email`) · TESTED |
| OD-S3-12 | Rejection reason optional, Arabic plain text, ≤ 500 characters | OWNER APPROVED · IMPLEMENTED · TESTED |

Approval of a policy is **not** authorisation to open minor registration, to enable student registration in production, or to write to `alnajah_dev`.

### P.2 Release gate and age paths

`STUDENT_REGISTRATION_ENABLED` (default `false`, refused with `NODE_ENV=production`) — plan §2. Request field `ageCategory`: `adult` \| `minor_13_17` \| `under_13`, required at `register` and `complete-registration`; only `adult` proceeds; the others → `403 STUDENT_REGISTRATION_UNAVAILABLE` (`details.reason: "age_not_supported"`), gate closed → same code (`reason: "disabled"`). Stored: `ageCategory: "adult"`, `ageAssurance: "self_declared"` — never called verified.

### P.3 API (prefix `/api/v1`)

| Method and path | Who | Body / query | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /auth/student/registration-status` | anyone | — | `200 { enabled, allowedAgeCategories }` | 429 |
| `POST /auth/student/register` | anyone | `{ email, ageCategory }` | `202 { accepted: true }` (generic) | 400, 403 `STUDENT_REGISTRATION_UNAVAILABLE`, 429 |
| `POST /auth/verify-email` | anyone | `{ token }` | `200 { email, role: "teacher" \| "student" }` | 400 token, 403 (student link, gate closed), 429 |
| `POST /auth/student/complete-registration` | token holder | `{ token, ageCategory, fullName, password, phone?, groupCode }` | `201 { user, membership, membershipStatus }` | 400 (fields, token, `INVALID_GROUP_CODE`), 403, 409 `EMAIL_ALREADY_REGISTERED`, 429, 503 |
| `GET /student/memberships?status=&page=&pageSize=` | approved student | status optional | `200 { memberships, pagination }` | 400, 401, 403, 429 |
| `POST /student/memberships` | approved student | `{ groupCode }` | `201` new · `200` existing pending/approved or accepted re-request | 400 `INVALID_GROUP_CODE`, 409 `MEMBERSHIP_REAPPLICATION_TOO_EARLY` / `MEMBERSHIP_REJOIN_NOT_ALLOWED` / `STUDENT_PROFILE_MISSING`, 429, 503 |
| `POST /student/memberships/:id/leave` | approved student | `{}` | `200 { membership }` | 404, 409 `MEMBERSHIP_STATUS_CONFLICT` |
| `GET /teacher/groups/:id/memberships?status=&page=&pageSize=` | owning teacher | status default `pending` | `200 { memberships, pagination, capacity: { approved, max } }` | 400, 404 (missing or foreign group) |
| `POST /teacher/memberships/:id/approve` | owning teacher | `{}` | `200 { membership }` | 404, 409 (`MEMBERSHIP_STATUS_CONFLICT`, `GROUP_CAPACITY_REACHED`) |
| `POST /teacher/memberships/:id/reject` | owning teacher | `{ reason?: string \| null }` | `200 { membership }` | 400, 404, 409 |
| `POST /teacher/memberships/:id/remove` | owning teacher | `{}` | `200 { membership }` | 404, 409 |

Conventions: Sprint 1 envelopes and field-issue codes; strict bodies (`studentId`, `teacherId`, `status`, `groupId`, `role`, `guardian*`, `consent*`, `birthDate` … → `unrecognized_key`); Origin check, JSON-only writes, 16 kB bodies and `no-store` on `/student` as on `/teacher`; foreign ids → `404` identical to missing ones; pagination 20 (max 50, page ≤ 1000), newest first with `_id` as tie-breaker.

**Documented S-3 GET allow-list extension (G-D-09):** `GET /auth/student/registration-status` (public, no data), `GET /student/memberships` (own data only), `GET /teacher/groups/:id/memberships` (owner only). All read-only.

### P.4 Response shapes (allow-lists)

- Student view of a membership: `{ id, status, requestedAt, statusChangedAt, rejectionReason (rejected only), removedBy (removed only), reapplyAvailableAt (rejected / left only), group: { id, name } }` — never the group code, description, owner, other members, `teacherId` or `statusChangedBy`.
- Teacher view: `{ id, status, requestedAt, statusChangedAt, rejectionReason, removedBy, student: { fullName, maskedEmail } }` — never phone, email in clear, `studentId`, guardian or consent data, hashes, tokens.

### P.5 New error codes (each with Arabic Frontend text)

`STUDENT_REGISTRATION_UNAVAILABLE` (403) · `GROUP_CAPACITY_REACHED` (409, `details.max`, §P.8) · `INVALID_GROUP_CODE` (400) · `MEMBERSHIP_STATUS_CONFLICT` (409, `details.status`) · `MEMBERSHIP_REAPPLICATION_TOO_EARLY` (409, `details.retryAfterSeconds`, `details.availableAt`) · `MEMBERSHIP_REJOIN_NOT_ALLOWED` (409) · `STUDENT_PROFILE_MISSING` (409). Existing codes are reused for everything else (`SERVICE_UNAVAILABLE` for index readiness, `RATE_LIMITED`, `NOT_FOUND`, …).

### P.6 Implementation notes (2026-11-13)

- The group-creation limiter (G-D-07, 20/h) now applies to `POST /teacher/groups` only; membership decisions have their own budget (60/min per teacher), student writes 30/h, student reads 120/min.
- Safe defaults for undecided cases: `docs/sprint3-final-verification.md` §2.
- Development database: the four indexes of §J are **not** created in `alnajah_dev`; the exact plan awaits the owner (final verification §7).

### P.8 Group capacity — 200 approved students per group (owner requirement S3-GROUP-CAPACITY-200, 2026-11-13) — IMPLEMENTED · TESTED

**G-D-10.** A group holds at most **200 approved memberships**. Pending, rejected and removed memberships do not count. Other groups are independent.

| Aspect | Rule |
| --- | --- |
| Mechanism | `groups.seats`: a bounded array (≤ 200) of `{ membershipId, reservedAt }`, never returned by any API. Approval = (1) reserve a seat with ONE conditional update that matches only while position 200 is empty, then (2) the conditional `pending → approved` update. Single-document atomicity, no transaction. |
| Concurrency | of any number of simultaneous approvals at most `200 − approved` succeed; the others → `409 GROUP_CAPACITY_REACHED` (`details.max: 200`); the same membership approved twice uses one seat |
| Release | leaving (student) and removal (teacher) pull the seat right after the membership update |
| Failure recovery | approval update fails → the seat is released unless the membership is approved; a failed release / crash leaves a **stale** seat — the limit becomes stricter, never higher. Stale seats (membership not approved, older than 10 minutes) are reclaimed automatically when a group looks full; the pull is conditional on `reservedAt`, so a seat refreshed meanwhile is kept |
| Teacher UI | the students page shows "الطلاب المقبولون: X من 200" (the real count of approved memberships), a bar, a "full" notice, and disables "قبول" when full; the server decides in every case |
| Schema / indexes | new optional field `groups.seats` (absent on older groups = no seat; no migration). **No new index**: every seat operation targets one group by `_id` |
| Notifications | no email for a refused (`409`) approval |

### P.9 Owner decisions recorded 2026-11-13 (S3-FINAL-CLOSURE)

- **Development indexes (§J, `--scope memberships`): NOT authorized** ("لا أأذن الآن"). Nothing was created in `alnajah_dev`.
- **S3-FINAL-CLOSURE-RESUME (same day): the owner authorized the exact four indexes — executed and verified** (final verification §7); the five safe defaults were each shown in full and **accepted** ("أقبله").
- **Safe defaults of `docs/sprint3-final-verification.md` §2: NOT accepted yet** ("لا أقبلها الآن"); they stay implemented as SAFE DEFAULTS pending a decision.
- **Re-request after a voluntary departure:** recorded as the owner's restrictive policy — 24-hour wait, a new `pending` request, teacher approval required, no automatic access.
- **New mandatory requirement:** 200 approved students per group (§P.8). Sprint 3 closure is postponed until the owner approves the closure assumptions.

- **Closure (2026-11-14):** M-02 PASSED (owner-attested manual test); the owner explicitly approved closing Sprint 3 as CLOSED FOR ADULT-ONLY LOCAL DEVELOPMENT — NOT PRODUCTION READY. Minor registration, guardian consent, age assurance and legal review remain unresolved (`docs/sprint3-final-verification.md` §15).

### P.7 Not in Sprint 3

Minor registration, guardian consent, age verification, group content and its authorization middleware, archive/regeneration, Redis, a mail provider, deployment.

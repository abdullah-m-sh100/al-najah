# Sprint 2 — Teacher Approval Contract

| | |
| --- | --- |
| **Version** | 1.0 (S2-UNIFIED-03, 2026-11-11) |
| **Builds on** | Sprint 1 Auth Contract v0.4 (`sprint1-auth-contract.md`), **not edited**. Everything not stated here — envelopes, validation issue codes, cookies, CSRF, sessions, `requireAuth` — is exactly Sprint 1. |
| **Scope** | The first admin lists teachers, views one, approves or rejects a teacher waiting for approval. Backend only; the admin screens are S2-UNIFIED-04. |
| **Out of scope** | Suspension, reinstatement, re-opening a rejected application, notifications, creating admins, a decision history. |

Decisions of this contract are numbered **TA-D-nn**.

---

## 1. Admin authorization

- Every route of this contract is mounted under `/api/v1/admin` behind **`requireAuth → requireRole("admin") → requireApproved`**, applied once to the whole admin router, so a later route cannot forget it (Sprint 1 §5.2 admin stack, with `requireApproved` added as defence in depth — admins are always `approved`).
- A valid session alone is **not** enough: role and status are loaded from the database on every request (Sprint 1 S-6). Nothing the client sends — a header, a query parameter, a cookie other than the session cookie, a body field — can change who the caller is or what role it has.

| Caller | Answer |
| --- | --- |
| No / unknown session cookie | `401 UNAUTHENTICATED` |
| Expired or revoked session | `401 SESSION_EXPIRED` |
| Student, teacher (any status) | `403 FORBIDDEN` |
| Admin | authorized |

A teacher can therefore never approve or reject anyone, itself included. There is no public admin API.

## 2. Teacher status lifecycle

The canonical values are the existing `users.status` enum (Sprint 1 §2.2), unchanged: `pending_verification`, `pending_approval`, `approved`, `rejected`, `suspended`. **No value was added (TA-D-02).** Approval state lives only in `users.status`; `teacherProfiles` holds no status.

## 3. Allowed transitions (TA-D-03)

| From | To | By | Implemented |
| --- | --- | --- | :---: |
| `pending_approval` | `approved` | admin, `POST …/approve` | ✅ |
| `pending_approval` | `rejected` | admin, `POST …/reject` | ✅ |
| `approved` | `suspended` | — | ❌ separate decision |
| `suspended` | `approved` | — | ❌ separate decision |
| `rejected` | `pending_approval` (re-open) | — | ❌ OD-08 |
| `approved` → `rejected`, `rejected` → `approved`, `approved` → `pending_approval` | — | — | ❌ not allowed |

Sprint 1 §2.2 lists the last Sprint 2 transitions as *allowed*; this contract implements only the first two. There is no conflict: the others stay defined but unbuilt until a business decision. Any decision on a teacher who is not `pending_approval` is `409 TEACHER_STATUS_CONFLICT` and changes nothing.

## 4. Endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/admin/teachers` | List teachers (filter, pagination) |
| `GET /api/v1/admin/teachers/:id` | One teacher's safe details |
| `POST /api/v1/admin/teachers/:id/approve` | `pending_approval` → `approved` |
| `POST /api/v1/admin/teachers/:id/reject` | `pending_approval` → `rejected` |

Request rules inherited from Sprint 1 and enforced on `/api/v1/admin` exactly as on `/api/v1/auth`:

- Origin check for every POST (§2.11.2): foreign `Origin` → `403 ORIGIN_NOT_ALLOWED`; no `Origin` and no `Referer` but a session cookie → `403`.
- Every POST needs `Content-Type: application/json` (`415 UNSUPPORTED_MEDIA_TYPE` otherwise), body ≤ 16 kB (`413 PAYLOAD_TOO_LARGE`).
- Every response carries `Cache-Control: no-store`.
- State changes are POST only. A GET on an action path is `404 NOT_FOUND` (S-4).
- **TA-D-07 — extension of Sprint 1 §2.11.3 S-3 (GET allow-list).** The allow-list grows by exactly the two read-only routes `GET /admin/teachers` and `GET /admin/teachers/:id` (signatures `2:/teachers`, `2:/teachers/:id`). They write nothing (S-1); a session renewal on them is the same caller-own-session renewal as any authenticated request (S-2); there is no method override and every action path answers `404` to GET (S-4). The AC-CSRF-09 test lists them. **This decision is the documented update that S-3 requires for any new GET route**; it is recorded here because the Sprint 1 contract is frozen at v0.4, and it is an authorized extension only for these two admin-only, read-only routes — any further GET route needs its own documented decision.
- `:id` is a 24-character hexadecimal id (any letter case); anything else → `400 VALIDATION_ERROR`, `path: "id"`, `code: "invalid_format"`.
- Only Sprint 1 documents (`schemaVersion: 1`) are read or changed (§6.5). A legacy document is invisible: `404`.

### 4.1 `GET /admin/teachers`

| Query | Values | Default |
| --- | --- | --- |
| `status` | `pending_approval` \| `approved` \| `rejected` \| `suspended` | absent = every teacher status |
| `page` | integer 1–1000, written plainly (`1`, not `01`, `1.5`, `-1`) | `1` |
| `pageSize` | integer 1–50 | `20` |

Unknown parameter → `unrecognized_key`; a repeated parameter → `invalid_enum` / `invalid_type`; out of range → `out_of_range`; malformed number → `invalid_format`. There is no way to request an unlimited list.

Order: **newest registration first** (`createdAt` descending), ties broken by `id` descending — stable across pages. Supported by the existing index `{ role: 1, status: 1, createdAt: -1 }` (Sprint 1 §6.1, "Admin pending teachers queue").

```http
GET /api/v1/admin/teachers?status=pending_approval&page=1&pageSize=20
```

```json
{
  "success": true,
  "data": {
    "teachers": [
      {
        "id": "6745a1c2e4b0f3a1d2c3b4a5",
        "fullName": "أحمد محمود علي",
        "email": "ahmed@example.com",
        "status": "pending_approval",
        "createdAt": "2026-11-10T09:15:00.000Z",
        "statusChangedAt": null,
        "teacherProfile": { "subjects": ["الرياضيات"], "gradeLevels": ["grade_10", "grade_11"], "yearsOfExperience": 8 }
      }
    ],
    "pagination": { "page": 1, "pageSize": 20, "total": 1, "totalPages": 1 }
  },
  "message": "Success"
}
```

`teacherProfile` is `null` when the profile is missing (a data-integrity problem the admin must be able to see). A page past the end returns `teachers: []` with the real `total`.

### 4.2 `GET /admin/teachers/:id`

```json
{
  "success": true,
  "data": {
    "teacher": {
      "id": "6745a1c2e4b0f3a1d2c3b4a5",
      "fullName": "أحمد محمود علي",
      "email": "ahmed@example.com",
      "phone": "+201012345678",
      "status": "pending_approval",
      "emailVerified": true,
      "createdAt": "2026-11-10T09:15:00.000Z",
      "lastLoginAt": "2026-11-10T09:20:00.000Z",
      "statusChangedAt": null,
      "statusReason": null,
      "teacherProfile": {
        "subjects": ["الرياضيات"],
        "gradeLevels": ["grade_10", "grade_11"],
        "yearsOfExperience": 8,
        "bio": "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية."
      }
    }
  },
  "message": "Success"
}
```

Unknown id, an admin's id, a student's id, a legacy teacher → **`404 NOT_FOUND`**, the same body for all (TA-D-09: the endpoint does not reveal which ids exist under another role). `statusReason` is shown only for `rejected` / `suspended`.

### 4.3 `POST /admin/teachers/:id/approve`

Body: `{}` (no field is accepted; anything else is `unrecognized_key`). Response `200`, `message: "Teacher approved"`, `data: { teacher }` (the §4.2 shape, now `status: "approved"`, `statusReason: null`, `statusChangedAt` set).

### 4.4 `POST /admin/teachers/:id/reject`

```json
{ "reason": "البيانات المقدمة غير مكتملة. يرجى التواصل مع الإدارة." }
```

`reason` (TA-D-06, the OD-08 default): optional; absent or `null` = no reason. Otherwise trimmed (CR/LF normalised to LF), **1–500 characters**, no control character except a line feed, and it **must contain Arabic letters** (the platform is Arabic-only and the teacher reads this text verbatim). Issue codes: `too_short`, `too_long`, `invalid_format`, `invalid_type`. The admin screen must say that the teacher will see it.

Response `200`, `message: "Teacher rejected"`, `data: { teacher }` (`status: "rejected"`, `statusReason` as stored).

## 5. Errors

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Bad query, id or body (Sprint 1 §3.3 field issues) |
| `UNAUTHENTICATED` / `SESSION_EXPIRED` | 401 | §1 |
| `FORBIDDEN` | 403 | Not an admin |
| `ORIGIN_NOT_ALLOWED` | 403 | CSRF origin check |
| `NOT_FOUND` | 404 | No Sprint 1 teacher with this id; unknown route; GET on an action path |
| **`TEACHER_STATUS_CONFLICT`** *(new)* | 409 | The teacher is not `pending_approval` (already decided, or lost a race). `details: { "status": "<current status>" }` |
| **`TEACHER_PROFILE_MISSING`** *(new)* | 409 | The teacher has no `teacherProfiles` document. No decision is recorded; the problem is logged by id for an operator |
| `RATE_LIMITED` | 429 | Per-admin budget exceeded (TA-D-12). `details: { "retryAfterSeconds": n }` and a `Retry-After` header; nothing changed |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | POST without JSON |
| `PAYLOAD_TOO_LARGE` | 413 | Body over 16 kB |
| `INTERNAL_SERVER_ERROR` | 500 | Unexpected (no internal detail returned) |

As in Sprint 1, `message` is English for developers; **the Frontend shows Arabic text chosen by `error.code`** (§7.7). The two new codes must be added to the Frontend's `API_ERROR_CODES` and Arabic catalogue in S2-UNIFIED-04; until then the existing client maps an unknown code safely to `INTERNAL_SERVER_ERROR`.

## 6. Concurrency (TA-D-04)

A decision is **one conditional single-document update**:

```
filter  { _id, role: "teacher", schemaVersion: 1, status: "pending_approval" }
update  $set { status, statusReason, statusChangedAt, statusChangedBy }
```

MongoDB applies a single-document update atomically, so among any number of concurrent decisions on one teacher — approve/approve, reject/reject, approve/reject, reject/approve — **exactly one matches**; each other one is `409 TEACHER_STATUS_CONFLICT` with the winner's status. The reads before the update (existence, status, profile) only choose a clear error; the filter is the guarantee, so there is no read-then-write race. No transaction is used or needed (the development server is a standalone `mongod`, Sprint 1 §2.9).

A **repeated** decision (the same admin clicking twice, two admins) is also `409` with the current status, never a second success, and never overwrites the first record (`statusChangedAt`, `statusChangedBy`, `statusReason` stay those of the first decision). The Frontend treats it as "already decided" and refreshes.

## 7. Session behaviour after approval

Nothing is revoked. The teacher's existing session stays valid; its next request loads the user again and sees `approved` (S-6), so:

- `GET /auth/me` returns `status: "approved"` on the very next call; the Frontend's focus refresh and the "تحديث الحالة" button on `/teacher/pending-approval` already call it, and the route guard then sends the teacher to `/teacher`.
- Teacher features (`requireAuth → requireRole("teacher") → requireApproved`) pass immediately.
- Login is unchanged: an approved teacher logs in with the existing password.

## 8. Session behaviour after rejection (TA-D-11)

Sprint 1 §2.2 side-effect rule: **entering `rejected` revokes every session of the user.** After the decision is written, `revokeAllForUser` revokes all live sessions of the teacher.

- The teacher's next request with an old cookie → **`401 SESSION_EXPIRED`** (the session is revoked; Sprint 1 §2.6.1 step 3). The Frontend sends it to `/login`.
- Login → **`403 ACCOUNT_REJECTED`** with `details.reason` (Sprint 1 §4.4); no cookie. `/login` shows the rejected notice.
- The revocation is a second write in another collection and is **not atomic** with the decision. If it fails, the decision stands, the failure is logged (`admin.teachers.revoke_failed`, ids only) and the response is still `200`, because the guarantee does not depend on it: `requireAuth` checks the **stored** status on every request and answers `403 ACCOUNT_REJECTED` and revokes the session itself (Sprint 1 §2.6.1 step 4). Nothing stored in the browser can bypass that.

## 9. Data privacy

- Responses are built from an explicit allow-list (§4.1, §4.2), never by serialising a document.
- **Never returned:** `passwordHash`, `passwordChangedAt`, `emailVerification.*` (token hash, expiry, counters), `statusChangedBy`, `schemaVersion`, `updatedAt`, `__v`, `_id` (exposed as `id`), anything about sessions.
- **Returned on purpose (details only):** `emailVerified` — a boolean derived from `emailVerifiedAt != null`, exactly as in Sprint 1's `AuthUser` (§7.1). It says *whether* the address was proven, nothing about the token or its state. It is not the `emailVerification` object.
- The list carries only what a review table needs (no phone, no biography); the detail adds phone, verification flag, last login, biography and, for decided teachers, the reason.
- The new admin-only fields `statusChangedAt` and `statusReason` are shown to **admins** only; the teacher's own `/auth/me` still does not contain them (Sprint 1 §6.4).
- Logs carry ids only — never a name, an email, a phone number or the reason.

## 10. Audit (TA-D-05)

The existing `users` fields record the **latest** decision — no schema change, no migration, no new collection:

| Field | Written by a decision |
| --- | --- |
| `status` | `approved` / `rejected` |
| `statusChangedAt` | the server's time of the decision |
| `statusChangedBy` | the deciding admin's id (from the session, never from the request); **never returned** |
| `statusReason` | the reason on rejection; `null` on approval |

Plus one log line per decision: `admin.teachers.<approved|rejected> teacherId=… adminId=…`. A full history of decisions is not kept (a later decision would overwrite these fields); that would need an audit collection and a separate decision.

## 11. Notifications (TA-D-08; implemented by TA-D-13)

**Implemented in S2-UNIFIED-07 (TA-D-13)** — see `docs/sprint2-teacher-notifications.md`. The rule below is unchanged and is what the code does; real delivery still needs a provider (OD-03). Original text: The mail service today sends verification emails only, and there is no production provider (G-B). The rule for when they are added:

1. A notification is sent **after** the decision is committed, never before and never inside it.
2. A notification failure **never rolls back** an admin decision (the decision is the source of truth; the teacher sees it at the next request or login). It is logged and may be retried.
3. The email contains no token, no link that changes state, and no data beyond the decision and the reason the teacher would see at login. Text is Arabic.
4. In development it goes to the local outbox, like verification emails.

## 12. Frontend integration (summary; full list in `sprint2-implementation-status.md` §S2-03)

- Call the four endpoints with the existing `apiRequest` (`credentials: "include"`, JSON body `{}` on POST).
- Add `TEACHER_STATUS_CONFLICT` and `TEACHER_PROFILE_MISSING` to `API_ERROR_CODES`, their `details` normalisation (`{ status }` for the first) and Arabic texts.
- On `409 TEACHER_STATUS_CONFLICT`: tell the admin the teacher was already decided and refresh the row/details.
- On `401`/`403` on an admin call: the existing provider handling applies.
- Render every string from the API as text only.

## 13. Decisions

| Id | Decision |
| --- | --- |
| TA-D-01 | Routes `GET /admin/teachers`, `GET /admin/teachers/:id`, `POST …/approve`, `POST …/reject` under `/api/v1/admin`, admin-only |
| TA-D-02 | Existing status enum; no new value |
| TA-D-03 | Only `pending_approval` → `approved` / `rejected` |
| TA-D-04 | One conditional atomic update; conflicting and repeated decisions → `409 TEACHER_STATUS_CONFLICT` with the current status |
| TA-D-05 | Audit in the existing `statusChangedAt` / `statusChangedBy` / `statusReason`; latest decision only |
| TA-D-06 | Optional Arabic rejection reason, ≤ 500 characters, shown to the teacher (OD-08 default; OD-08 itself stays open) |
| TA-D-07 | GET allow-list (Sprint 1 S-3) extended by the two read-only admin routes |
| TA-D-08 | Notifications after commit, never rolling back; not built yet |
| TA-D-09 | Non-teacher, legacy and unknown ids are all `404 NOT_FOUND` |
| TA-D-10 | Missing profile → `409 TEACHER_PROFILE_MISSING`, nothing written |
| TA-D-11 | Rejection revokes sessions after the decision (not atomic); `requireAuth` is the guarantee |
| TA-D-13 | (S2-UNIFIED-07) Decision notices through the existing `MailService` (`sendTeacherDecisionEmail`): only the committed decision notifies, after the update, from the persisted record; failures are logged by ids and never undo, retry or fail the decision; development stores them in the local outbox, production reports them as not sent (no provider, OD-03). No change to the request or response contract |
| TA-D-12 | (S2-UNIFIED-06) Per-admin rate limits, mounted after the auth chain and keyed by the validated admin id: reads (GET/HEAD) 120 per minute, decisions (POST approve/reject) 10 per minute, separate budgets; `429 RATE_LIMITED` + `Retry-After`. In memory, per process (OD-05: a shared store is required for multi-instance production). Details: `docs/sprint2-admin-security.md` |

## 14. Open points

- **OD-08** (gate G-C): re-application or re-opening of rejected teachers, and whether the reason is always user-visible — the default applies (no re-open, reason visible, Arabic).
- Suspension / reinstatement of approved teachers: not built.
- Admin rate limits exist since TA-D-12 (in memory, per process); a shared store for multi-instance production remains open (OD-05).
- Decision history (more than the latest decision) needs an audit collection.

# Sprint 3 — Student registration & membership: implementation plan

_Contract: `contracts/sprint3-groups-membership-contract.md` §P (binding). Owner decisions OD-S3-01 … 12: **OWNER APPROVED** (2026-11-13). Legal review: **PENDING**. Scope: **adult-only local development MVP**._

**Implementation status (2026-11-13): §2–§9 IMPLEMENTED · TESTED** (evidence: `sprint3-final-verification.md`). §10 (guardian consent) and §11 (development database) remain **DEFERRED / pending owner approval**.

Status labels used below: **OWNER APPROVED** · **IMPLEMENTATION PENDING** · **IMPLEMENTED** · **TESTED** · **LEGAL REVIEW PENDING** · **PRODUCTION BLOCKER** · **SAFE DEFAULT** (a restrictive choice made for an edge case the decisions do not cover; the owner may change it).

## 1. Scope

| In scope (adult-only local MVP) | Out of scope |
| --- | --- |
| Adult (18+) self-registration, email-first, with an initial group code | Any minor registration (13–17 needs verified guardian consent; under 13 prohibited) |
| `studentProfiles` (minimal), `memberships` | Guardian accounts, consent records, age verification |
| Student: list, join by code, leave | Group content (lessons, files, quizzes) — Sprint 4 |
| Teacher: request queue, approve, reject (optional reason), remove | Group archive / code regeneration (OD-S3-06, deferred) |
| Arabic approval / rejection emails (local outbox in development) | A real email provider (OD-03), Redis, deployment |

## 2. Release gate (fail closed)

- `STUDENT_REGISTRATION_ENABLED` (`"true"` \| `"false"`, **default `"false"`**). Any other value makes the API refuse to start (same rule as every variable). `"true"` with `NODE_ENV=production` is refused at start-up: enabling student self-registration where real users are requires a later, explicit release decision (age assurance + legal review — **PRODUCTION BLOCKER**).
- The gate is checked **on the server** at every student registration boundary: `register`, `verify-email` (student links), `complete-registration`. Closed → `403 STUDENT_REGISTRATION_UNAVAILABLE` (`details.reason = "disabled"`), nothing written, no email.
- `GET /auth/student/registration-status` → `{ enabled, allowedAgeCategories }` so the Frontend shows a working form only when the server accepts it. The Frontend never decides the gate.
- Tests enable it per app instance (dependency injection), never through `.env`. The owner's `.env` is not changed: in `alnajah_dev` the gate stays closed until the owner sets it.

## 3. Age policy (OD-S3-03) — server-side, fail closed

| Category (request value) | Rule | Server answer |
| --- | --- | --- |
| `adult` (18 or older) | self-registration permitted (gate open) | normal flow |
| `minor_13_17` | verified consent of a legally authorized guardian required — **not implemented** | `403 STUDENT_REGISTRATION_UNAVAILABLE`, `reason: "age_not_supported"`, nothing written |
| `under_13` | independent self-registration prohibited | same `403`, nothing written |

- The category is required at **both** registration steps (`register` and `complete-registration`); there is no default and no other value (strict enum). No endpoint accepts a birth date, a guardian, a consent or a "minor" flag (`unrecognized_key`).
- What is stored for an adult: `studentProfiles.ageCategory = "adult"`, `ageAssurance = "self_declared"`, `ageDeclaredAt`. **Self-declared is not verified age** and is never described as such; it cannot reliably exclude a minor who misrepresents their age. Age assurance is an open privacy/security gate (**PRODUCTION BLOCKER**, **LEGAL REVIEW PENDING**).
- Guardian consent: architecture only (§10). Nothing is activated.

## 4. Adult registration lifecycle

1. `POST /auth/student/register { email, ageCategory }` → gate → age → the Sprint 1 v0.4 `requestVerification` (generic `202`, no enumeration, per-email resend limits, no write for a registered email). The pending record carries `role: "student"`.
2. The emailed link → `POST /auth/verify-email { token }` (existing, read-only) → `{ email, role: "student" }` (gate re-checked).
3. `POST /auth/student/complete-registration { token, ageCategory, fullName, password, phone?, groupCode }`:

| # | Step | On failure |
| --- | --- | --- |
| 1 | gate, age | `403`, nothing written |
| 2 | token: exists, unexpired, `role === "student"` | `400 VERIFICATION_TOKEN_INVALID/EXPIRED` (a teacher token is INVALID here, and a student token is INVALID on the teacher endpoint) |
| 3 | the email is not owned by any user | `400 VERIFICATION_TOKEN_INVALID` |
| 4 | password policy with the email (and the phone, if given) | `400` field issue |
| 5 | index readiness (`studentProfiles.userId_1`, `memberships.groupId_1_studentId_1`) | `503 SERVICE_UNAVAILABLE`, nothing written |
| 6 | group code: normalised, exact indexed lookup, owning teacher `approved` | `400 INVALID_GROUP_CODE` (generic; counted by the code limits) |
| 7 | Argon2id hash | `500`, nothing written |
| 8 | insert `studentProfiles` | `500`, nothing written, token intact (retry) |
| 9 | insert `users` (`role: "student"`, `status: "approved"`, `emailVerifiedAt`) | duplicate email → `409 EMAIL_ALREADY_REGISTERED`; other → `500`; the profile written in step 8 is compensated (deleted, 3 attempts), the token stays intact |
| 10 | insert the `pending` membership | **the account is kept** (never deleted); response `201` with `membership: null`, `membershipStatus: "not_created"` |
| 11 | consume the token | logged only (the email is now owned, so the token answers INVALID) |

Response `201 { user, membership, membershipStatus: "pending" \| "not_created" }`. No session, no cookie (the student logs in, as teachers do).

**Recovery (no transactions, standalone MongoDB).** No cross-collection atomicity is promised. Every failure before step 9 leaves nothing (or only the compensated profile) and the same link works again. After step 9 the account exists and is valid; a failed step 10 is an explicit, reported state (`membershipStatus: "not_created"`) whose documented repair path is: log in → "الانضمام إلى مجموعة" with the same code (idempotent by the unique index). A partially registered account has **no** membership, so it has no group access. A lost response is retried by the user: the link is then INVALID (email owned) and the login works.

## 5. Membership model (`memberships`)

| Field | Rule |
| --- | --- |
| `groupId`, `studentId`, `teacherId` | immutable; `teacherId` is the group owner, copied from the stored group at creation |
| `status` | `pending` \| `approved` \| `rejected` \| `removed` |
| `removedBy` | `"teacher"` \| `"student"` \| `null` — the reliable distinction between removal and voluntary departure |
| `requestedAt` | first request, then every accepted re-request |
| `statusChangedAt`, `statusChangedBy` | last transition (teacher id or the student's own id); never returned to the student |
| `rejectionReason` | optional, Arabic plain text, ≤ 500 (OD-S3-12); cleared on re-request (kept in `history`) |
| `requestCount` | 1 + accepted re-requests |
| `history` | last 50 transitions `{ status, at, actor: "student" \| "teacher", reason? }` — audit evidence kept on the single document |
| `schemaVersion` | 1 |

Exactly **one document per (group, student) over its whole lifecycle** (unique index); re-requests reuse it.

### Transitions (each one conditional atomic update; the expected status and the actor's ownership are in the filter)

| From → to | Actor | Rule |
| --- | --- | --- |
| (none) → `pending` | student, valid code | insert; duplicate pair (race) → the existing document is returned |
| `pending` → `approved` | owning teacher | |
| `pending` → `rejected` | owning teacher | optional reason |
| `approved` → `removed` (`removedBy: teacher`) | owning teacher | access revoked at once |
| `approved` → `removed` (`removedBy: student`) | the student (leave, OD-S3-07) | access revoked at once |
| `rejected` → `pending` | the student, same code | only ≥ 24 h after the rejection (OD-S3-05); earlier → `409 MEMBERSHIP_REAPPLICATION_TOO_EARLY` |
| `removed` (student) → `pending` | the student, same code | **SAFE DEFAULT**: as after a rejection — a new request after 24 h, teacher approval required again; never automatic access |
| `removed` (teacher) → anything | — | refused: `409 MEMBERSHIP_REJOIN_NOT_ALLOWED` (no automatic rejoin, OD-S3-05) |
| `pending`/`approved` join again | the student | idempotent `200` with the current membership |

Repeated decisions and races (approve/approve, approve/reject, approve/remove, leave/remove) → exactly one wins; the others `409 MEMBERSHIP_STATUS_CONFLICT` with `details.status` (the current status).

## 6. Authorization

| Actor | Allowed | Never |
| --- | --- | --- |
| Approved teacher | memberships of **own** groups only (`teacherId` from the session in every filter); queue, approve, reject, remove | another teacher's group/memberships (identical `404`); a student's phone, guardian data, consent evidence, ids beyond the membership id |
| Approved student account | own memberships only (`studentId` from the session); join by code; leave | other students' data; a group's code, description, owner or members; teacher-only fields |
| Admin | nothing in `/teacher` or `/student` (`403`) | — |
| Anonymous | registration steps only | anything else (`401`) |

Approval is **group-specific**. Pending + approved memberships of one student are independent; leaving group A changes nothing in group B.

**Future content rule (DECIDED, not implemented — no content exists):** a request for group content is allowed only when the user is authenticated, has the required role, the account is `approved`, any applicable consent is valid (future), and the membership for **that exact group** is `approved` — or the user is the owning teacher. No content middleware is built in Sprint 3.

## 7. Group code security and rate limits

- Input normalisation: trim, drop spaces and hyphens, upper-case, 8 symbols of the 32-symbol alphabet; exact match on the unique index; no partial matching, listing or search.
- Malformed, unknown, and "owner not approved" codes give the **same** `400 INVALID_GROUP_CODE` (identical body; one indexed lookup).
- Failed code attempts (OD-S3-09), independent budgets, in memory:
  - **10 per hour per IP** — one budget shared by registration completion and join;
  - **10 per hour per identity** — the authenticated account for join; the pending registration (the hash of the verified token, a server-controlled identity — never a client id) for completion.
  - Counted on arrival, given back when the answer is not `INVALID_GROUP_CODE` (so parallel guesses cannot overrun the budget). Exhausted → `429 RATE_LIMITED` + `Retry-After`.
- Other limits: student register 5/h per IP, completion 20/h per IP, registration-status 60/min per IP; student reads 120/min and writes 30/h per student; teacher reads 120/min (existing) and membership decisions 60/min per teacher. The existing group-creation budget (20/h) now applies to `POST /teacher/groups` only.
- Limitation: per process, reset on restart, not shared between instances (OD-05) — a shared store is a **PRODUCTION BLOCKER**. IPs follow `TRUST_PROXY`.

## 8. Notifications (OD-S3-08)

`MailService.sendMembershipDecisionEmail` — approval and rejection only. Sequence: authenticate → authorise → validate → conditional atomic update → **only the winning request** reads the persisted membership, student and group and sends → a failure is logged by ids and never undoes the decision. Never sent for 400/401/403/404/409/429 or a failed update; no retroactive emails. Arabic subject, RTL HTML + plain text, escaped values, recipient = stored student email; no token, password, internal id, phone or guardian data. Development: local outbox when `MAIL_LOCAL_OUTBOX=true` (nothing is sent over the internet); tests: in memory; production: unconfigured (fails, logged).

## 9. Indexes

| Collection | Index | Purpose |
| --- | --- | --- |
| `studentProfiles` | `userId_1` unique | one profile per student |
| `memberships` | `groupId_1_studentId_1` unique | one document per pair, duplicate joins impossible |
| `memberships` | `groupId_1_status_1_requestedAt_-1__id_-1` | teacher queue, stable pagination |
| `memberships` | `studentId_1_requestedAt_-1__id_-1` | student's memberships, stable pagination |

Definitions in code (`MEMBERSHIP_INDEX_DEFINITIONS`), new scope `npm run db:ensure-indexes -- --scope memberships` (`all` includes it). Built automatically in `alnajah_test` only. Runtime guard: completion and join answer `503` until both unique indexes exist (as G-D-04). `pendingRegistrations` keeps its indexes (only its `role` enum grows). **`alnajah_dev`: not created** — needs the owner's explicit approval of the exact plan (§11).

## 10. Guardian consent — future architecture (NOT IMPLEMENTED, LEGAL REVIEW PENDING)

Requirements before any minor can register: guardian identity and authority verification; consent lifecycle (request, grant, evidence, expiry) and withdrawal (revokes access); age assurance stronger than self-declaration; minor privacy notices; data retention and deletion; access-rights requests; legal and security review; an end-to-end guardian workflow; under-13 guardian-managed accounts as a separate product. Until all exist, the `minor_13_17` and `under_13` paths stay closed at the API. None of this is marked PASS by documentation alone.

## 11. Development database

`alnajah_dev` stays read-only. Real local student use needs (owner approval each): (a) the four indexes above, (b) `STUDENT_REGISTRATION_ENABLED=true` in the owner's `.env`. Until (a), completion and join answer `503`; until (b), registration answers `403`.

## 12. Phases and checkpoints

| Phase | Deliverable | Commit |
| --- | --- | --- |
| 0 | this plan, contract §P, status | `docs(sprint3): approve student registration policies` — `202ce73` |
| 1 | gate, age, pending role, `studentProfiles`, completion, recovery, code limits, indexes | `feat(auth): implement adult student registration` — `68e818a` |
| 2 | registration pages | `feat(frontend): implement student registration` — `ce17cf7` |
| 3 | `memberships`, student and teacher APIs | `feat(membership): implement group membership backend` — `cf2d335` |
| 4 | teacher students screens | `feat(teacher): implement membership management interface` — `492b4d2` |
| 5 | student dashboard | `feat(student): implement student dashboard` — `3a3d12b` |
| 6 | decision emails | `feat(mail): add membership decision notifications` — `1d345e0` |
| 7 | HTTP + Chromium E2E evidence | no repository change (scripts live outside the repository, results in the final verification document) — no empty commit |
| 8 | final verification document | `docs(sprint3): finalize local sprint verification` |

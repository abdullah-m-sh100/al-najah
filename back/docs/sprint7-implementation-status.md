# Sprint 7 — Group Announcements & In-App Notifications: Implementation Status

| | |
| --- | --- |
| **Contract** | `docs/contracts/sprint7-announcements-notifications-contract.md` (owner decisions S7-01…S7-12) — version 1.1: only §10.1 (Q&A privacy) amended after the recovery pass |
| **Status** | `IMPLEMENTATION COMMITTED — FINAL ACCEPTANCE DEFERRED` (2026-12-01) |
| **Gates** | G-CODE, and G-COMMIT (conditional on the Q&A privacy correction, 2026-12-01). Nothing pushed or deployed. No index or migration on `alnajah_dev` (requires G-IDX). No manual acceptance. Not production ready. |
| **Baseline** | branch `development`, HEAD `1ad387e`; Sprint 4.5 G-ACC still paused |

## 1. Scope & modules

- `back/src/modules/announcements/`: constants, indexes, model, rules, schemas, errors, mapper, access, service, routes, module.
- `back/src/modules/notifications/`: constants, indexes, model, schemas, errors, mapper, Arabic message catalogue, dispatcher, service (with the index guard), routes, module.
- Event hooks after the committed write in `content`, `quizzes`, `assignments` (publish and first grade), `qa`, and the membership approval (composed in `modules/index.ts`).
- Frontend: `features/announcements/`, `features/notifications/`, six new pages, header bell, shell titles, links from the teacher group page and the student's group card.

## 2. Corrections made while recovering the first implementation pass

| Area | Defect | Correction |
| --- | --- | --- |
| Frontend ↔ API | Every notification call used a path, query or field name the server does not have | Role-based paths, `limit`, `count`, `qa` target type, `groupId` |
| Frontend | Notification links passed an item id to group pages, and two routes did not exist | Links per target type, tested against the existing pages |
| Frontend | Undefined color tokens (transparent popover, invisible badge), `dark:` classes, popover overflowing on phones | Project tokens; Escape and focus handling |
| Frontend | Retrying a failed publish created a second draft; invalid ids and load errors rendered as an empty list | Draft remembered; not-found and retry states |
| Student routes | Notification POSTs spent the Sprint 3 join/leave budget (30 per hour) | Own router `/student/notifications` |
| Dispatcher | Wrote without checking the unique index (duplicates possible on a database without indexes) | Index guard before every fan-out (§8.3) |
| Event identity | `lesson_published` id lacked the publication time (§6.2) | Added |
| Recipients | Grade and reply events did not require an approved membership; no 200 bound; titles could exceed 120 | Fixed |
| Source hooks | Fire-and-forget; one unguarded lookup could turn a committed publish into a 500 | One awaited helper that never throws |
| Membership email | Mail failures were swallowed before the service could log them | Restored |
| Guards | Disabled under `NODE_ENV=test`; reads answered 503; response named the index | Guard mutations only; generic message |
| Q&A privacy | The private thread title appeared in the text of the three Q&A notifications | Removed from the event types; fixed generic text |
| Announcements | Listing refused for a workspace group (only creation should be); sort not served by the index; conflict reported the sent revision | Fixed |
| API | `/notifications/recent` was not in the contract | Removed (`?limit=5`) |
| HTTP suite | An exception could end with exit code 0; three of nine events covered | Fixed; all nine, isolation, duplicates, failure injection |

## 3. Verification (final source tree, 2026-12-01)

| Check | Result |
| --- | --- |
| Backend typecheck / build | exit 0 / exit 0 |
| Backend Vitest | focused Sprint 7 and security: 167 passed; complete suite: 65 files, 2004 passed (exit 0) |
| Frontend typecheck, ESLint, production build | exit 0 |
| Frontend tests | 428 passed (exit 0) |
| HTTP | announcements-notifications 45/45, assignments 76/76, quizzes 46/46, content 33/33, student-membership 45/45 (each Node exit 0) |
| Browser diagnostics (temporary scripts, not committed) | Q&A privacy 11/11 (final tree); publish → bell → target, 375px, RTL/Cairo 24/24 (before the privacy correction) |
| `alnajah_dev` | read only; content fingerprint unchanged; no Sprint 5/6/7 collection or index |

All checks ran from an isolated copy of the repository. The existing `*.browser.mjs` suites were not re-run.

## 4. Known limitations

1. **Delivery is best effort.** A fan-out that fails or is partial is not retried: the source action cannot be repeated. There is no outbox or worker.
2. The fan-out runs inside the publishing request (at most 200 recipients).
3. **Deferred product decision:** `membership_approved` is identified by the membership id (§6.2). A membership removed and later approved again reuses that id, so no second notification is created. The event identity and the membership lifecycle are deliberately unchanged (owner decision of 2026-12-01).
4. A thread the TEACHER opens notifies nobody (not one of the nine events).
5. Notification text includes announcement, lesson, quiz and assignment **titles** (never bodies, scores or feedback). The three Q&A events are generic: no thread title or message (§10.1). Records outlive a deleted or unpublished target; the destination then answers not found.
6. No real-time updates: the badge is read on load, on navigation and after a read action. No TTL.
7. ~~Notification templates written as unicode escapes.~~ **Resolved** (2026-12-01, owner-authorized cleanup): the nine messages are readable Arabic in `notifications/notification-messages.ar.ts`, the one exact-file exception of `AC-LANG-05` (see `ac-lang-05-localization-exception.md`). Stored payloads are unchanged. The Sprint 7 implementation is committed up to `570ca53` and this localization cleanup at `154011f`. Automated engineering verification is completed; final owner acceptance is deferred; production readiness is not established.

## 5. Pending (separate owner authorizations)

- **G-IDX** on `alnajah_dev` for `quizzes`, `assignments`, `qa`, `announcements`, `notifications`. Until then announcement writes and mark-read answer 503, and notification fan-out is skipped with a log line.
- **G-ACC / G-CLOSE**, and the landing-page wording review (unchanged, S6-23).
- The ignored build folders `back/dist` and `front/.next` were rebuilt in place on 2026-11-23 and no longer match the Sprint 4.5 acceptance baseline (`e68aef5`). The owner did not authorize rebuilding them in this repository; the acceptance environment is handled separately. Do not restart that stack from these folders; the `back/dist` present is an uncorrected Sprint 7 build and must not run against `alnajah_dev`.

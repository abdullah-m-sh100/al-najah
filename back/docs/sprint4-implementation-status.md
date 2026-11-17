# Sprint 4 — implementation status

_Contract: `contracts/sprint4-content-contract.md` v1.0 · branch `development` · Sprint 3 closed for adult-only local development (`da813f7`, not modified)._

**Status: CLOSED FOR LOCAL DEVELOPMENT — NOT PRODUCTION READY (2026-11-17).** Closed by the owner's explicit **G-CLOSE** authorisation of 2026-11-17 (task `S4-LOCAL-CLOSURE-EXECUTION`), with the three accepted exceptions E1–E3 of §14, recorded by the commit `docs(sprint4): close local educational content sprint`. **Local closure only:** nothing here approves production, deployment, P2 or Sprint 5, and the production blockers of §12 and §14 stay open. Sprint 4.5 P1 keeps its own, separate status (`ACCEPTED FOR LOCAL DEVELOPMENT`, `sprint4.5/P1-LOCAL-ACCEPTANCE.md`) and is not affected. **Committed locally** on `development` in the owner-approved sequence of §9 (the Sprint 4 commits first, UI-04 last).

_History: until 2026-11-17 the status was `IMPLEMENTED AND MANUALLY VERIFIED, PENDING FINAL OWNER CLOSURE APPROVAL` (not closed); the sections dated 2026-11-14 below are kept as the record of that date._

## 1. What exists

| Area | Files |
| --- | --- |
| Constants, indexes, models | `src/modules/content/content.constants.ts`, `content-indexes.ts`, `models/lesson.model.ts`, `models/lesson-attachment.model.ts`; `groups.content` quota fields in `groups/models/group.model.ts` |
| Quotas (atomic slots) | `content-slots.ts` |
| Authorization | `content-access.ts` (owner / approved-membership checks, index guard) |
| Services | `teacher-content.service.ts`, `student-content.service.ts`, `pdf-upload.service.ts` |
| Storage | `content-storage.ts` (private local disk behind an interface) |
| Video links | `video-links.ts` |
| Validation, mappers, errors | `content.schemas.ts`, `content.mapper.ts`, `content.errors.ts` |
| Routes, wiring | `content.routes.ts`, `content.module.ts`; `modules/index.ts`, `app.ts`, `middlewares/body-parsers.ts` (`/api/v1/content-uploads`) |
| Maintenance | `content-cleanup.ts` + `src/maintenance/content-cleanup.ts` (`npm run content:cleanup`); `ensure-indexes.ts` `--scope content` |
| Configuration | `CONTENT_STORAGE_DIR` (`config/env.ts`, `.env.example`); `.local-storage/` in `back/.gitignore` |
| Frontend | `front/src/features/content/*`; pages `app/teacher/groups/lessons/{page,new/page,edit/page}.tsx`, `app/student/groups/content/page.tsx`, `app/student/lessons/view/page.tsx`; entry points in `groups/components/group-details-view.tsx`, `memberships/components/student-dashboard.tsx`, titles in `groups/teacher-shell.ts`; 11 error codes in `auth/types.ts`, `auth/messages.ts`, `lib/api-client.ts` |
| Tests | `back/tests/content.test.ts` (20), `content-pdf.test.ts` (21), `content-cli.test.ts` (3); `front/tests/content.test.ts` (10); `e2e/content.http.mjs`, `e2e/content.browser.mjs` |

No new dependency. Sprint 1–3 contracts and the 200-seat capacity algorithm unchanged.

## 2. Decisions and deviations

- **POST actions instead of PATCH / DELETE** (C-D-01 … §9): the existing contract makes every state change a POST behind the proven Origin / JSON guards.
- **Raw-binary upload on a dedicated mount** (C-D-07): `/teacher` accepts JSON only; no multipart dependency, no custom multipart parser.
- **Move up/down** instead of "send the whole order": works with pagination; serialised by `orderVersion`.
- **Index `teacherId_1_groupId_1` dropped** (no query uses it).
- **OWNER-APPROVED DECISIONS (2026-11-14, S4-LOCAL-ENABLEMENT; contract OD-S4-01 … 04):** (1) students lose content access when the group's teacher is no longer approved; (2) a duplicate active PDF in the same lesson is rejected, re-upload after deletion or a failed upload is allowed; (3) at most two concurrent PDF uploads per teacher; (4) attachments ordered by creation time, manual attachment reordering deferred.

## 3. Backend tests (`alnajah_test`, temporary storage folders)

_Results recorded on **2026-11-14** (historical). The current results of 2026-11-17 (backend 1583/1583) are in §14._

| Suite | Result |
| --- | --- |
| Full backend `npm test` | **1457/1457** (45 files; baseline 1410, +47 — includes the 3 acceptance-preflight regression tests) |
| `content.test.ts` (20) | video parser (accepted forms, 19 refused inputs incl. look-alike hosts, schemes, credentials, ports, HTML), create (allow-list, history, slot), invalid input and injected fields, access matrix (anonymous / admin / student / pending teacher / foreign teacher on 8 routes), **300 lessons with 10 concurrent creations at 299 → exactly 1**, delete frees a slot, failed insert releases its slot, stale slot reclaimed only after the grace, edit with revision, **stale revision 409**, **concurrent edits → one wins**, publish / unpublish / repeated / stale, **publish vs delete → one**, soft delete (lists, details, record kept, attachments deleted), ordering (deterministic, move, no-op, stale version, creation bumps the version), **concurrent moves → one applies**, YouTube / Vimeo embeds and refusals, **10 attachments with 5 concurrent additions at 9 → exactly 1**, removal, student reading (published only, navigation, no private field), pending / rejected / removed / left / other-group / admin / anonymous / teacher refusals, **revocation on every request** (unpublish, suspended owner, removed membership, deletion), per-group approval, 503 index guard, pagination |
| `content-pdf.test.ts` (24) | **acceptance preflight (+3):** duplicate policy (a failed attempt, a soft-deleted copy and another lesson never block the same PDF; a second ACTIVE copy is 409), concurrent identical uploads (exactly one 201 + one 409, one file, one slot), the raw upload mount keeps every guard (cookie without Origin/Referer, foreign Referer, `Origin: null` → 403; `text/plain` / form / multipart → 415; upper-case path; a PDF body on the JSON mounts → 415) — both mutations (index filter widened to every status; Origin guard skipped on the upload mount) caught. |
| `content-pdf.test.ts` (original 21) | storage unit tests (bounded hashed writes, rename, 5 invalid keys, oversized / non-PDF / truncated / empty / interrupted, symlink-junction root refused, file-name sanitising), valid upload (opaque key, ready, size, SHA-256, no private field), teacher view / download headers, **student view / download only for a published lesson of an approved membership** + pending / other group / admin / anonymous / wrong route / foreign teacher / revoked membership / unpublished / deleted attachment / deleted lesson, 415 / 413 / 422 / 400 refusals, mid-stream limit, sanitised names, unauthorised uploads, duplicate PDF 409, **concurrency (per-teacher limit 429 and the 10-attachment limit under parallel uploads)**, **failure injection at every step** (record insert, rename, final update, lesson deleted during upload, missing file, interrupted body), **cleanup** (dry run changes nothing, execute repairs stale uploads, removes expired and orphan files, never a ready file, idempotent; failure between claim and removal repaired by the next run) |
| `content-cli.test.ts` (3) | `--scope content` previews exactly the 4 indexes; `content:cleanup --execute` refused on `alnajah_dev` (before connecting) and with `NODE_ENV=production`; dry run on `alnajah_test` |
| Mutation checks | 9, all caught: no 300 bound · no 10 bound · edit without revision · any membership status · drafts readable · no group ownership · no PDF structure check · move without version · cleanup removing referenced files |

## 4. Frontend

_Results recorded on **2026-11-14** (historical). The current results of 2026-11-17 (frontend 284/284) are in §14._

`npm test` **218/218** (baseline 208, +10 content); typecheck and lint clean; production build: the 5 new static routes. Two findings fixed: Latin "PDF" in two new error texts (the existing Arabic-only rule refused them; now «بي دي إف»); the URL placeholder is the only exempted LTR example.

## 5. Isolated end-to-end (temporary API copy, temporary storage and outbox, `*_test`, :3100/:4100, :3000/:4000 blocked)

_Results recorded on **2026-11-14** (historical). The runs of 2026-11-17 are in §14._

| Suite | Result |
| --- | --- |
| `node e2e/content.http.mjs` | **33/33** — the 24-step workflow (teacher → group → draft lesson → student cannot see it → YouTube → PDF → publish → student list / embed / inline view / download → pending and other-group denial → unpublish revokes immediately → republish → attachment removal → soft delete → foreign teacher, admin, anonymous denial → logout and expired session) + refusals (415, 422, duplicate, provider, stale revision) + storage isolation |
| `node e2e/content.browser.mjs` | **55/55** — the same lifecycle through the UI in Chrome: entry from the group page, empty state, validation without request, double-click = one request (create, upload, publish), video link preview and sandboxed nocookie embed, non-PDF refused by its bytes, real upload, keyboard dialog (Enter, Escape, focus return), revision conflict keeping the typed text, reorder, student dashboard → content → lesson, PDF opened through the session (200, `application/pdf`, exact bytes) and as a top-level page, pending student and direct URLs denied, unpublish → «الدرس غير متاح», role guards, foreign teacher, **320 / 375 / 390 / 768 / 1024 / 1280 / 1440 px without overflow (16:9 video inside the viewport)**, RTL / `lang=ar` / Cairo / no Latin outside LTR islands, one `h1` per page, visible focus ring, no page exception, 0 requests to :3000 / :4000 |
| Regression (repository) | `student-membership.http` 45/45 · `student-membership.browser` 58/58 · `landing.browser` 54/54 · `admin.browser` 102/102 · `teacher.browser` 100/100 |
| Regression (older one-off scripts) | groups HTTP 11/11 · admin HTTP 14/14 · groups Chromium **40/43** · teacher registration **58/59** · admin Chromium **76/80** — every failing check concerns **pre-redesign UI expectations** of the uncommitted UI-02/03 work (old teacher home text, old admin table/aria-live, the redesigned dashboards' read-only GETs in an old allow-list); none touches content; their up-to-date replacements in `e2e/` pass |

## 6. Database and environment safety

- `alnajah_dev` **read only**: no lesson, attachment, index or collection created; read-only preflight only; fingerprint `73ca0ab1fc5f9cca` identical before and after (owner data: 1 group, 1 approved membership, 1 student profile, 4 users).
- `back/.env`, `back/.local-mail` untouched; `back/.local-storage` never created (every test and E2E used temporary folders; `vitest.config.ts` points `CONTENT_STORAGE_DIR` at a temporary folder).
- `alnajah_test` is emptied by the suites after use.

## 7. Owner authorizations

1. **Development indexes — DONE (owner-authorised 2026-11-14, S4-LOCAL-ENABLEMENT).** Read-only preflight repeated (alnajah_dev; 4 missing, 0 conflicts; definitions identical to the reviewed ones), then `npm run db:ensure-indexes -- --scope content --execute --confirm-database alnajah_dev` created exactly: `lessons.groupId_1_status_1_position_1__id_1`; `lessonAttachments.lessonId_1_status_1_position_1`; `lessonAttachments.pdf.storageKey_1` (unique, partial `pdf.storageKey: {$type: "string"}`); `lessonAttachments.lessonId_1_pdf.sha256_1` (unique, partial `status: "ready"`, `kind: "pdf"`). Verified after: 4 present, 0 conflicting; both collections empty; the 7 existing collections (documents, index specs, options) byte-identical by hash. No lesson, no PDF, no cleanup run.
2. **Decisions — APPROVED** (§2).
3. **Manual acceptance — PASSED (owner-attested, §11).**
4. **Done:** Git commits authorised by the owner and created locally (§9). **Done (2026-11-17):** the explicit final closure approval (**G-CLOSE**) and its separate **G-COMMIT** for the single documentation commit (§9 row C, §14). _Until 2026-11-17 this item read: pending, no closure commit exists._

## 8. How to try it locally

Restart `npm run dev` in `back/` and `front/` (the new routes need the new build). As an approved teacher: group details → «دروس المجموعة» → «إضافة أول درس» → add a YouTube / Vimeo link and a PDF → «نشر». As an approved student of that group: `/student` → «محتوى المجموعة» → open the lesson → video, «عرض» / «تنزيل». PDFs land in `back/.local-storage/` (or `CONTENT_STORAGE_DIR`). Retention: `npm run content:cleanup` (dry run; `--execute --confirm-database alnajah_dev` only with approval).

## 9. Approved commit sequence (owner-authorised, executed locally)

Six local commits on `development`, in this order. Sprint 4 shares only **three** files with the earlier UI work (`group-details-view.tsx`: one import line plus the «دروس المجموعة» button block; `teacher-shell.ts`: 3 route constants, 3 titles, 3 title rules; `e2e/README.md`: one table block), and UI-REDESIGN-04 shares ten more (the shared dashboard header / search / types, `app-frame.tsx`, the student layout, `memberships/copy.ts`, `memberships.ts`, the two student content views) plus `student-dashboard.tsx`. They were separated without touching the working tree: each intermediate blob came from the pre-Sprint-4 snapshot, from the state before UI-04 (reversed from the known edits, every reverse asserted), or from the Sprint 4 student dashboard recovered from the session record (`HEAD` plus the 3 imports and the content-link block), and was written with `git hash-object -w` + `git update-index --cacheinfo`.

| # | Commit | Gate |
| --- | --- | --- |
| 1 | `feat(ui): redesign landing page and admin and teacher dashboards` (UI-REDESIGN-01…03 together: their shared files were layered and no intermediate state exists) | A1 |
| 2 | `feat(content): implement lessons and attachments backend` | B |
| 3 | `feat(content-ui): add teacher and student lesson screens` | B |
| 4 | `test(content): add isolated content e2e suites` | B |
| 5 | `docs(sprint4): document educational content implementation` | B |
| 6 | `feat(ui): redesign student dashboard` (UI-REDESIGN-04, final polish included; needs commit 3 for the content link) | A2 |
| 7 | `docs(sprint4): close local educational content sprint` | **C — authorised on 2026-11-17 (G-CLOSE + a separate G-COMMIT) and created as the commit that contains this line** _(until 2026-11-17: not authorised, not created)_ |

_Commits made after this sequence do not belong to Sprint 4: the Sprint 4.5 P0/P1 work (documentation, the admin student directory, test-stability fixes and the P1 local-acceptance record) was committed separately on 2026-11-17._

## 10. Acceptance preflight — legacy E2E reconciliation (2026-11-14)

The three older one-off scratch scripts (not in the repository) were re-run against the current worktree, each with one minimal, documented change to an out-of-date expectation:

| Script | Before | Failing assertion | Classification | Modern equivalent | After |
| --- | --- | --- | --- | --- | --- |
| groups Chromium | 40/43 | (1) old teacher home text «إدارة مجموعاتي» and `nav[aria-label="قائمة المعلم"]` (deleted `teacher-nav.tsx`) | obsolete UI assertion (UI-REDESIGN-03) | `e2e/teacher.browser.mjs` — sidebar exactly «لوحة التحكم» + «مجموعاتي», create flow, empty home | still fails (by design) |
| | | (1) navigation to `/teacher/groups`; (3) empty-list text | cascade of the link above — real behaviour intact | navigated directly: both pass | **42/43** |
| teacher registration | 58/59 | O2 GET allow-list lacked the redesigned dashboards' read-only GETs (`/teacher/groups?page=1&pageSize=6`, `/admin/teachers?status=…&pageSize=5/1`, `/teacher/groups/:id/memberships?status=pending&page=1&pageSize=1`) | obsolete allow-list; covered | `tests/security.test.ts` GET-route allow-list (server side, every GET read-only); `teacher.browser` bounded home data | **59/59** |
| admin Chromium | 76/80 | aria-live success; table-vs-cards at 768/1280/1440 | obsolete selectors: the first `[aria-live]` / `ul[aria-label]` in the document is now the dashboard search box; the real list cards are `md:hidden` | scoped to `main`: all pass; `admin.browser` 102/102 | **80/80** |

No real regression. No security assertion was removed or weakened (the O2 rule still requires every unsafe request to be a JSON POST; only read-only dashboard GETs were added to the allow-list).

## 11. Owner manual acceptance (2026-11-14)

**SPRINT 4 MANUAL ACCEPTANCE: PASSED.** Evidence classification: **OWNER-ATTESTED MANUAL TEST** — performed and reported by the owner on `alnajah_dev` with the local dev servers; not independently executed or observed by the engineering agent.

Attested scope (16 steps): approved-teacher login; group lessons; new lesson starts as draft; YouTube/Vimeo link with preview; valid PDF upload; same active PDF rejected; PDF deleted then the same file uploaded again; publish; approved student opens the published lesson, plays the video, opens and downloads the PDF; unpublish → the student immediately loses the lesson and its PDF; denial for a pending student, a student of another group, a teacher of another group and an anonymous visitor; ~375 px without horizontal overflow.

Read-only consistency review of `alnajah_dev` afterwards (aggregates only): 2 groups (both with the `content` quota field), 2 approved memberships; lessons — 1 published, 1 deleted; attachments — 1 ready video link, 1 deleted video link, 1 deleted PDF; 1 PDF file in private storage (the deleted lesson's PDF, kept for the 30-day retention), 0 temp files, 0 ready PDFs without a file, 0 unreferenced files; no lesson/attachment owner mismatch, no quota over its bound, no duplicate active PDF; 2 surplus attachment slots, both on the deleted lesson (inert). **Observation, recorded transparently:** the data holds no trace of attested steps 7–8 — a server-side duplicate rejection always leaves a `failed` attachment record and a re-upload creates a new record, and neither exists (the only PDF record was removed together with its lesson). These steps may have been performed in another state or database; their behaviour is covered by automated tests (`content-pdf.test.ts`: duplicate policy, concurrent identical uploads) and was not re-tested manually by the agent. The owner may optionally re-run only steps 7–8.

Limitations: one owner, one machine, local storage, Chrome only; no load, malware or provider-privacy testing.

## 12. Verification at the closure gate (2026-11-14)

Backend: typecheck clean; `npm test` **1457/1457** (45 files); build OK. Frontend: typecheck, lint clean; `npm test` **218/218**; production build OK (default build restored afterwards, no `:4100` inside). Isolated E2E (`alnajah_test`, temporary storage, :3100/:4100): content HTTP **33/33**, content Chromium **55/55**, student-membership HTTP **45/45** and Chromium **58/58**, teacher **100/100**, admin **102/102**, landing **54/54**. Legacy scripts: §10 (no real regression; one obsolete assertion). `alnajah_dev` indexes: 4 present, 0 conflicting (read-only preview).

**Production blockers (unchanged, not resolved):** local PDF storage is not production storage; PDF validation is structural only (no malware scan); anyone allowed to view a PDF can keep a copy; video privacy depends on the provider; rate limits are in memory (not distributed); no production mail provider; admin MFA pending; minor registration disabled; guardian consent, age verification and legal review outstanding; `content:cleanup` not scheduled.

## 13. Closure authorisation state

| Condition | State |
| --- | --- |
| Owner manual acceptance | PASSED (owner-attested) |
| Four content indexes in `alnajah_dev` | present |
| Content authorisation verified | yes (automated + attested) |
| Relevant tests pass | yes (§12) |
| Unresolved critical defects | none known |
| Implementation docs accurate | yes |
| Sprint 4 implementation committed | yes — local commits 2–5 of §9, owner-authorised (hashes: `git log`) |
| Explicit owner closure approval | **yes — 2026-11-17 (G-CLOSE), with the exceptions E1–E3 of §14** _(2026-11-14: no)_ |

Sprint 4 is therefore **CLOSED FOR LOCAL DEVELOPMENT — NOT PRODUCTION READY** as of 2026-11-17 (§14). _The state on 2026-11-14 was: not closed, closure approval pending._

## 14. Local closure — decision, current evidence and accepted exceptions (2026-11-17)

**Decision.** The owner authorised **G-CLOSE** on 2026-11-17 (task `S4-LOCAL-CLOSURE-EXECUTION`, after the read-only audit `S4-FINAL-CLOSURE-READINESS-AUDIT`, recommendation B — ready with explicit owner exceptions) and, separately, **G-COMMIT** for one documentation commit, `docs(sprint4): close local educational content sprint`. Status: **CLOSED FOR LOCAL DEVELOPMENT — NOT PRODUCTION READY**. This is a **local-development closure only**: it does not approve production, deployment, push or merge, Student deletion, P2 or Sprint 5, and it does not change any requirement, access rule or contract meaning. The functional behaviour recorded in `contracts/sprint4-content-contract.md` is unchanged.

**Accepted exceptions (owner, 2026-11-17).**

| Id | Exception | Owner decision and its limits |
| --- | --- | --- |
| **E1** | Steps 7–8 of the owner manual acceptance (duplicate PDF rejected; PDF deleted, then the same file uploaded again) | Accepted **on the current evidence**, without re-running the steps by hand and without any additional write to `alnajah_dev`. Evidence limits, stated without claiming records that are not available: a server-side duplicate rejection leaves a `failed` attachment record and **there is none** (0 `failed` PDF records on 2026-11-17), so **step 7 has no trace in the data**; the data now holds one `ready` PDF and one `deleted` PDF, a pattern compatible with step 8 but **not attributed to a manual test**. The behaviour is covered by the automated tests (`content-pdf.test.ts`: duplicate policy, concurrent identical uploads), which were not re-tested manually by the engineering agent |
| **E2** | Limits of the manual acceptance | Accepted for **local use only**: one owner, one machine, Chrome only; no load testing, no other browsers or devices, no malware testing, no provider-privacy testing. These were **not completed** |
| **E3** | Production blockers | Accepted as **still open**, listed below and in §12; they are explicitly **not** resolved by this closure |

**Production blockers that remain (unchanged, not resolved):** local PDF storage is not production storage; PDF validation is structural only (no malware scan); anyone allowed to view a PDF can keep a copy; video privacy depends on the provider; rate limits are in memory (not distributed); no production mail provider; admin MFA pending; minor registration disabled; guardian consent, age verification and legal review outstanding; `content:cleanup` not scheduled.

**Current automated evidence (2026-11-17).** Recorded as results of 2026-11-17; the 2026-11-14 results in §3–§5 and §12 are historical and are not replaced.

| Check | Result (2026-11-17) | Exit code |
| --- | --- | --- |
| Backend typecheck / build | clean | 0 / 0 |
| Backend `vitest` — full suite (includes `content.test.ts`, `content-pdf.test.ts`, `content-cli.test.ts`) | 48 files, **1583/1583** | 0 |
| Frontend typecheck / lint / build | clean (26 static routes) | 0 / 0 / 0 |
| Frontend `node --test` | **284/284** (includes `content.test.ts`) | 0 |
| `e2e/content.http.mjs` · `e2e/content.browser.mjs` | **33/33** · **55/55** | 0 · 0 |
| Regression suites run in the same pass | student-membership.http **45/45** · student-membership.browser **58/58** · teacher **100/100** · admin **102/102** · student **66/66** · landing **54/54** · admin-students **111/111** | 0 each |

These figures replace the 2026-11-14 ones (backend 1457, frontend 218) as the **current** numbers; the difference comes from the Sprint 4.5 P1 test additions, not from a change to Sprint 4 behaviour. The Chromium/HTTP suites were last run on 2026-11-17 on the tree of the commit `428acb6`; everything committed after it (`33bf45f`, `08d1979`) is documentation only. Isolation unchanged: every automated write went to `alnajah_test`, temporary storage and temporary API copies.

**Read-only checks of `alnajah_dev` (2026-11-17, counts only; nothing written).** The four content indexes: 4 present, 0 conflicting. Content: lessons 3 (2 published, 1 deleted); attachments 5 (PDF: 1 ready, 1 deleted; video links: 2 ready, 1 deleted); 2 PDF files on disk, 0 temporary files, 0 files without a record, 0 ready PDFs without a file; no lesson/group or attachment/lesson owner mismatch; no quota over its bound; no duplicate active PDF; 0 `failed` PDF records; 2 approved memberships; 0 groups with a `workspaceId`. These counts **differ from the 2026-11-14 snapshot in §11** (then: 2 lessons, 3 attachments) and are the 2026-11-17 reality; no change was made to the database by this closure.

**Cross-sprint consistency.** Since the Sprint 4 closure-gate baseline `f350f54`, no Sprint 4 content code, no Sprint 3 groups/memberships code and no teacher/student screens changed (`git diff` empty for those paths). Workspaces are not activated (no `WORKSPACES_ENABLED`, no group with a `workspaceId`). The Sprint 4.5 P0 documents record Sprint 4 as it stood at `f350f54` (not closed) and, being frozen, are not edited by this closure; the current status is this document.

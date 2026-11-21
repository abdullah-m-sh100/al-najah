# Isolated end-to-end suites (Sprint 3)

Two suites for adult student registration and group memberships. They exercise the **real compiled API** (HTTP) and the **real production frontend in Chrome** (browser) against a **test database only**.

| File | What it checks |
| --- | --- |
| `student-membership.http.mjs` | registration gate and age paths, adult registration, verification email in the isolated outbox, `503` before the student indexes, `db:ensure-indexes --scope memberships --execute` on the test database, generic code errors, teacher queue (masked email), foreign-teacher / admin / anonymous access, concurrent approvals, decision emails, re-request cooldown, leave, teacher removal, code-attempt limit, Sprint 1/2/groups regressions |
| `student-membership.browser.mjs` | the same lifecycle through the UI: gate, age choice (minors get no form), registration, completion (double submit, network failure without retry), student dashboard, teacher review / approve / reject / remove dialogs (keyboard, Escape, focus), leave, role guards, foreign group, 320–1440 px, RTL / Arabic / Cairo, focus ring, no page exception |
| `landing.browser.mjs` | UI-REDESIGN-01 public landing page. **No API and no database**: `/auth/me` fails (visitor) or is mocked in the browser (signed-in teacher). Metadata, heading outline, landmarks, feature accuracy (planned modules only under «قريبًا»), every link and CTA destination, scrollspy, anchor focus, FAQ disclosures, mobile popover menu (Escape, outside click, link, resize), 320–1440 px overflow/clipping + full-page screenshots, reduced motion, header/footer on `/login` and registration pages. Run: build `front/` for `:4100` as below, then `node e2e/landing.browser.mjs [screenshots-dir]` |
| `admin.browser.mjs` | UI-REDESIGN-02 admin shell against the isolated API and `*_test` database (emptied and seeded with one admin, teachers and a student): guest/teacher/student denial, shell landmarks, RTL sidebar on the right, header order and dynamic title, verified overview counts, non-approved admin (API 403 and no admin UI), account identity (not a control; in the drawer on phones), one rendered h1 per page, navigation search (filter, arrows, Enter, empty state, Escape, outside click), collapse/expand (width released, persisted, tooltips, accessible names, localStorage holds only the UI word), logout at the bottom, teacher list/details, pagination, profile-missing, 404 and malformed id, network error + retry, approve/reject dialogs, non-Arabic reason refused without a request, double submit = one request, decision notices in the temporary outbox, approved/rejected login outcomes, no secret fields, mocked 429 and 401, real 409, owner-review screenshots (1440/1280 expanded+collapsed, 390/320 + drawer), mobile drawer (modal, Escape, backdrop, navigation, focus return), mobile search panel, 320–1440 px, real logout. Run: build `back/` and `front/` for `:4100` as below, then `node e2e/admin.browser.mjs [screenshots-dir]` |
| `teacher.browser.mjs` | UI-REDESIGN-03 teacher dashboard against the isolated API and `*_test` database (emptied, membership indexes ensured with the backend's own CLI, then seeded: teachers in every status, groups through the API, students/memberships/seats inserted consistently): guest/admin/student/pending/rejected denial, shell (right sidebar, header order, titles, identity, logout at the bottom), real home numbers and bounded requests, navigation search, create group, invitation code + copy, list + group isolation, network error + retry, details summary, approve/reject/remove, 199/200 → real 409 GROUP_CAPACITY_REACHED → full, collapse + per-dashboard UI key, mobile drawer, empty state, 320–1440 px, owner-review screenshots, real logout. Run: build `back/` and `front/` for `:4100` as below, then `node e2e/teacher.browser.mjs [screenshots-dir]` |

| `student.browser.mjs` | UI-REDESIGN-04 student dashboard against the isolated API and `*_test` database (emptied and seeded: one approved teacher with three groups through the API, students with their adult profiles and memberships in every status, a published lesson): guest/teacher/admin denial, shell (right sidebar ≈264px, header order with no search, titles, identity, logout only at the bottom), real overview counts, approved / pending / rejected / removed / left cards, the real content link and its shell pages, sidebar anchors, join validation (malformed, unknown, own pending, rejected cooldown, double click = one request), leave dialog (Escape, double submit, database, revoked content API), empty state, content authorisation unchanged (pending student, other group, anonymous), server / network / expired-session errors with retry, collapse + per-dashboard UI key + persistence, reduced motion, keyboard focus ring, no Latin outside LTR islands, 320–1440 px, mobile drawer, drawer and sidebar logout, owner-review screenshots. Run: build `back/` and `front/` for `:4100` as below, then `node e2e/student.browser.mjs [screenshots-dir]` |
| `admin-students.browser.mjs` | Sprint 4.5 P1 admin student directory against the isolated API and `*_test` database (emptied, every index built with the backend's own `db:ensure-indexes --scope all`, then seeded: 31 students incl. one with no membership, one suspended, one with 3 memberships at 2 teachers, one orphan membership, two teachers): guest/teacher/student denial in UI and API (403, no enumeration), nav entry + active state, one row per student with exact counts, status filter + fast-switch race, pagination, email search (debounce = ONE server request, URL state, reload, clear, too-short, no-result), **name search 503 before the backfill → honest message → the real `students:search-backfill` dry run then `--execute` on the test database → name search works** (Arabic folding, AND, prefix only), details (identity, teachers, unclassified groups «غير مصنفة», memberships + filter, orphan, removed-by, deletion deferred/disabled), missing/malformed/teacher id, network/429/500/401 states, keyboard + focus ring, sidebar expanded/collapsed/drawer, 320–1440 px, no secret/code/teacher email in the page, **browsing wrote nothing**, no POST except sign-in/out. Run: build `back/` and `front/` for `:4100` as below, then `node e2e/admin-students.browser.mjs [screenshots-dir]` |
| `admin-student-status.browser.mjs` | Sprint 4.5 P2 student suspension and reactivation against the isolated API and `*_test` database (emptied, every index built with the backend's own `db:ensure-indexes --scope all`, then seeded: one admin, one teacher with a group, an approved student with a seat, a pending student): guest/teacher/student denial in UI and API (403 on the audit log and both actions, 401 without a session), header action per status, the dialog (approved wording, focus on «إلغاء», Escape and focus return, empty or non-Arabic reason refused with no request, counter, double click = ONE request), the student's live session revoked and login refused with `details.reason` null, the account history (newest first, Arabic action names, actor, transition, collapsed reason), the teacher's «غير نشط» tag only (no reason, no real status) and an unchanged approval with its seat, mocked 503 / 429 / 409 / network outcomes, keyboard, reactivation with an optional note → a fresh login while the revoked session stays revoked, memberships and seats untouched, 320–1440 px, a dark OS preference (the design is light only), RTL/Cairo/one h1, the read-only `students:audit-check` on the TEST database (exit 0), no reason or secret in the wrong place. Run: build `back/` and `front/` for `:4100` as below, then `node e2e/admin-student-status.browser.mjs [screenshots-dir]` |
| `content.http.mjs` | Sprint 4 educational content over HTTP: the 24-step workflow (draft lesson, YouTube, PDF upload, publish, student list / embed / inline view / download, pending and other-group denial, unpublish revokes immediately, attachment removal, soft delete, foreign teacher / admin / anonymous denial, logout and expired session) + upload refusals; temporary private storage (`CONTENT_STORAGE_DIR`) |
| `content.browser.mjs` | the same lifecycle in Chrome: teacher lessons list / editor / video / real PDF upload (file input), dialogs by keyboard, revision conflict that keeps the typed text, reorder, student content and lesson pages, PDF through the session, denial pages, role guards, 320–1440 px (7 widths), RTL / Arabic / Cairo, focus ring |

Both build every index in the test database first with the backend's own `db:ensure-indexes --scope all --execute` (the API copy runs in development mode, where nothing creates indexes). Run: build `back/`, build `front/` for `:4100`, then `node e2e/content.http.mjs` and `node e2e/content.browser.mjs [screenshots-dir]`.

## Safety rules (built in, not optional)

- **Test database only.** The database name must end in `_test` (default `mongodb://127.0.0.1:27017/alnajah_test`, override with `E2E_MONGODB_URI`). Anything else (for example `alnajah_dev`) is refused before connecting. The suites **empty** the test collections they use.
- **Never your `.env` and never `back/.local-mail`.** The API is a copy of `back/dist` in a fresh temporary folder, started with no `.env`, and writes its own temporary outbox. `node_modules` is linked, not copied. The link and the copy are removed at the end; the link target is never deleted.
- **Never your development servers.** Ports 3100 and 4100 must be free; the browser blocks every request to `localhost:3000` and `localhost:4000` and reports how many it saw (expected: 0).
- **No fixed credentials.** Each run generates a random password. Verification tokens are read from the temporary outbox and never printed.
- `STUDENT_REGISTRATION_ENABLED=true` is set **only in the environment of the temporary API process**.
- No dependency is installed. The suites use `mongoose` and `argon2` from `back/node_modules`, Node's built-in `fetch` and `WebSocket` (Node 22+), and a locally installed Chrome (`E2E_CHROME_PATH` to override).

## Run

From the repository root, with MongoDB running locally and **no** other process on 3100 or 4100. Do not run them while `npm test` runs in `back/`, because both empty `alnajah_test`.

```sh
# HTTP suite
(cd back && npm run build)
node e2e/student-membership.http.mjs

# Browser suite (the frontend must be built for the isolated API)
(cd front && NEXT_PUBLIC_API_BASE_URL=http://localhost:4100/api/v1 npm run build)
node e2e/student-membership.browser.mjs            # screenshots go to a temporary folder
node e2e/student-membership.browser.mjs ./shots    # or to a folder of your choice (do not commit it)

# Afterwards, if you use `next start` locally, rebuild the frontend with your normal settings:
(cd front && npm run build)
```

The exit code is `0` only when every check passed. The last line prints `N/N checks passed`.

## Not included

The older Sprint 1–3 browser suites:
- teacher registration (59 checks);
- admin (80);
- teacher groups (43).

They are still kept outside the repository as one-off verification scripts. Their results are recorded in `back/docs/sprint2-final-verification.md`, `back/docs/sprint3-frontend-teacher-groups.md` and `back/docs/sprint3-final-verification.md`. They are **not** reproducible from this repository yet.

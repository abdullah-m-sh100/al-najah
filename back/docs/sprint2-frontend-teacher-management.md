# Sprint 2 — Frontend: admin teacher management (S2-UNIFIED-04)

_Contract used: `contracts/sprint2-teacher-approval-contract.md` (v1.0). Branch `development`. Frontend work **not committed** (for review)._

## 1. Routes

| Route | What it is |
| --- | --- |
| `/admin` | Unchanged placeholder home; the admin area now has a navigation bar (لوحة الإدارة · **إدارة المعلمين**) |
| `/admin/teachers` | Teacher list — `?status=pending_approval\|approved\|rejected\|all` (default: pending, left out of the URL) and `?page=` |
| `/admin/teachers/details?id=<id>` | One teacher, with approve / reject. `&from=` remembers the list view for "back" |

All three are under the existing `/admin` `RouteGuard` (admin + approved); the API authorises every call again.

**Why `details?id=` and not `[id]`.** `next.config.ts` enables Cache Components. Under it, a dynamic segment without `generateStaticParams` makes every `usePathname()` above it suspend — including the one in the root layout's `AuthProvider` — and the build fails unless the whole provider is wrapped in `Suspense` (a change to every page's shell). A static route that reads the id with `useSearchParams` inside `Suspense` is the same pattern `/login` and `/verify-email` already use. Verified in the Next.js 16 docs shipped in `node_modules/next/dist/docs` (`use-pathname.md`, `dynamic-routes.md`).

## 2. Files

| File | Role |
| --- | --- |
| `src/features/admin/types.ts` | Response types, exactly the contract's fields |
| `src/features/admin/teachers.ts` | Pure logic: URL ⇄ filter/page, API paths, `canDecide`, reason check (same rules as the API), error classification, Arabic dates |
| `src/features/admin/copy.ts` | Every Arabic string of these screens |
| `src/features/admin/api.ts` | `listTeachers`, `getTeacher`, `approveTeacher`, `rejectTeacher` on the existing `apiRequest` |
| `src/features/admin/components/admin-nav.tsx` | Admin navigation (`aria-current`) |
| `src/features/admin/components/status-badge.tsx` | Status = text + icon (never colour only) |
| `src/features/admin/components/confirm-dialog.tsx` | Native `<dialog>` + `showModal()` |
| `src/features/admin/components/teacher-list-view.tsx` | List, filters, table / cards, pagination |
| `src/features/admin/components/teacher-details-view.tsx` | Details and the two decisions |
| `src/app/admin/layout.tsx` | Adds the admin navigation inside the guard |
| `src/app/admin/teachers/page.tsx`, `…/details/page.tsx` | Pages (Suspense boundaries) |
| `src/features/auth/types.ts`, `messages.ts`, `src/lib/api-client.ts` | The two new error codes, their Arabic texts, `details.status` of the conflict, reason field texts |
| `src/components/ui/button.tsx` | `danger` variant (existing `danger` token) for the reject confirmation |
| `src/components/ui/textarea.tsx` | The counter is linked to the field (`aria-describedby`); look unchanged |
| `tests/admin-teachers.test.ts` | 20 unit tests; `tests/messages.test.ts` count 20 → 22 codes |

No dependency was added. No i18n library, no locale segment, no visual-identity change.

## 3. API integration

Existing client: `credentials: "include"` (HttpOnly cookie), JSON bodies on POST (`{}` for approve; `{}` or `{ reason }` for reject), envelope unwrapped, `ApiRequestError` on failure, unknown codes → `INTERNAL_SERVER_ERROR`. Nothing is stored in `localStorage` / `sessionStorage`; role and status always come from `/auth/me`. CORS, Origin checks and JSON-only writes untouched.

## 4. Behaviour

- **List.** One bounded request per view (`pageSize=20`). Filter links (`aria-current`) reset to page 1; pagination keeps the filter; invalid URL values fall back to pending / page 1. "صفحة X من Y", previous / next disabled at the ends, from the server's `pagination`. Empty message per filter; a page past the end offers "العودة إلى الصفحة الأولى". Rows: name, email (`dir="ltr"`), status, registration date, and "مراجعة الطلب" (pending) or "عرض التفاصيل".
- **Details.** Name, email, phone, status, email verified, registration date, last login, decision date, rejection reason (rejected only; "لم يُذكر سبب." if none), subjects, Arabic grade labels, years, biography (plain text). Missing profile → Arabic notice and no decision buttons. Malformed id → "not found" without a request; API 404 → same card with a way back.
- **Approve.** Only for `pending_approval` with a profile. Dialog "هل أنت متأكد من اعتماد هذا المعلم؟" + the effect; focus starts on "إلغاء". Escape / إلغاء send nothing. While sending, every control is disabled and a ref blocks a second click. Success: "تم اعتماد المعلم بنجاح", then the teacher is **reloaded from the server** (no optimistic state).
- **Reject.** Optional reason (textarea focused), hint "سيتمكن المعلم من رؤية سبب الرفض.", counter "n من 500 حرفًا" linked to the field. Checked as the API checks it (≤ 500 characters after trimming, Arabic letters, no control characters); an empty field sends no reason — nothing is invented. Both dialogs carry the notification note (S2-UNIFIED-07): the teacher's notice is stored in the local outbox during development and is not sent to the real address; a failed notice does not change the decision. Success: "تم رفض طلب المعلم", reload.
- **Errors.** 401 / blocked account → the existing provider (login with the "انتهت جلستك" notice, or the rejected/suspended notice); 403 → Arabic "no permission", no retry; 404 → not found card; `409 TEACHER_STATUS_CONFLICT` → "تم اتخاذ قرار بشأن هذا المعلم مسبقًا…" and reload; `409 TEACHER_PROFILE_MISSING` → Arabic message and reload; network / 500 on a load → message + "إعادة المحاولة"; on a decision → message inside the dialog, **never retried automatically**. Server messages and stack traces are never shown.

## 5. Accessibility, RTL, responsive

Real `<table>` (caption, `scope="col"`, row headers) in a focusable labelled scroll region from 768 px; below it the same data as a card list (nothing dropped). Native modal dialog: focus trap, Escape, `aria-labelledby` / `aria-describedby`, focus returns to the opener. `aria-live` for results and decisions, labelled status spinners, visible 2 px focus ring, touch targets ≥ 44 px on the new controls, status never by colour only, RTL arrows/chevrons, Cairo, `dir="ltr"` only for emails and phones.

## 6. Verification

| Check | Result |
| --- | --- |
| Frontend `typecheck` / `lint` / `test` / `build` | ✅ / ✅ / **92/92** (72 + 20) / ✅ |
| Real Chromium E2E (scratchpad `s2u04-admin-e2e.mjs`) | **71/71** (S2-UNIFIED-05; 69/69 in S2-UNIFIED-04) — production Next.js `:3100` → compiled API `:4100` → `alnajah_test` |

The E2E covers: navigation; pending default, approved, rejected, all; pagination (20 + 5) and filter reset; invalid URL; details, missing profile, unknown and malformed id; approve dialog (focus, Tab trap, Escape, cancel, success, **one request for a double click**, database actor); reject (focus, counter, 501 characters and non-Arabic refused without a request, success with reason, success without reason); **a second admin decides first → 409 → reload**; mocked responses in the real browser (empty, loading, 403, 500 + retry, network + retry, 404, `TEACHER_PROFILE_MISSING`, network failure of a decision, 401); 320 / 375 / 768 / 1280 / 1440 px with no overflow; Arabic-only text, `rtl`, Cairo, focus ring; logout, old cookie refused; approved teacher, pending teacher, student redirected away and refused by the API (403); rejected teacher's login shows the reason; a session revoked server-side → login with the notice; nothing in web storage; no page exception.

**Isolation.** The owner's dev servers (`:3000` / `:4000`, `alnajah_dev`) were running and were not touched. The test started its own API (`alnajah_test`, `DOTENV_CONFIG_PATH` → no file), a frontend built for `:4100`, blocked and counted every browser request to `:4000` (**0**), and refused to run unless connected to `alnajah_test`. The frontend was rebuilt with its normal settings afterwards.

**Not automated:** component render tests (no React test runner — OD-20; the scenarios run in the real browser instead); screen-reader output was not listened to.

## 7. Limitations

- Notifications to teachers are not implemented (backend TA-D-08); the UI says so.
- The list is not refreshed live; it reloads on every visit and after every decision (from the server).
- Suspension, reinstatement and re-opening are not offered (not in the API).

## 8b. Rate limits (S2-UNIFIED-06)

`429 RATE_LIMITED` from the admin limiter (TA-D-12) is its own failure kind: "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد قليل." (with the wait in seconds when the server sends a sane `retryAfterSeconds`). Lists offer a manual retry; a decision shows the message in its dialog; nothing is retried automatically. `src/features/admin/components/error-message.ts` chooses the text; `classifyFailure` / `retryAfterOf` in `teachers.ts`. Chromium E2E 73/73.

## 8. Final review (S2-UNIFIED-05)

- Focus after a successful decision moves to the teacher heading (it was lost on `<body>` because the opener is disabled and then removed).
- The list total is announced once (visible copy `aria-hidden`).
- Every displayed field checked against the backend mapper and contract §4; nothing is inferred. `emailVerified` is the contract boolean, not the private `emailVerification` object.
- Real approval on `alnajah_dev` performed by the owner in this UI and verified read-only (status `approved`, decided by the existing admin, teacher reaches `/teacher`).

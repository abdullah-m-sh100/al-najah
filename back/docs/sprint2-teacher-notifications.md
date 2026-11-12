# Sprint 2 — Teacher decision notifications (S2-UNIFIED-07)

_Contract: teacher approval TA-D-08 (rules) and TA-D-13 (implementation). Labels: **IMPLEMENTED** · **TESTED** · **DEFERRED** · **PRODUCTION BLOCKER**._

**Local storage is not delivery.** In development the notices are written to a folder on the developer's machine; nothing is sent to anyone. No production mail provider exists (OD-03 open).

## 1. Architecture (IMPLEMENTED · TESTED)

The existing `MailService` gained one method, `sendTeacherDecisionEmail({ to, fullName, decision, reason, loginUrl })`, implemented by every existing service — no second mail architecture, no dependency, no queue:

| Service | When | Decision notice |
| --- | --- | --- |
| `LocalOutboxMailService` | development + `MAIL_LOCAL_OUTBOX=true` | Rendered and saved in `back/.local-mail` (same file format, naming, ordering, owner-only permissions and 30-message cap as verification emails); log line with the decision and a masked recipient only |
| `DevelopmentMailService` | development without the outbox | Rendered (template errors surface), nothing sent, masked log line |
| `InMemoryMailService` | tests | Kept in `decisions` / `renderedDecisions`; `failDecisionsWith` simulates an outage |
| `UnconfiguredMailService` | production (always, whatever the flags) | Throws `MailNotConfiguredError`: the notice is reported as not sent |

Outbox files now carry `kind` (`verification` / `teacher_decision`) and, for notices, `decision`. Files written before have no `kind` and are read as verification emails. `npm run mail:outbox` lists both kinds; `--latest` / `--to` print **verification links only** (a notice has none).

## 2. Templates (IMPLEMENTED · TESTED) — `src/modules/mail/templates/teacher-decision-email.ts`

| | Approval | Rejection |
| --- | --- | --- |
| Subject (fixed, no personal data) | تم اعتماد حسابك في منصة النجاح | تحديث بشأن طلب تسجيلك في منصة النجاح |
| Body | Greeting; approval; "you can now log in…"; a login button to `{FRONTEND_URL}/login`; "we will never ask for your password by email"; good wishes | Greeting; not approved; **"سبب الرفض:" + the stored reason** when one exists (omitted otherwise — nothing invented); "للاستفسار، يُرجى التواصل مع إدارة المنصة."; thanks |
| Links | The public login page only | None; no re-apply or appeal action (not implemented) |

Both: HTML `lang="ar" dir="rtl"` and a plain-text alternative, the verification email's table layout and identity colours (#1E3A8A, #3B82F6, #14B8A6, #F3F4F6, #FFFFFF), Cairo font stack, Western digits. The name and the reason are cleaned (control and bidi/format characters removed, bounded) and HTML-escaped; reason lines become `<br>` after escaping. No token, password, reset link or internal id.

## 3. Delivery timing and failure semantics (IMPLEMENTED · TESTED)

1. Admin authenticated, authorized, rate-limited; teacher and profile validated.
2. The conditional atomic update (`status: "pending_approval"` in the filter).
3. Only if it matched: (rejection) session revocation, then **the notice**, built from the **persisted** record — recipient, name and stored reason — of the **persisted** status.
4. The send is awaited, its failure caught and logged as `admin.teachers.notification_failed teacherId=… decision=… error=<class>`; the response is the normal `200`. Nothing is rolled back, nothing retried, nothing claimed delivered.

Consequences: a `400`, `401`, `403`, `404`, `409`, `429` or a failed update sends **nothing**; of concurrent decisions on one teacher exactly one is committed and exactly one notice is sent, of that kind; a repeated decision is `409` and sends nothing; no notice is sent retroactively for teachers decided before this change.

**Not guaranteed (DEFERRED):** there is no durable queue. A crash between the update and the send loses that notice, and a provider outage is only logged. A transactional outbox (a notification document written with the decision, delivered and retried by a worker) is the future option. The send runs inside the request; a production provider must therefore have a short timeout.

## 4. Privacy

Recipient from the database only (request bodies stay strict; `to`/`email`/`recipient` → `400`). Logs: ids, the decision and the error class — never the address (outbox lines mask it), the name, the reason or any content. The admin API response is unchanged (no notification field, no delivery claim). Outbox files stay local, git-ignored, owner-only, never served over HTTP.

## 5. Frontend (IMPLEMENTED · TESTED)

Both confirmation dialogs say: "بعد حفظ القرار تُنشأ رسالة إشعار للمعلم. يُحفظ إشعار المعلم في صندوق البريد المحلي أثناء التطوير، ولا يُرسل إلى بريده الإلكتروني الحقيقي. تعذّر الإشعار لا يغيّر القرار." The former "no email is sent" text is gone; no text claims a delivery; the success messages are unchanged.

## 6. Evidence

| Suite | Result |
| --- | --- |
| `tests/teacher-notifications.test.ts` | 26 tests: templates (subjects, RTL, colours, text, escaping, reason/no reason, no secrets, URL check), outbox (kinds, ordering, legacy files, cap, link selection, masked logs), integration on `alnajah_test` (after-commit timing, persisted recipient, stored reason, 400/401/403/404/409/429/failed update → none, 3 races → one, provider failure → 200 + decision kept + safe log + no retry, no unhandled rejection, registration intact, nothing retroactive), production never uses the outbox |
| Mutation checks | duplicate send → 8 failures; send before the update → 6; failure not caught → 2 (all reverted) |
| Frontend unit | 3 tests (honest note, no delivery claim, success messages) |
| Chromium E2E (isolated copy of the compiled API with a **temporary** outbox, `alnajah_test`) | 80/80, incl. 7 notification checks: one approval notice, one rejection notice with the reason, none without a reason block, the race notifies only the committed decision, four decisions → four notices, honest dialog notes |

## 7. Status

| Item | State |
| --- | --- |
| Approval / rejection notices, templates, timing, failure policy | IMPLEMENTED · TESTED |
| Local outbox for notices | IMPLEMENTED · TESTED (development only) |
| Real delivery (provider, domain, SPF/DKIM/DMARC, bounces) | **PRODUCTION BLOCKER — OD-03 open** |
| Durable delivery / retries (transactional outbox) | DEFERRED |

# 04 — عقود الـ API

| | |
| --- | --- |
| **الإصدار** | P0 v1.0 (2026-11-15) — **عقود فقط**؛ لا مسار يُنشأ في P0 |
| **المرجع** | [02](./02-APPROVED-BUSINESS-RULES.md) · [03](./03-DATA-MODEL-AND-INDEXES.md) · [05](./05-WORKSPACE-STATE-MACHINES.md) · [07](./07-ADMIN-STUDENT-MANAGEMENT.md) · [09](./09-SECURITY-AND-PRIVACY.md) |

## 0. الاتفاقيات (مطابقة للمعتمد حاليًا)

| البند | القاعدة | المصدر |
| --- | --- | --- |
| البادئة | `/api/v1`. مسارات المسؤول `/admin/*`، والمعلم `/teacher/*`، والطالب `/student/*`، والمصادقة `/auth/*` | `modules/index.ts` |
| غلاف النجاح | `{ "success": true, "data": …, "message": "…" }` (الرسالة إنجليزية للمطوّر، والواجهة تترجم بالرمز) | `utils/api-response.ts` |
| غلاف الخطأ | `{ "success": false, "error": { "code", "message", "details"? } }` | نفسه |
| **كل تغيير حالة POST** | لا `PATCH`/`DELETE`. الجسم JSON، و`Content-Type: application/json` إلزامي حتى الجسم الفارغ `{}` | اتفاقية S-1/S-4 |
| الأجسام | `z.strictObject`: أي حقل غير معروف ⇒ `400 VALIDATION_ERROR` وفي `details` عنصر `{ path, code: "unrecognized_key", message }` | `groups.schemas.ts` |
| أخطاء التحقق | `400 VALIDATION_ERROR` و`details` **مصفوفة** `[{ path, code, message }]` بالرموز: `required, invalid_type, too_short, too_long, invalid_format, invalid_email, invalid_phone, weak_password, invalid_enum, too_few_items, too_many_items, out_of_range, unrecognized_key` | `types/api.ts` |
| المعرّفات في المسار | `:id` سداسي عشري من 24 خانة، يُحوَّل إلى أحرف صغيرة؛ غير ذلك `400` | `teacherIdParamsSchema` |
| الترقيم | استعلام `page` (≥1، حد 1000) و`pageSize` (افتراضي 20، أقصى 50). الاستجابة `pagination: { page, pageSize, total, totalPages }` | المعلمون/المجموعات |
| معاملات استعلام مكررة | `?a=1&a=2` ⇒ `invalid_type` | `listTeachersQuerySchema` |
| **404 الموحّد** | غياب المورد أو عدم تملّكه ⇒ **`404 NOT_FOUND`** برسالة عامة (لا إفصاح) | F-13 |
| حراس المسؤول | `requireAuth → requireRole("admin") → requireApproved` ثم حدّا المعدل (قراءة 120/د، كتابة **10/د**) | F-14 |
| حراس المعلم | `requireAuth → requireRole("teacher") → requireApproved` + محدّدات المعلم | `teacher-groups.routes.ts` |
| حراس الطالب | `requireAuth → requireRole("student") → requireApproved` | `student.routes.ts` |
| التخزين المؤقت | `Cache-Control: no-store` على كل المسارات (مركّب على نقاط التركيب) | `app.ts` |
| حارس الفهارس | `503 SERVICE_UNAVAILABLE` حتى تُنشأ الفهارس المطلوبة (03 §11.4) | G-D-04 |
| تعطيل العلم | `WORKSPACES_ENABLED=false` ⇒ مسارات المساحات/التصنيف/الكتالوج العام **غير مركّبة** (404 العام) | 03 §14 |

## 1. فهرس المسارات

| # | المسار | الجهة | المرحلة | العلم |
| --- | --- | --- | --- | --- |
| A | `GET /auth/subjects` | عام | P3 | ✓ |
| B | `POST /auth/teacher/complete-registration` (تعديل) | عام | P4 | ✓ |
| C | `GET\|POST /admin/subjects[...]` | مسؤول | P3 | ✓ |
| D | `GET /teacher/workspaces` | معلم | P4 | ✓ |
| E | `POST /teacher/workspaces` | معلم | P4 | ✓ |
| F | `POST /teacher/workspaces/:id/withdraw` | معلم | P4 | ✓ |
| G | `GET /admin/workspaces[/:id]` + `POST …/approve\|reject\|suspend\|reactivate\|archive`، وتعديل `POST /admin/teachers/:id/approve\|reject` | مسؤول | P4 | ✓ |
| H | `GET /teacher/groups?workspaceId=\|unclassified=` (تعديل) | معلم | P5 | ✓ |
| I | `POST /teacher/groups` (تعديل) | معلم | P5 | ✓ |
| J | `GET /teacher/classifications`، `POST /teacher/groups/:id/classification`، `POST /teacher/classifications/:id/withdraw` | معلم | P6 | ✓ |
| K | `GET /admin/classifications[/:id]` + `POST …/approve\|reject` | مسؤول | P6 | ✓ |
| L | `GET /admin/students` | مسؤول | P1 | — |
| M | `GET /admin/students/:id` | مسؤول | P1 | — |
| N | `GET /admin/students/:id/memberships` | مسؤول | P1 | — |
| O | `POST /admin/students/:id/suspend` | مسؤول | P2 | — |
| P | `POST /admin/students/:id/reactivate` | مسؤول | P2 | — |
| Q | `GET /admin/audit-log` | مسؤول | P2 | — |
| R | تعديل DTOs الطالب (`group.subject`) والمعلم (`student.accountStatus`) | طالب/معلم | P5 / P2 | جزئيًا |
| S | **مؤجَّل — غير منفَّذ:** حذف الطالب | — | — | — |

---

## A. كتالوج المواد العام

**`GET /auth/subjects`** — بلا مصادقة (يُستعمل قبل التسجيل).

| البند | القيمة |
| --- | --- |
| الحراس | لا مصادقة. محدّد معدل بالـ IP (قراءة): **60/دقيقة** (حد تقني مقترح، OD-45-20) |
| الطلب | لا معاملات |
| النجاح `200` | `data: { subjects: [{ "id": "…", "name": "الرياضيات" }, …] }` — **النشطة فقط**، مرتبة أبجديًا (IDX-10)، بلا ترقيم (≤ 200) |
| الأخطاء | `429 RATE_LIMITED`، `503 SERVICE_UNAVAILABLE` (فهرس) |
| الأمان | لا حقل غير `id`,`name`. لا مسؤول ولا تواريخ. يُضاف المسار إلى قائمة GET المسموحة (§T) |

## B. اختيار المادة الأولى عند تسجيل المعلم

**`POST /auth/teacher/complete-registration`** (المسار القائم). ما تغيّر **فقط**: مجموعة الحقول المقبولة ومعالجتها.

| المرحلة | الأجسام المقبولة (`strictObject`) |
| --- | --- |
| **C0** (علم مغلق) | كما اليوم: `{ token, fullName, phone, password, subjects[1..10], gradeLevels[], yearsOfExperience, bio }` |
| **C1** (علم مفتوح) | `{ token, fullName, phone, password, gradeLevels[], yearsOfExperience, bio }` **+ أحد** (بالضبط): `subjectId: "<24hex>"` **أو** `requestedSubjectName: "…"` (2–50، طلب مادة غير موجودة) **أو** `subjects: ["…"]` بعنصر واحد (**اسم مستعار توافقي** لـ`requestedSubjectName`) |
| **C2** (بعد OD-45-12) | **أحد** `subjectId` أو `requestedSubjectName` فقط؛ `subjects` ⇒ `unrecognized_key` |

**المعالجة (C1):**
1. تحقق الحقول ثم **التحقق من المادة قبل أي كتابة** (فشلها لا يستهلك رمز التحقق).
2. `subjectId`: يجب أن تكون مادة **نشطة**: مجهولة ⇒ `404 NOT_FOUND`، مؤرشفة ⇒ `409 SUBJECT_ARCHIVED`.
3. `requestedSubjectName` (أو `subjects` بعنصر واحد في C1): يُطبَّع كما اليوم ويصبح `requestedSubjectName` للمساحة (**طلب**، D1، R-10) بلا `subjectId`.
4. الإنشاء الحالي للمستخدم والملف (بالتعويض القائم)، ويُكتب `teacherProfile.subjects = [displayName]`.
5. حجز خانة (حية + معلّقة) ثم إدراج مساحة `pending_approval` بمصدر `registration` (05 §3).
6. فشل الخطوة 5 بعد نجاح 4: **لا يُلغى الحساب** (نفس مبدأ الطالب في Sprint 3)؛ يُسجَّل `workspaces.registration.workspace_insert_failed` ويُصلح عند الاعتماد/المطابقة (05 §5).

**النجاح `201`** (كما اليوم) + عند العلم المفتوح: `data.workspace: { id, status: "pending_approval", subject: {id,name} | null, requestedSubjectName: string | null }`.

**أخطاء جديدة:** `409 SUBJECT_ARCHIVED`، `400 VALIDATION_ERROR` (أحد الحقول الثلاثة بالضبط في C1، وأحد الاثنين في C2). الأخطاء القائمة (رمز غير صالح/منتهٍ، بريد مسجَّل، …) كما هي.

## C. إدارة كتالوج المواد (مسؤول)

`AdminSubject`: `{ "id", "name", "status": "active"|"archived", "createdAt", "updatedAt", "archivedAt": null|ISO }`.

| المسار | الجسم | النجاح | الأخطاء |
| --- | --- | --- | --- |
| `GET /admin/subjects?status=active\|archived&page&pageSize` | — | `{ subjects: AdminSubject[], pagination }` (افتراضي `active`) | 400, 503 |
| `POST /admin/subjects` | `{ name }` | `201 { subject }` | 400, `409 SUBJECT_DUPLICATE` (تكرار `nameKey`)، `409 SUBJECT_LIMIT_REACHED` (200 نشطة)، 429 |
| `POST /admin/subjects/:id/rename` | `{ name }` | `200 { subject }` | 400, 404, `409 SUBJECT_DUPLICATE` |
| `POST /admin/subjects/:id/archive` | `{}` | `200 { subject }` | 404, `409 SUBJECT_STATUS_CONFLICT` `{ status }` |
| `POST /admin/subjects/:id/restore` | `{}` | `200 { subject }` | 404, `409 SUBJECT_STATUS_CONFLICT`, `409 SUBJECT_LIMIT_REACHED` |

- الأرشفة **لا تغيّر** أي مساحة قائمة (R-04). إعادة التسمية تغيّر الاسم المعروض في كل مكان.
- كل عملية **تُدقَّق** (`subject.created|renamed|archived|restored`).

## D. قائمة مساحات المعلم

**`GET /teacher/workspaces?status=…&page&pageSize`** — `status` ∈ `live` (افتراضي: pending_approval|active|suspended) | `pending_approval` | `active` | `rejected` | `withdrawn` | `suspended` | `archived`.

`TeacherWorkspace`:
```json
{
  "id": "…", "subject": { "id": "…", "name": "الرياضيات" },
  "requestedSubjectName": null, "origin": "request",
  "status": "active", "statusReason": null,
  "requestedAt": "…", "statusChangedAt": "…", "groupsCount": 3
}
```
- `subject` = `null` عندما تكون المادة طلبًا نصيًّا قيد المراجعة، وعندها `requestedSubjectName` غير فارغ.
- `statusReason` يظهر **للمرفوضة فقط** (مكتوب للمعلم)؛ للإيقاف والأرشفة `null` (OD-45-18).
- `groupsCount`: عدّ مجموعات المساحة (IDX-15) — صفر لغير الفعّالة والمعلّقة.
- النجاح: `{ workspaces: TeacherWorkspace[], pagination }`. الأخطاء: 400, 503.

## E. طلب مادة إضافية

**`POST /teacher/workspaces`**

| الجسم (`strictObject`) | |
| --- | --- |
| `subjectId` **أو** `requestedSubjectName` (بالضبط أحدهما) | الثاني نص 2–50 حرفًا (طلب مادة غير موجودة، D1) |
| `note` اختياري | ≤ 300 حرف، نص عادي |

| النتيجة | الشرط |
| --- | --- |
| `201 { workspace: TeacherWorkspace }` بحالة `pending_approval` ومصدر `request` | نجاح |
| `400 VALIDATION_ERROR` | الحقلان معًا أو لا شيء، أو طول |
| `404 NOT_FOUND` | `subjectId` مجهول |
| `409 SUBJECT_ARCHIVED` | مادة مؤرشفة |
| `409 WORKSPACE_DUPLICATE` | مساحة **حيّة** للمعلم بالمادة نفسها (أو بالاسم المطلوب المطبَّع نفسه) |
| `409 WORKSPACE_LIMIT_REACHED` | 10 مساحات حية (D4) |
| `409 WORKSPACE_PENDING_LIMIT_REACHED` | 3 طلبات معلّقة (D4) |
| `429 RATE_LIMITED` | محدّد الطلبات (OD-45-20: **10/ساعة** لكل معلم، مقترح) |

التزامن: الحدّان يُفرضان بحجز ذرّي واحد (05 §3)، والتفرد بالفهرسين IDX-11/12 (خطأ `E11000` ⇒ `WORKSPACE_DUPLICATE`). **لا انتظار بعد الرفض** (D4): الطلب المتكرر مباشرة بعد `rejected` مسموح.

## F. سحب طلب مساحة

**`POST /teacher/workspaces/:id/withdraw`** — الجسم `{}`.

| | |
| --- | --- |
| الانتقال | `pending_approval → withdrawn` (شرطي، `live=false` في التحديث نفسه) ثم تحرير الخانات |
| النجاح | `200 { workspace }` |
| الأخطاء | `404 NOT_FOUND` (غير ملك المعلم/مجهول)، `409 WORKSPACE_STATUS_CONFLICT { status }` (غير معلّقة) |

## G. مساحات المسؤول، وتعديل اعتماد المعلم

`AdminWorkspace`:
```json
{
  "id": "…",
  "teacher": { "id": "…", "fullName": "…", "email": "…", "status": "approved" },
  "subject": { "id": "…", "name": "…" },
  "requestedSubjectName": null,
  "origin": "registration|request|legacy",
  "status": "pending_approval",
  "note": null, "statusReason": null,
  "requestedAt": "…", "statusChangedAt": null
}
```
(لا يُعاد `statusChangedBy` ولا معرّف مسؤول، كما في DTOs المعلمين الحالية.)

| المسار | الجسم | الانتقال | الأخطاء |
| --- | --- | --- | --- |
| `GET /admin/workspaces?status=&origin=&teacherId=&page&pageSize` | — | الافتراضي `pending_approval`، الأقدم أولًا (IDX-14) | 400, 503 |
| `GET /admin/workspaces/:id` | — | `{ workspace }` | 404 |
| `POST …/:id/approve` | `{}` أو `{ subjectId }` (انظر أدناه) | `pending_approval → active` | 404, `409 WORKSPACE_STATUS_CONFLICT`, `409 TEACHER_STATUS_CONFLICT`, `409 SUBJECT_ARCHIVED`, `409 WORKSPACE_DUPLICATE`, `422 SUBJECT_MAPPING_REQUIRED`, `422 SUBJECT_MAPPING_INVALID` |
| `POST …/:id/reject` | `{ reason? }` (قاعدة السبب القائمة) | `pending_approval → rejected` | 404, `409 WORKSPACE_STATUS_CONFLICT` |
| `POST …/:id/suspend` | `{ reason }` (إلزامي، خاص) | `active → suspended` | 404, 409 |
| `POST …/:id/reactivate` | `{}` | `suspended → active` | 404, 409 |
| `POST …/:id/archive` | `{ reason }` (إلزامي، خاص) | `active\|suspended → archived` (**نهائي في V1**، OD-45-17) | 404, 409 |

**قاعدة `approve`:**
- المساحة ذات مادة من الكتالوج (`subjectId != null`): الجسم `{}`؛ إرسال `subjectId` ⇒ `422 SUBJECT_MAPPING_INVALID`.
- المساحة بمادة مطلوبة نصًّا (`subjectId == null`): `subjectId` **إلزامي** (ربط بمادة **نشطة موجودة**، D1/R-03) وإلا `422 SUBJECT_MAPPING_REQUIRED`. التحديث الشرطي: `{ _id, status: "pending_approval", subjectId: null }` → `{ subjectId, requestedSubjectKey: null, status: "active", live: true, … }`؛ التفرد يرفض التكرار (`WORKSPACE_DUPLICATE`).
- يجب أن يكون المعلم `approved` (وإلا `409 TEACHER_STATUS_CONFLICT`): لا تُفعَّل مساحة لمعلم غير معتمد. (مساحة التسجيل تُفعَّل ضمن اعتماد المعلم، أدناه.)
- يُدقَّق كل قرار (`workspace.approved|rejected|suspended|reactivated|archived`)، وتبقى أسباب الإيقاف والأرشفة **في التدقيق فقط**.
- حد الكتابة الإدارية القائم (10/د) يسري؛ **لا مسار جماعي** (D15).

**تعديل `POST /admin/teachers/:id/approve` (العلم مفتوح):**

| | |
| --- | --- |
| الجسم | `{}` (مادة من الكتالوج)، أو `{ subjectId }` **إلزامي** إذا كانت مساحة التسجيل مادة مطلوبة نصًّا (`422 SUBJECT_MAPPING_REQUIRED` قبل أي تغيير) |
| التسلسل | (1) التحقق من المادة، (2) تحديث `users` الشرطي القائم، (3) تفعيل مساحة التسجيل شرطيًا، (4) تدقيق `teacher.approved` + `workspace.approved`، (5) الإشعار القائم |
| الاستجابة | `{ teacher, workspace }` حيث `workspace` يعكس **الحالة الفعلية** |
| فشل (3) بعد (2) | يبقى المعلم معتمدًا والمساحة `pending_approval` (تُسجَّل `admin.teachers.workspace_activation_failed`)؛ يُتمّها المسؤول من طابور المساحات (idempotent) وتكشفها المطابقة (INV-09) |
| العلم مغلق | `{}` فقط كما اليوم |

**تعديل `POST /admin/teachers/:id/reject`:** تُرفض مساحة التسجيل المعلّقة (`rejected`) بدون سبب مستقل، ويُدقَّق `teacher.rejected`. **ملاحظة:** تدقيق اعتماد/رفض المعلم **إضافة** لا تغيّر سلوكه (R-65).

## H. ترشيح مجموعات المعلم بالمساحة

**`GET /teacher/groups?workspaceId=<24hex>|unclassified=true&page&pageSize`**

| | |
| --- | --- |
| المعاملات | `workspaceId` **أو** `unclassified=true` (قيمتها الوحيدة `true`)؛ معًا ⇒ 400. الغياب = **كل مجموعات المعلم** (السلوك الحالي، توافق) |
| العلم مغلق | المعاملان `unrecognized_key` ⇒ 400 (مطابق لـSprint 4) |
| `workspaceId` | يجب أن تكون ملك المعلم؛ غير ذلك ⇒ `404 NOT_FOUND` (لا إفصاح). **أي حالة** مساحة مسموح بها للقراءة (R-31) |
| `unclassified=true` | `workspaceId: null` (IDX-15) |
| النجاح | `{ groups: TeacherGroup[], pagination }` حيث `TeacherGroup` = الحقول الحالية + `workspaceId: string\|null` و`subject: {id,name}\|null` و`classification: { id, status }\|null` (اقتراح مفتوح إن وُجد) |

**المعاملان مقبولان فقط على هذا المسار وعلى `POST /teacher/groups`** (نقاط التقييد). كل المسارات المعنونة بمعرّف المجموعة (`/groups/:id`، العضويات، الدروس…) **تتجاهل** ما يتعلق بالمساحة: سلطتها `teacherId` + حالة مساحة المجموعة نفسها (09 §5).

## I. إنشاء مجموعة داخل مساحة

**`POST /teacher/groups`**

| العلم مغلق | `{ name, description }` كما اليوم (`workspaceId` ⇒ `unrecognized_key`) |
| --- | --- |
| **العلم مفتوح** | `{ name, description, workspaceId }` — `workspaceId` **إلزامي** (D5/R-20) |

التسلسل: التحقق ← ملكية المساحة (`workspaceId` + `teacherId` من الجلسة) ← حالتها `active` ← الإنشاء الحالي (توليد الرمز وإعادة المحاولة عند التصادم) مع `workspaceId` و`workspaceSource: "native"` و`workspaceAssignedAt` **في المستند نفسه**.

| النتيجة | الشرط |
| --- | --- |
| `201 { group: TeacherGroup }` | نجاح |
| `400 VALIDATION_ERROR` | `workspaceId` غائب/غير صالح |
| `404 NOT_FOUND` | المساحة غير مملوكة/مجهولة |
| `409 WORKSPACE_NOT_ACTIVE { status }` | مملوكة لكن غير `active` (معلّقة/مرفوضة/موقوفة/مؤرشفة…) |
| أخطاء قائمة | `503 SERVICE_UNAVAILABLE` (فهرس الرمز)، `429` |

المعلم بلا مساحة نشطة لا يستطيع الإنشاء، لكن **مجموعاته القديمة سليمة** (R-21).

## J. اقتراحات تصنيف المعلم

`TeacherClassification`:
```json
{
  "id": "…", "group": { "id": "…", "name": "…" },
  "workspace": { "id": "…", "subject": { "id": "…", "name": "…" } },
  "status": "proposed", "decisionReason": null,
  "proposedAt": "…", "decidedAt": null, "activatedAt": null
}
```

| المسار | الجسم | النتيجة | الأخطاء |
| --- | --- | --- | --- |
| `GET /teacher/classifications?status=open\|proposed\|approved\|rejected\|withdrawn\|activated\|reverted&page&pageSize` | — | `{ classifications, pagination }` (الافتراضي `open`) | 400 |
| `POST /teacher/groups/:id/classification` | `{ workspaceId }` | `201` اقتراح جديد، أو `200` تعديل الهدف **ما دام `proposed`** | `404 NOT_FOUND` (مجموعة/مساحة غير مملوكة)، `409 GROUP_ALREADY_CLASSIFIED` (للمجموعة مساحة)، `409 WORKSPACE_NOT_ACTIVE`، `409 CLASSIFICATION_STATUS_CONFLICT { status }` (اقتراح `approved` مفتوح، أو سباق الفهرس IDX-16) |
| `POST /teacher/classifications/:id/withdraw` | `{}` | `200 { classification }` | `404`, `409 CLASSIFICATION_STATUS_CONFLICT` (غير `proposed`) |

- `teacherId` يؤخذ من المجموعة **المخزّنة** لا من الطلب. المساحة الهدف يجب أن تكون **ملك المعلم نفسه وبحالة `active`** (R-23).
- المرفوض يُصحَّح بـ`POST …/classification` جديد ينشئ مستندًا جديدًا (R-26).
- المعلم يرى المجموعات الواجبة التصنيف عبر `GET /teacher/groups?unclassified=true` (لا مسار جديد لذلك).
- محدّد معدل مقترح: **120/ساعة** لكل معلم (OD-45-20).

## K. قرارات تصنيف المسؤول

`AdminClassification` = `TeacherClassification` + `teacher: { id, fullName }`.

| المسار | الجسم | الانتقال | الأخطاء |
| --- | --- | --- | --- |
| `GET /admin/classifications?status=&teacherId=&page&pageSize` | — | الافتراضي `proposed`، الأقدم أولًا (IDX-19) | 400 |
| `GET /admin/classifications/:id` | — | `{ classification }` | 404 |
| `POST …/:id/approve` | `{}` | `proposed → approved` (**لا يمس المجموعة**، R-25) | 404, `409 CLASSIFICATION_STATUS_CONFLICT`, `409 WORKSPACE_NOT_ACTIVE` (الهدف لم يعد نشطًا), `409 GROUP_ALREADY_CLASSIFIED`, `409 TEACHER_STATUS_CONFLICT` |
| `POST …/:id/reject` | `{ reason? }` | `proposed → rejected` | 404, 409 |

- **لا مسار HTTP لتفعيل التصنيف**: التفعيل أمر صيانة محروس (06 §5، OD-45-16).
- كل قرار يُدقَّق (`classification.approved|rejected`).

## L. دليل الطلاب العام

**`GET /admin/students?status=approved|suspended&q=&page&pageSize`**

| المعامل | القاعدة |
| --- | --- |
| `status` | اختياري؛ القيم `approved` أو `suspended`. الغياب = كل الطلاب |
| `q` | اختياري؛ مقصوص؛ 2–100 حرف. إن احتوى `@` ⇒ **بحث ببادئة البريد** (مُصغَّر)؛ وإلا ⇒ **بحث بكلمات الاسم**: حتى 5 كلمات، كل كلمة **بادئة** لكلمة مطبَّعة في اسم الطالب (AND بين الكلمات). غير ذلك `400` |
| الترتيب | الأحدث تسجيلًا أولًا (`_id` تنازليًا) |
| الحراس | حراس المسؤول. بحث الاسم يخضع للحارس (03 §11.4: `503` حتى يكتمل الفهرس والتعبئة) |

`AdminStudentSummary`:
```json
{
  "id": "…", "fullName": "…", "email": "student@example.com",
  "phone": null, "status": "approved",
  "createdAt": "…", "statusChangedAt": null,
  "membershipsByStatus": { "pending": 0, "approved": 2, "rejected": 0, "removed": 1 },
  "teachersCount": 2
}
```
- **يظهر الطالب مرة واحدة**، ويشمل من **لا عضوية له** (أعداد صفرية و`teachersCount: 0`).
- الأعداد من **تجميع واحد للصفحة** (لا N+1)، 07 §4.
- `total` دقيق. صفحة تتجاوز الإجمالي ⇒ قائمة فارغة مع `pagination` سليم.
- النجاح: `{ students: AdminStudentSummary[], pagination }`.
- **لا يُعاد أبدًا:** كلمة المرور/هاشها، رموز التحقق، هاش الجلسة، رموز الانضمام (R-38).

## M. تفاصيل الطالب

**`GET /admin/students/:id`**

```json
{
  "student": {
    "…": "كل حقول AdminStudentSummary",
    "profile": { "ageCategory": "adult", "ageAssurance": "self_declared", "ageDeclaredAt": "…" },
    "relations": {
      "teachers": [ { "id": "…", "fullName": "…", "status": "approved", "groupsCount": 2 } ],
      "subjects": [ { "id": "…", "name": "…" } ],
      "unclassifiedGroupsCount": 1,
      "relationsTruncated": false
    }
  }
}
```
- `404 NOT_FOUND` لمعرّف غير موجود **أو لمستخدم ليس طالبًا** (لا إفصاح بدور المستخدم).
- `relations` تُحسب من **كل** عضويات الطالب بسقف 500 (`relationsTruncated: true` عند التجاوز) بتجميع بلا N+1 (07 §4).
- `subjects` المتمايزة للمجموعات المصنّفة (بحسب حالة العضوية أيًّا كانت)، و`unclassifiedGroupsCount` للمجموعات بلا مساحة.

## N. علاقات الطالب (العضويات)

**`GET /admin/students/:id/memberships?status=pending|approved|rejected|removed&page&pageSize`** — الأحدث طلبًا أولًا (`studentId_1_requestedAt_-1__id_-1`).

```json
{ "memberships": [{
    "membership": { "id": "…", "status": "approved", "requestedAt": "…", "statusChangedAt": "…", "removedBy": null },
    "group": { "id": "…", "name": "…", "workspaceId": null },
    "teacher": { "id": "…", "fullName": "…", "status": "approved" },
    "subject": null
  }], "pagination": { … } }
```
- `subject = null` للمجموعات غير المصنّفة (وفي P1 دائمًا قبل وجود المساحات): الاستعلامات تدعم **مجموعات بلا `workspaceId`** منذ P1.
- لا بريد ولا هاتف للمعلم هنا (رابط لصفحة المعلم القائمة). لا `rejectionReason`.
- البناء: صفحة العضويات بالفهرس ← مجموعاتها بـ`_id` في `$in` ← (لاحقًا) مساحاتها ← موادها ← المعلمون بـ`$in`. **أربعة استعلامات دفعية كحد أقصى، بلا استعلام لكل صف.**

## O. إيقاف الطالب

**`POST /admin/students/:id/suspend`** — الجسم `{ reason }` (إلزامي؛ 1–500، عربي، قاعدة السبب القائمة؛ **خاص بالمسؤولين**).

| | |
| --- | --- |
| الانتقال | `approved → suspended` (تحديث شرطي: `{ _id, role: "student", status: "approved" }`) |
| الكتابات | `status`, `statusReason: null`, `statusChangedAt`, `statusChangedBy` ثم `revokeAllForUser` ثم حدث التدقيق `student.suspended` |
| النجاح `200` | `{ student: AdminStudentSummary, sessionsRevoked: number \| null }` (`null` إن تعذّر الإلغاء وسُجِّل؛ الحجب فعّال بالحالة) |
| الأخطاء | `400`, `404 NOT_FOUND`, `409 STUDENT_STATUS_CONFLICT { status }`, `429`, `503` (فهرس التدقيق) |
| لا يمس | العضويات، المقاعد (`seats`)، الدروس، المرفقات، أي سجل تعليمي (R-41) |

## P. إعادة تفعيل الطالب

**`POST /admin/students/:id/reactivate`** — الجسم `{}` (أو `{ reason? }` ملاحظة اختيارية للتدقيق، نفس القاعدة).

| | |
| --- | --- |
| الانتقال | `suspended → approved` (تحديث شرطي) |
| النجاح `200` | `{ student }` |
| الأخطاء | `404`, `409 STUDENT_STATUS_CONFLICT`, `429`, `503` |
| ملاحظة | الجلسات الملغاة لا تعود؛ العضويات لا تتغير (R-46) |

## Q. سجل التدقيق

**`GET /admin/audit-log?(targetType=&targetId=)|actorId=|action=&page&pageSize`**

- **مجموعة ترشيح واحدة على الأكثر** من: (`targetType` **مع** `targetId`) أو `actorId` أو `action`. الجمع بينها أو `targetId` بلا `targetType` ⇒ `400` (يضمن استخدام فهرس واحد: IDX-05..08). بلا ترشيح = الأحدث أولًا.
- `targetType` ∈ `student|teacher|subject|workspace|classification|system`، و`action` من القائمة في 03 §6.

```json
{ "events": [{
    "id": "…", "at": "…", "action": "student.suspended",
    "actor": { "type": "admin", "id": "…", "fullName": "…", "label": null },
    "target": { "type": "student", "id": "…" },
    "before": { "status": "approved" }, "after": { "status": "suspended" },
    "reason": "…", "meta": { "sessionsRevoked": 2 }
  }], "pagination": { … } }
```
- للقراءة فقط وللمسؤولين فقط. `reason` خاص بالمسؤولين. أسماء الفاعلين بجلب دفعي `$in`.

## R. DTOs الطالب والمعلم

| DTO | الإضافة | الشرط |
| --- | --- | --- |
| `GET /student/memberships` → `group` | `subject: { id, name } \| null` | العلم مفتوح (P5) |
| `GET /student/groups/:id/lessons` و`GET /student/lessons/:id` → `group` | `subject: { id, name } \| null` | العلم مفتوح (P5) |
| `GET /teacher/groups/:id/memberships` → `student` | `accountStatus: "active" \| "inactive"` | دائمًا من P2 (جلب دفعي لحالات طلاب الصفحة بـ`$in`، لا N+1) |

لا تغيّر أخرى في عقود الطالب أو المحتوى.

## S. مؤجَّل صراحةً — لا يُنفَّذ (D12)

| المسار المحجوز اسميًا | الحالة |
| --- | --- |
| `POST /admin/students/:id/deletion-request`، `POST …/anonymize`، `POST …/delete` | **غير مُنفَّذة، غير مسجَّلة في أي router، ولا تُوعد بها.** تتطلب قرارات السياسة (07 §10، 12) وMFA المسؤول (D13) |

---

## T. التوافق قبل/بعد التفعيل

| المسار | العلم مغلق | العلم مفتوح |
| --- | --- | --- |
| `GET /auth/subjects`، مسارات المساحات والكتالوج والتصنيف | 404 العام | متاحة |
| `POST /auth/teacher/complete-registration` | C0 | C1 (ثم C2 بقرار) |
| `POST /admin/teachers/:id/approve` | `{}` | `{}` أو `{ subjectId }` |
| `GET /teacher/groups` | بلا معاملات جديدة | `workspaceId`/`unclassified` اختياريان؛ الغياب = الكل |
| `POST /teacher/groups` | `{ name, description }` | + `workspaceId` إلزامي |
| `findJoinableGroup` (انضمام/تسجيل بالرمز) | بلا فحص مساحة | غير مصنّفة ⇒ كما اليوم؛ مصنّفة ⇒ مساحة `active` وإلا `400 INVALID_GROUP_CODE` |
| DTOs المعلم/الطالب | مطابقة لـSprint 4 | + `subject`/`workspaceId`/`classification` |
| مسارات P1/P2 (طلاب، تدقيق) | **متاحة دائمًا** (غير مرتبطة بالعلم) | متاحة |

**كل المسارات والروابط الحالية تبقى صالحة** في الحالتين. لا إعادة توجيه ولا كسر.

**قائمة GET المسموحة (AC-CSRF-09):** تُضاف مسارات القراءة الجديدة إلى اختبار `security.test.ts` بصيغته `<عمق>:<مسار نسبي>` **مع تحديث هذا العقد** (شرط قبول لكل مرحلة): `/auth/subjects`؛ مسؤول: `/subjects`, `/workspaces`, `/workspaces/:id`, `/classifications`, `/classifications/:id`, `/students`, `/students/:id`, `/students/:id/memberships`, `/audit-log`؛ معلم: `/workspaces`, `/classifications`.

## U. كتالوج رموز الأخطاء الجديدة

| الرمز | HTTP | المعنى | `details` |
| --- | --- | --- | --- |
| `SUBJECT_DUPLICATE` | 409 | اسم مادة مكرر (`nameKey`) | — |
| `SUBJECT_LIMIT_REACHED` | 409 | تجاوز 200 مادة نشطة | — |
| `SUBJECT_STATUS_CONFLICT` | 409 | الحالة لا تسمح (أرشفة/استعادة) | `{ status }` |
| `SUBJECT_ARCHIVED` | 409 | مادة مؤرشفة لا تُختار | — |
| `WORKSPACE_DUPLICATE` | 409 | مساحة حيّة بالمادة/الاسم نفسه | — |
| `WORKSPACE_LIMIT_REACHED` | 409 | 10 مساحات حية | — |
| `WORKSPACE_PENDING_LIMIT_REACHED` | 409 | 3 طلبات معلّقة | — |
| `WORKSPACE_STATUS_CONFLICT` | 409 | الحالة لا تسمح بالانتقال | `{ status }` |
| `WORKSPACE_NOT_ACTIVE` | 409 | مساحة مملوكة لكنها ليست `active` | `{ status }` |
| `SUBJECT_MAPPING_REQUIRED` | 422 | مادة مطلوبة نصًّا تحتاج ربطًا | — |
| `SUBJECT_MAPPING_INVALID` | 422 | ربط غير لازم/غير صالح | — |
| `GROUP_ALREADY_CLASSIFIED` | 409 | للمجموعة مساحة (D8) | — |
| `CLASSIFICATION_STATUS_CONFLICT` | 409 | حالة الاقتراح لا تسمح | `{ status }` |
| `STUDENT_STATUS_CONFLICT` | 409 | حالة الطالب لا تسمح | `{ status }` |

**رموز قائمة تُعاد استخدامها:** `VALIDATION_ERROR`، `NOT_FOUND` (كل 404 بما فيها الطالب غير الموجود)، `TEACHER_STATUS_CONFLICT`، `INVALID_GROUP_CODE`، `RATE_LIMITED`، `SERVICE_UNAVAILABLE`، `UNAUTHENTICATED`، `FORBIDDEN`، `ACCOUNT_SUSPENDED`، `ACCOUNT_NOT_APPROVED`.

**قواعد الأخطاء:** (1) لا إفصاح: غير المملوك والمجهول واحد (`404 NOT_FOUND`)؛ (2) لا تُعاد أسباب إدارية خاصة؛ (3) الرسائل إنجليزية للمطوّر ولا تحتوي القيم المُرسلة؛ (4) الواجهة تترجم بالرمز إلى العربية.

## V. حدود المعدل

| المحدّد | القيمة | النوع |
| --- | --- | --- |
| مسؤول قراءة | 120/د (قائم) | قائم |
| مسؤول كتابة | **10/د مشتركة** بين كل POST الإدارية (قائم) | قائم — **لا يُرفع** (R-59) |
| معلم قراءة | 120/د (قائم) | قائم |
| `GET /auth/subjects` | 60/د لكل IP | حد تقني مقترح |
| طلبات المساحات | 10/ساعة لكل معلم | حد تقني مقترح |
| كتابات التصنيف | 120/ساعة لكل معلم | حد تقني مقترح |

> **مخاطرة موثّقة:** مشاركة حد كتابة المسؤول (10/د) بين الإيقاف والمواد والمساحات والتصنيف قد تضيّق مسارات المراجعة المكثفة. المعالجة: واجهة تعرض 429 بوضوح، وأوامر الصيانة تتولى الدفعات المراجَعة (D15). تعديل الحد قرار مستقل.

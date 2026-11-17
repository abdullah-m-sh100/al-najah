# 03 — نموذج البيانات والفهارس

| | |
| --- | --- |
| **الإصدار** | P0 v1.0 (2026-11-15) — **مواصفات فقط**. لا مجموعات ولا فهارس ولا حقول تُنشأ في P0 |
| **المرجع** | [02](./02-APPROVED-BUSINESS-RULES.md) · [04](./04-API-CONTRACTS.md) · [05](./05-WORKSPACE-STATE-MACHINES.md) · [06](./06-LEGACY-GROUP-MIGRATION.md) |

## 1. اتفاقيات عامة (مطابقة للمعتمد في Sprint 1–4)

- **أسماء المجموعات** صريحة (collection names) كما في `COLLECTIONS`، ويُنشأ لكل نموذج ثابت `*_COLLECTION` و`*_SCHEMA_VERSION = 1`.
- **علامة النسخة:** كل مستند جديد يحمل `schemaVersion: 1` (`immutable`)، وكل تحديث أو مسح يقتصر على المستندات الحاملة لها (القاعدة المعتمدة في Sprint 1 §6.5).
- **`strict: true`**، والمعرّفات `ObjectId`، والأوقات `Date` بالتوقيت العالمي، وتُعاد في الـ API بصيغة ISO-8601.
- **الحقول السرية** `select: false` (لا حقل سري جديد في هذا السبرنت إلا `users.searchTokens` لتبقى خارج الاستعلامات العادية).
- **التحديثات الذرّية:** كل تحديث حرج **شرطي على مستند واحد** عبر driver الأصلي حيث يقص Mongoose الشروط (درس مسجَّل في Sprint 3، انظر `content-slots.ts`).
- **القراءة المتسامحة:** غياب حقل جديد في مستند قديم يُعامَل كقيمته الافتراضية (`null` أو مصفوفة فارغة)؛ **لا تعبئة رجعية** إلا حيث يُذكر صراحة (§7).
- **لا حذف:** أي سجل جديد لا يُحذف من التطبيق (الحالات النهائية تحفظ التاريخ).

## 2. نظرة عامة على التغييرات

| العنصر | النوع | المرحلة | الحالة الحالية |
| --- | --- | --- | --- |
| `subjects` | مجموعة **جديدة** | P3 | غير موجودة |
| `workspaces` | مجموعة **جديدة** | P3 | غير موجودة |
| `groupClassifications` | مجموعة **جديدة** | P3 (نموذج) / P6 (استخدام) | غير موجودة |
| `adminAuditLog` | مجموعة **جديدة** | P2 | غير موجودة |
| `users` | حقلان **إضافيان** للطلاب (`searchTokens`, `searchTokensVersion`) + 3 فهارس | P1 | قائم |
| `teacherProfiles` | حقل **إضافي** `workspaceSlots` | P3 | قائم |
| `groups` | 4 حقول **إضافية** + فهرس | P3 (حقول) / P5–P6 (استخدام) | قائم |
| DTOs (معلم، طالب، مسؤول) | حقول **إضافية** | P1–P5 | قائمة |

---

## 3. `subjects` — كتالوج المواد (جديدة)

| الحقل | النوع | مطلوب | ثابت | ملاحظات |
| --- | --- | --- | --- | --- |
| `_id` | ObjectId | ✓ | ✓ | |
| `nameAr` | string | ✓ | | 2–50 حرفًا (بالمحارف لا البايتات)، مقصوص، مسافات متتالية تُدمج، بلا محارف تحكم |
| `nameKey` | string | ✓ | | مفتاح تطبيع الاسم (`subjectKey`، أدناه). **فريد**. يُحدَّث مع كل إعادة تسمية |
| `status` | `"active" \| "archived"` | ✓ | | افتراضي `active` |
| `archivedAt` | Date \| null | ✓ | | `null` ما دامت نشطة |
| `createdBy` | ObjectId (مسؤول) | ✓ | ✓ | |
| `createdAt`, `updatedAt` | Date | ✓ | | |
| `schemaVersion` | number | ✓ | ✓ | `1` |

**`subjectKey(name)`** — دالة نقية (تُكتب وتُختبر في المرحلة P3): `NFKC` ← أحرف صغيرة ← إزالة التشكيل والتطويل ← توحيد الحروف (`أ إ آ ٱ → ا`، `ة → ه`، `ى → ي`، `ؤ → و`، `ئ → ي`) ← استبدال غير الحروف والأرقام بمسافة ← حذف البادئة «ال» من كل كلمة طولها > 3 ← دمج المسافات. تمنع التكرار الإملائي («الرياضيات» = «رياضيات»). (مطابقة لمنطق `normalizeArabic` في الواجهة، لكنها تُعاد كتابتها في الخادم.)

**قيود:** لا يتجاوز عدد المواد **النشطة** 200 (حد تقني، 02 §3) ⇒ `SUBJECT_LIMIT_REACHED`.

---

## 4. `workspaces` — مساحات المعلمين (جديدة)

| الحقل | النوع | مطلوب | ثابت | ملاحظات |
| --- | --- | --- | --- | --- |
| `_id` | ObjectId | ✓ | ✓ | |
| `teacherId` | ObjectId → `users` | ✓ | **✓** | مالك المساحة. **مصدر السلطة**. يُنسخ من الجلسة لا من الطلب |
| `subjectId` | ObjectId \| null | | شرطي | `null` فقط ما دامت `pending_approval` وبمادة مطلوبة نصًّا. **يُكتب مرة واحدة** عند الاعتماد/الإنشاء ثم يثبت |
| `requestedSubjectName` | string \| null | | ✓ | 2–50 حرفًا. يُحفظ للتاريخ حتى بعد الربط |
| `requestedSubjectKey` | string \| null | | | `subjectKey(requestedSubjectName)` ما دام الطلب نصيًّا وحيًّا. **يُصفَّر إلى `null`** عند الربط بمادة |
| `origin` | `"registration" \| "request" \| "legacy"` | ✓ | ✓ | مصدر المساحة |
| `status` | `"pending_approval" \| "active" \| "rejected" \| "withdrawn" \| "suspended" \| "archived"` | ✓ | | آلة الحالات: [05 §2](./05-WORKSPACE-STATE-MACHINES.md) |
| `live` | boolean | ✓ | | **مشتق من `status`** ويُكتب معه في **التحديث الذرّي نفسه**: `true` ⇔ `pending_approval \| active \| suspended` |
| `note` | string \| null | | ✓ | ملاحظة المعلم عند الطلب، ≤ 300 حرف |
| `statusReason` | string \| null | | | ≤ 500. للرفض (مكتوب للمعلم). للإيقاف/الأرشفة: يُخزَّن **في التدقيق** وليس هنا (OD-45-18) |
| `requestedAt` | Date | ✓ | ✓ | |
| `statusChangedAt` | Date \| null | | | |
| `statusChangedBy` | ObjectId \| null | | | المسؤول الذي قرر |
| `activatedAt` | Date \| null | | | أول تفعيل |
| `createdAt`, `updatedAt`, `schemaVersion` | | ✓ | | |

**قواعد التحقق وتماسك المستند:**
- INV-W1: `subjectId` أو `requestedSubjectName` موجود دائمًا (لا مساحة بلا مادة ولا بلا اسم).
- INV-W2: `status ∈ {active, suspended, archived}` ⇒ `subjectId != null`.
- INV-W3: `live === (status ∈ {pending_approval, active, suspended})`.
- INV-W4: `requestedSubjectKey != null` ⇒ `subjectId == null` و`live == true`.
- INV-W5: `origin = "legacy"` ⇒ `requestedSubjectName != null` عند الإنشاء.

**التفرد (فهرسان جزئيان):** (أ) لا مساحتان حيّتان للمعلم نفسه والمادة نفسها؛ (ب) لا مساحتان حيّتان للمعلم نفسه والاسم المطلوب المطبَّع نفسه (§11).

**حصص الحدود (D4):** تُفرض عبر `teacherProfiles.workspaceSlots` (§8) وليس بعدّ المستندات، لأن العدّ ثم الإدراج غير ذرّي على mongod منفرد.

---

## 5. `groupClassifications` — اقتراحات التصنيف (جديدة)

| الحقل | النوع | مطلوب | ثابت | ملاحظات |
| --- | --- | --- | --- | --- |
| `_id` | ObjectId | ✓ | ✓ | |
| `groupId` | ObjectId → `groups` | ✓ | **✓** | |
| `teacherId` | ObjectId → `users` | ✓ | **✓** | **يُنسخ من المجموعة المخزّنة** وليس من الطلب |
| `workspaceId` | ObjectId → `workspaces` | ✓ | شرطي | المساحة الهدف. تتغير **فقط** ما دامت `proposed` (تعديل المعلم) |
| `status` | `"proposed" \| "approved" \| "rejected" \| "withdrawn" \| "activated" \| "reverted"` | ✓ | | آلة الحالات: [06 §4](./06-LEGACY-GROUP-MIGRATION.md) |
| `open` | boolean | ✓ | | `true` ⇔ `status ∈ {proposed, approved}`، يُكتب مع الحالة في التحديث نفسه |
| `proposedAt` | Date | ✓ | ✓ | |
| `decidedAt`, `decidedBy` | Date \| null, ObjectId \| null | | | قرار المسؤول |
| `decisionReason` | string \| null | | | ≤ 500، للرفض (مكتوب للمعلم) |
| `activatedAt` | Date \| null | | | |
| `activationBatchId` | string \| null | | | معرّف دفعة التفعيل (للتراجع المشروط والتدقيق) |
| `revertedAt`, `revertBatchId` | Date \| null, string \| null | | | عند التراجع (06 §9) |
| `createdAt`, `updatedAt`, `schemaVersion` | | ✓ | | |

التماسك: INV-C1 `open === (status ∈ {proposed, approved})`. INV-C2 `activated ⇒ groups.workspaceId == workspaceId` (المصدر الوحيد للحقيقة بعد التفعيل هو `groups.workspaceId`، انظر 06 §5.4).

---

## 6. `adminAuditLog` — سجل التدقيق (جديدة، إضافة فقط)

| الحقل | النوع | مطلوب | ملاحظات |
| --- | --- | --- | --- |
| `_id` | ObjectId | ✓ | |
| `at` | Date | ✓ | وقت الخادم عند الكتابة |
| `actorType` | `"admin" \| "system"` | ✓ | |
| `actorId` | ObjectId \| null | | مسؤول فعلي؛ `null` للنظام |
| `actorLabel` | string \| null | | للنظام فقط، مثل `workspaces:activate-classifications` |
| `action` | enum (الجدول أدناه) | ✓ | |
| `targetType` | `"student" \| "teacher" \| "subject" \| "workspace" \| "classification" \| "system"` | ✓ | |
| `targetId` | ObjectId \| null | | |
| `before`, `after` | `{ status: string } \| null` | | الحالة فقط، بلا بيانات شخصية |
| `reason` | string \| null | | ≤ 500. **خاص بالمسؤولين** (لا يُعاد لغير المسؤول) |
| `meta` | object | ✓ | حتى 10 مفاتيح، قيم بدائية فقط، بلا بريد/اسم/هاتف (مثل `sessionsRevoked`, `workspaceId`, `runId`, `count`) |
| `dedupeKey` | string | ✓ | **فريد**. يضمن إعادة كتابة آمنة (07 §7.3) |
| `schemaVersion` | number | ✓ | |

- **إضافة فقط:** لا `updatedAt`، لا مسار تعديل/حذف في التطبيق، لا TTL (D11، R-49).
- **أحداث (`action`)**: `student.suspended`, `student.reactivated`, `teacher.approved`, `teacher.rejected`, `subject.created`, `subject.renamed`, `subject.archived`, `subject.restored`, `workspace.approved`, `workspace.rejected`, `workspace.suspended`, `workspace.reactivated`, `workspace.archived`, `classification.approved`, `classification.rejected`, `classification.activated`, `classification.reverted`, `legacy.proposals.seeded`.
- `dedupeKey` = `"<action>:<targetId>:<transitionStampMs>"` حيث الطابع = `statusChangedAt` (أو الوقت الذي كتبته العملية) بالمللي ثانية. **للأحداث بلا هدف** (`targetId = null`، مثل `legacy.proposals.seeded`) يُستعاض عن `<targetId>:<stamp>` بـ`<runId>` أو `<planHash>` الخاص بالتشغيل.

---

## 7. `users` — إضافات للطلاب فقط (بحث الاسم والبريد، D14)

| الحقل | النوع | ملاحظات |
| --- | --- | --- |
| `searchTokens` | string[] | كلمات الاسم المطبَّعة (فريدة، حتى 8، كل كلمة ≤ 50). `select: false`. **للطلاب فقط** (غائبة عن المعلمين والمسؤولين) |
| `searchTokensVersion` | number | إصدار خوارزمية التطبيع (`1`). يتيح إعادة فهرسة منظمة عند تغيير الخوارزمية |

**`normalizeSearchText(name)`** (دالة نقية): `NFKC` ← أحرف صغيرة ← إزالة التشكيل والتطويل ← توحيد الحروف (كما في `subjectKey`) ← استبدال غير الحروف والأرقام بمسافة ← تقسيم ← إزالة الفارغ والمكرر ← أول 8. **لا يُحذف «ال»** من الأسماء (على خلاف `subjectKey`).

**البريد:** مخزَّن أصلًا بحروف صغيرة (`lowercase: true`) وفريد (`email_1`)؛ بحث البريد ببادئة نطاق (`$gte`/`$lt`) على الفهرس القائم. **لا حقل جديد للبريد.**

**نقاط الكتابة والتعبئة:**
1. **الجديد:** `student-registration.repository` يكتب الحقلين عند إنشاء الطالب (تعديل إضافي صغير على كود Sprint 3، يُغطّى باختبار).
2. **الموجود:** أمر صيانة `students:search-backfill` (تجريبي افتراضيًا، `--execute --confirm-database`، يحدّ عدد العمليات، آمن عند الإعادة، يكتب فقط للمستندات `role: "student"` ذات `searchTokensVersion` غائب أو أقدم). **لا يُنشأ في P0.**
3. **المطابقة:** تقرير `studentsWithoutSearchTokens` يجب أن يكون `0` قبل تفعيل بحث الاسم (07 §3.5).
4. **مواصفة الفحص:** يجب تحديث `maintenance/users-schema-spec.ts` وملحقاته ليُدرِج الحقلين، وإلا رفع `inspect-users` الخطأ `FIELD_UNKNOWN` (F-18).

---

## 8. `teacherProfiles` — إضافة حصص المساحات

| الحقل | النوع | ملاحظات |
| --- | --- | --- |
| `workspaceSlots.live` | `Array<{ id: ObjectId, reservedAt: Date }>` | حتى **10** (D4). `select: false`، لا يُعاد في أي DTO |
| `workspaceSlots.pending` | `Array<{ id: ObjectId, reservedAt: Date }>` | حتى **3** (D4) |

الخوارزمية (حجز ذرّي واحد بشرط `workspaceSlots.live.9` و`workspaceSlots.pending.2` غير موجودين) في [05 §3](./05-WORKSPACE-STATE-MACHINES.md). الغياب = مصفوفتان فارغتان (لا تعبئة رجعية). المجموعة `teacherProfiles` موجودة لكل معلم (تكامل مُتحقَّق منه في Sprint 3: `TEACHER_PROFILE_MISSING`).

---

## 9. `groups` — إضافات (للتصنيف)

| الحقل | النوع | افتراضي | ملاحظات |
| --- | --- | --- | --- |
| `workspaceId` | ObjectId \| null | `null` | **يُكتب مرة واحدة** (R-35). الغياب ≡ `null` ≡ **غير مصنّفة** |
| `workspaceSource` | `"native" \| "migrated" \| null` | `null` | `native` = أُنشئت بعد التفعيل داخل مساحة؛ `migrated` = صُنِّفت وفُعِّلت. **لا يُتراجع أبدًا عن `native`** (06 §9) |
| `classificationId` | ObjectId \| null | `null` | للمجموعات `migrated` فقط |
| `workspaceAssignedAt` | Date \| null | `null` | |

- **ثابت:** `teacherId` يبقى `immutable` (لا يتغير). `workspaceId` **ليس** `immutable` في Mongoose (يبدأ فارغًا)، فيُحمى بشرط التحديث الشرطي `{ _id, teacherId, workspaceId: null }` عبر driver الأصلي، ولا مسار تطبيق آخر يكتبه (يُثبَّت باختبار تحليلي: لا `$set` لـ`workspaceId` إلا في موضعين محددين: إنشاء المجموعة وأمر التفعيل).
- INV-G1: `workspaceId != null ⇒` المساحة موجودة، و`workspace.teacherId == group.teacherId`.
- INV-G2: `workspaceSource == "migrated" ⇒ classificationId != null`.
- **لا يُنسخ `workspaceId` إلى** `memberships` و`lessons` و`lessonAttachments`: تُحلّ عبر `groupId` الثابت. يُنسخ فقط في مجموعات **جديدة مستقبلية** (أسئلة، امتحانات…) لأنها بيانات جديدة (09 §9).

---

## 10. تغييرات الـ DTO (إضافية فقط)

| DTO | الحقل الجديد | الشرط | المرحلة |
| --- | --- | --- | --- |
| `TeacherGroupDto` | `workspaceId: string \| null`, `subject: { id, name } \| null`, `classification: { id, status } \| null` | `WORKSPACES_ENABLED` | P5 |
| `StudentMembershipDto.group` | `subject: { id, name } \| null` | `WORKSPACES_ENABLED` | P5 |
| `StudentLessonSummary`/`StudentLesson` (`group`) | `subject: { id, name } \| null` | `WORKSPACES_ENABLED` | P5 |
| `TeacherMembershipDto.student` | `accountStatus: "active" \| "inactive"` | دائمًا (مستقل عن العلم) | P2 |
| `AdminTeacherDetails` | `workspaces: AdminWorkspaceSummary[]` | `WORKSPACES_ENABLED` | P4 |
| `AdminStudentSummary` / علاقات الطالب | **جديد كليًا**، وفيه `subject: … \| null` ثابتًا منذ P1 (يُعاد `null` ما دامت المجموعة غير مصنّفة) | | P1 |

مع العلم معطّلًا تبقى كل DTOs القائمة **مطابقة حرفيًا** لـ Sprint 4 (ما عدا `accountStatus` من P2 فهو إضافة غير مكسِّرة).

---

## 11. الفهارس (الاستخدام المقصود)

> **قيود التصميم لتفادي افتراضات غير مدعومة:** فلاتر الفهارس الجزئية تستخدم **المساواة (`$eq`) و`$type` فقط** (كما في الفهارس القائمة). لا `$in` ولا `$or` ولا `$ne` ولا `$exists:false` في `partialFilterExpression`. حقول `live` و`open` منطقية لهذا الغرض. بحث البادئة بنطاق (`$gte`/`$lt`) لا بتعبير نمطي. لا فهرس نصي (`$text`).

### 11.1 `users` (نطاق `directory` — المرحلة P1)

| # | الاسم | المفاتيح | فريد | جزئي | الاستعلام المقصود |
| --- | --- | --- | --- | --- | --- |
| IDX-01 | `role_1__id_-1` | `{role:1, _id:-1}` | | | `GET /admin/students` بلا ترشيح حالة (الأحدث تسجيلًا أولًا؛ `_id` يحمل وقت الإنشاء) |
| IDX-02 | `role_1_status_1__id_-1` | `{role:1, status:1, _id:-1}` | | | الترشيح بالحالة (`approved`/`suspended`) |
| IDX-03 | `searchTokens_1__id_-1` | `{searchTokens:1, _id:-1}` | | `{ role: { $eq: "student" } }` | بحث الاسم. الاستعلام **يجب** أن يتضمن `role: "student"` ليستعمل المخطِّط الفهرس الجزئي. أول كلمة تقود مسح الفهرس، وباقي الكلمات فلاتر لاحقة |

قائم ويُعاد استخدامه دون تغيير: `email_1` (فريد، بحث بادئة البريد)، `role_1_status_1_createdAt_-1` (قوائم المعلمين).

### 11.2 `adminAuditLog` (نطاق `audit` — المرحلة P2)

| # | الاسم | المفاتيح | فريد | الاستعلام المقصود |
| --- | --- | --- | --- | --- |
| IDX-04 | `dedupeKey_1` | `{dedupeKey:1}` | ✓ | كتابة مرة واحدة وإعادة محاولة آمنة |
| IDX-05 | `at_-1__id_-1` | `{at:-1, _id:-1}` | | السجل بلا ترشيح (الأحدث أولًا) |
| IDX-06 | `targetType_1_targetId_1_at_-1__id_-1` | | | سجل كيان (تفاصيل طالب/مساحة) |
| IDX-07 | `actorId_1_at_-1__id_-1` | | | أفعال مسؤول بعينه |
| IDX-08 | `action_1_at_-1__id_-1` | | | ترشيح بنوع الحدث |

### 11.3 `subjects`, `workspaces`, `groups`, `groupClassifications` (نطاق `workspaces` — المرحلة P3)

| # | المجموعة | الاسم | المفاتيح | فريد | جزئي | الاستعلام المقصود |
| --- | --- | --- | --- | --- | --- | --- |
| IDX-09 | `subjects` | `nameKey_1` | `{nameKey:1}` | ✓ | | منع التكرار الإملائي |
| IDX-10 | `subjects` | `status_1_nameAr_1__id_1` | | | | القائمة العامة (النشطة) والإدارية بالترتيب الأبجدي |
| IDX-11 | `workspaces` | `teacherId_1_subjectId_1` | `{teacherId:1, subjectId:1}` | ✓ | `{ live: {$eq:true}, subjectId: {$type:"objectId"} }` | **تفرد المعلم + المادة بين المساحات الحية** (R-15) |
| IDX-12 | `workspaces` | `teacherId_1_requestedSubjectKey_1` | `{teacherId:1, requestedSubjectKey:1}` | ✓ | `{ live: {$eq:true}, requestedSubjectKey: {$type:"string"} }` | تفرد الاسم المطلوب للمعلم بين الحية |
| IDX-13 | `workspaces` | `teacherId_1_status_1_requestedAt_-1__id_-1` | | | | قائمة المعلم بترشيح الحالة |
| IDX-14 | `workspaces` | `status_1_requestedAt_1__id_1` | | | | طابور المسؤول (الأقدم أولًا) |
| IDX-15 | `groups` | `teacherId_1_workspaceId_1_createdAt_-1__id_-1` | | | | قائمة المعلم المقيَّدة بمساحة، وغير المصنّفة (`workspaceId: null` يطابق الغائب والفارغ)، وعدّ مجموعات كل مساحة |
| IDX-16 | `groupClassifications` | `groupId_1` | ✓ | `{ open: {$eq:true} }` | اقتراح واحد مفتوح لكل مجموعة |
| IDX-17 | `groupClassifications` | `groupId_1_proposedAt_-1` | | | | تاريخ مجموعة |
| IDX-18 | `groupClassifications` | `teacherId_1_status_1_proposedAt_-1__id_-1` | | | | قائمة المعلم |
| IDX-19 | `groupClassifications` | `status_1_proposedAt_1__id_1` | | | | طابور المسؤول، واكتشاف المعتمَد غير المفعَّل |

**مجموع الفهارس الجديدة: 19.** لا فهرس جديد على `memberships` أو `sessions` أو `lessons`: الفهارس القائمة تكفي (`studentId_1_requestedAt_-1__id_-1`، `groupId_1_studentId_1`، `groupId_1_status_1_requestedAt_-1__id_-1`، `userId_1` للجلسات).

### 11.4 النطاقات والحراس

- يُضاف إلى `db:ensure-indexes` النطاقات: `directory` (IDX-01..03) و`audit` (IDX-04..08) و`workspaces` (IDX-09..19)، وتدخل الثلاثة في `all`.
- **المعاينة قراءة فقط** افتراضيًا، والتنفيذ `--execute --confirm-database <name>` **بإذن منفصل** على `alnajah_dev` (كما في Sprint 3/4). لا يُنشأ فهرس ضمنيًا بالتشغيل.
- **حراس وقت التشغيل** (نمط `createContentIndexGuard`، يرد `503 SERVICE_UNAVAILABLE` مع تسجيل `index_missing`):
  | العملية | الفهارس المطلوبة |
  | --- | --- |
  | قائمة الطلاب/تفاصيلهم (قراءة) | **لا حارس** (تعمل بأي حال؛ الفهارس للأداء) |
  | بحث **الاسم** `q` | IDX-03 **و** اكتمال التعبئة |
  | إيقاف/إعادة تفعيل الطالب (كتابة التدقيق) | IDX-04 |
  | كل كتابات المواد والمساحات والتصنيف | IDX-09..19 المعنية بالعملية |

---

## 12. قيود التماسك بين المستندات (Cross-document invariants)

| # | الثابت | يُتحقق عبر |
| --- | --- | --- |
| INV-01 | كل `workspaces.teacherId` مستخدم بدور `teacher` | مطابقة (06 §7) |
| INV-02 | كل مجموعة ذات `workspaceId` مساحتها ملك مالك المجموعة نفسه | شرط تحديث التفعيل + مطابقة |
| INV-03 | مجموعة ذات مساحة `active` أو `suspended` أو `archived` فقط (لا `pending_approval`/`rejected`/`withdrawn`) | شرط التفعيل (المساحة `active`) + مطابقة |
| INV-04 | `memberships.teacherId` و`lessons.teacherId` = `groups.teacherId` (لم يتغير) | مطابقة (موجودة أصلًا في بيانات التطوير: 0 شذوذ) |
| INV-05 | عدد الخانات الحية في `workspaceSlots.live` ≥ عدد المساحات الحية للمعلم، ولا يتجاوز 10 | مطابقة؛ الزيادة (خانة بلا مساحة) تُسترد بعد مهلة |
| INV-06 | `groupClassifications.open` يطابق الحالة | شرط كل كتابة + مطابقة |
| INV-07 | كل تصنيف `activated` توجد مجموعته بـ`workspaceId` المطابق | مطابقة |
| INV-08 | لكل `users.status = suspended` لطالب حدث تدقيق مطابق لآخر `statusChangedAt` | مطابقة + إصلاح عند إعادة المحاولة (07 §7.3) |
| INV-09 | مساحة `origin: registration` لمعلم معتمد ليست `pending_approval` إلا إذا كان معلّقة بسبب فشل خطوة التفعيل (تُعرض في الطابور) | مطابقة |

## 13. التوافق والنسخ

- كل التغييرات **إضافية**؛ لا إعادة تسمية ولا حذف، ولا تغيير لمعنى حقل قائم.
- لا يُرفع `schemaVersion` لأي مجموعة حالية (التغيير لا يجعل المستندات القديمة غير صالحة).
- قبل العلم `WORKSPACES_ENABLED=true` لا تُقرأ الحقول الجديدة في مسارات الصلاحيات أبدًا.

## 14. العلم `WORKSPACES_ENABLED` (مواصفة)

| | |
| --- | --- |
| المتغير | `WORKSPACES_ENABLED` (بيئة الخادم، منطقي، **الافتراضي `false`**). يُضاف إلى `config/env.ts` و`.env.example` **في P3** (لا في P0) |
| الأثر `false` | مسارات المساحات والتصنيف **غير مركّبة** (404 العام)، وتسجيل المعلم وإنشاء المجموعة وDTOs **كما في Sprint 4 حرفيًا**، والدالة `findJoinableGroup` تتجاهل المساحات. مسارات P1/P2 (الطلاب والتدقيق) **غير مرتبطة بالعلم** |
| الأثر `true` | القسم 02 (D3/D5/D16) و04 (التوافق) |
| مرآة الواجهة | `NEXT_PUBLIC_WORKSPACES_ENABLED` (للعرض فقط). الواجهة **ليست سلطة**: عند عدم التطابق يرد الخادم 404 للمسارات فتُظهر الواجهة حالة «غير متاح» |
| التفعيل | **قرار المالك** وبوابة صريحة (11 §P4/P5) |

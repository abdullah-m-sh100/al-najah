import type { ApiError, ApiErrorCode, ApiFieldIssue, FieldIssueCode } from "./types";
import type { ClientFieldCode } from "./validation";

/**
 * Arabic message catalogue (contract §7.5, §7.7). The server's English `message` is never shown:
 * UI text is chosen by `error.code` / field-issue `code`.
 *
 * Both tables are exhaustive `Record`s, so adding a code to the contract's unions fails the
 * type-check here until it has an Arabic text.
 */

export const API_ERROR_MESSAGES: Record<ApiErrorCode, string> = {
  VALIDATION_ERROR: "يرجى مراجعة الحقول المحددة وتصحيحها.",
  INVALID_JSON: "تعذّر قراءة الطلب. حاول مرة أخرى.",
  VERIFICATION_TOKEN_INVALID: "الرابط غير صالح أو سبق استخدامه. إن فعّلت بريدك من قبل فسجّل الدخول.",
  VERIFICATION_TOKEN_EXPIRED: "انتهت صلاحية الرابط. اطلب رابطًا جديدًا.",
  UNAUTHENTICATED: "يجب تسجيل الدخول للمتابعة.",
  SESSION_EXPIRED: "انتهت جلستك، يرجى تسجيل الدخول مرة أخرى.",
  INVALID_CREDENTIALS: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
  EMAIL_NOT_VERIFIED: "لم يتم تفعيل بريدك الإلكتروني بعد.",
  ACCOUNT_REJECTED: "لم تتم الموافقة على طلب انضمامك.",
  ACCOUNT_SUSPENDED: "تم إيقاف حسابك مؤقتًا.",
  ACCOUNT_NOT_APPROVED: "حسابك قيد مراجعة الإدارة، وهذه الميزة غير متاحة حتى تتم الموافقة.",
  FORBIDDEN: "ليست لديك صلاحية للوصول إلى هذه الصفحة.",
  ORIGIN_NOT_ALLOWED: "تعذّر تنفيذ الطلب من هذا العنوان. افتح الموقع من العنوان الرسمي وحاول مرة أخرى.",
  NOT_FOUND: "لم يتم العثور على المطلوب.",
  EMAIL_ALREADY_REGISTERED: "هذا البريد الإلكتروني مسجّل بالفعل.",
  PAYLOAD_TOO_LARGE: "حجم البيانات المرسلة كبير جدًا.",
  UNSUPPORTED_MEDIA_TYPE: "نوع الطلب غير مدعوم. حاول مرة أخرى.",
  RATE_LIMITED: "محاولات كثيرة. حاول مرة أخرى بعد قليل.",
  TEACHER_STATUS_CONFLICT: "تم اتخاذ قرار بشأن هذا المعلم مسبقًا.",
  TEACHER_PROFILE_MISSING: "ملف هذا المعلم غير مكتمل، لذلك لا يمكن اعتماده أو رفضه الآن. يُرجى التواصل مع الدعم الفني.",
  STUDENT_STATUS_CONFLICT: "تغيّرت حالة حساب الطالب قبل تنفيذ الإجراء. تُعرض الآن حالته الحالية.",
  SERVICE_UNAVAILABLE: "الخدمة غير متاحة مؤقتًا. يرجى المحاولة لاحقًا.",
  STUDENT_REGISTRATION_UNAVAILABLE: "تسجيل الطلاب غير متاح حاليًا.",
  INVALID_GROUP_CODE: "رمز المجموعة غير صحيح. تأكد منه مع معلمك وحاول مرة أخرى.",
  MEMBERSHIP_STATUS_CONFLICT: "تغيّرت حالة هذا الطلب قبل تنفيذ الإجراء. حدّث القائمة لترى حالته الحالية.",
  MEMBERSHIP_REAPPLICATION_TOO_EARLY: "لا يمكنك إرسال طلب جديد لهذه المجموعة الآن. حاول بعد انتهاء المدة المحددة.",
  MEMBERSHIP_REJOIN_NOT_ALLOWED: "أزالك المعلم من هذه المجموعة، ولا يمكنك إعادة الانضمام إليها بنفسك.",
  LESSON_LIMIT_REACHED: "وصلت المجموعة إلى الحد الأقصى من الدروس (300 درس).",
  ATTACHMENT_LIMIT_REACHED: "وصل الدرس إلى الحد الأقصى من المرفقات (10 مرفقات).",
  LESSON_REVISION_CONFLICT: "تغيّر هذا الدرس من مكان آخر بعد أن فتحته. راجع أحدث نسخة قبل الحفظ.",
  LESSON_STATUS_CONFLICT: "تغيّرت حالة هذا الدرس قبل تنفيذ الإجراء. حدّث الصفحة لترى حالته الحالية.",
  LESSON_ORDER_CONFLICT: "تغيّر ترتيب الدروس من مكان آخر. حدّث القائمة ثم حاول مرة أخرى.",
  VIDEO_LINK_INVALID: "الرابط ليس رابط فيديو صالحًا من يوتيوب أو فيميو.",
  ATTACHMENT_TOO_LARGE: "حجم الملف أكبر من المسموح (20 ميغابايت).",
  ATTACHMENT_INVALID_TYPE: "يُقبل ملف بصيغة بي دي إف فقط.",
  ATTACHMENT_INVALID_FILE: "الملف ليس مستند بي دي إف صالحًا.",
  ATTACHMENT_DUPLICATE: "هذا الملف مرفق بالدرس بالفعل.",
  UPLOAD_INCOMPLETE: "لم يكتمل رفع الملف. حاول مرة أخرى.",
  QUIZ_REVISION_CONFLICT: "تغيّر هذا الاختبار من مكان آخر بعد أن فتحته. راجع أحدث نسخة قبل الحفظ.",
  QUIZ_LOCKED: "بدأ أحد الطلاب هذا الاختبار، فلم يعد تعديله ممكنًا.",
  QUIZ_STATUS_CONFLICT: "تغيّرت حالة هذا الاختبار قبل تنفيذ الإجراء. حدّث الصفحة لترى حالته الحالية.",
  QUIZ_INVALID: "لا يمكن نشر الاختبار قبل إضافة سؤال واحد على الأقل.",
  QUIZ_WORKSPACE_UNSUPPORTED: "لا يمكن إنشاء اختبارات في هذه المجموعة حاليًا.",
  QUIZ_NOT_OPEN: "هذا الاختبار غير متاح للبدء الآن.",
  ATTEMPT_FINALIZED: "سبق تسليم هذه المحاولة، ولا يمكن تعديل الإجابات أو إعادة الاختبار.",
  ATTEMPT_EXPIRED: "انتهى وقت الاختبار، وسُلّمت إجاباتك المحفوظة تلقائيًا.",
  ATTEMPT_REVISION_CONFLICT: "تغيّرت إجاباتك المحفوظة من مكان آخر. حدّث الصفحة لتعرض آخر نسخة.",
  ATTEMPT_NOT_FINALIZED: "لم تُسلَّم هذه المحاولة بعد، لذلك لا تتوفر نتيجتها.",
  ASSIGNMENT_REVISION_CONFLICT: "تغيّر هذا الواجب من مكان آخر بعد أن فتحته. راجع أحدث نسخة قبل الحفظ.",
  ASSIGNMENT_STATUS_CONFLICT: "تغيّرت حالة هذا الواجب قبل تنفيذ الإجراء. حدّث الصفحة لترى حالته الحالية.",
  ASSIGNMENT_LOCKED: "سلّم طالب هذا الواجب، فلم يعد تغيير نوع التسليم أو الدرجة العظمى ممكنًا.",
  ASSIGNMENT_WORKSPACE_UNSUPPORTED: "لا يمكن إنشاء واجبات في هذه المجموعة حاليًا.",
  ASSIGNMENT_CLOSED: "انتهى موعد تسليم هذا الواجب، ولا يقبل الخادم تسليمًا أو تعديلًا بعده.",
  SUBMISSION_REVISION_CONFLICT: "تغيّر هذا التسليم من مكان آخر بعد أن فتحته. حدّث الصفحة لتعرض أحدث نسخة.",
  SUBMISSION_GRADED: "صُحِّح هذا التسليم، ولا يمكن تعديله بعد التصحيح.",
  SUBMISSION_INVALID: "التسليم لا يطابق نوع التسليم المطلوب في هذا الواجب.",
  GRADE_REVISION_CONFLICT: "تغيّرت الدرجة من مكان آخر بعد أن فتحتها. راجع الدرجة الحالية قبل الحفظ.",
  SUBMISSION_FILE_TOO_LARGE: "حجم الملف أكبر من المسموح (20 ميغابايت).",
  SUBMISSION_FILE_INVALID_TYPE: "يُقبل ملف بصيغة بي دي إف فقط.",
  SUBMISSION_FILE_INVALID: "الملف ليس مستند بي دي إف صالحًا.",
  SUBMISSION_UPLOAD_INCOMPLETE: "لم يكتمل رفع الملف. حاول مرة أخرى.",
  QA_WORKSPACE_UNSUPPORTED: "لا يمكن إرسال أسئلة في هذه المجموعة حاليًا.",
  QA_POST_REVISION_CONFLICT: "تغيّر هذا المنشور من مكان آخر بعد أن فتحته. حدّث الصفحة لتعرض أحدث نسخة.",
  ANNOUNCEMENT_WORKSPACE_UNSUPPORTED: "لا يمكن إنشاء إعلانات في هذه المجموعة حاليًا.",
  ANNOUNCEMENT_REVISION_CONFLICT: "تغيّر هذا الإعلان من مكان آخر بعد أن فتحته. راجع أحدث نسخة قبل الحفظ.",
  ANNOUNCEMENT_ALREADY_PUBLISHED: "هذا الإعلان منشور بالفعل ولا يمكن نشره مرة أخرى.",
  GROUP_CAPACITY_REACHED: "اكتمل عدد الطلاب المقبولين في هذه المجموعة (200 طالب). لا يمكن قبول طالب جديد قبل خروج أحد الطلاب أو إزالته.",
  STUDENT_PROFILE_MISSING: "بيانات حسابك غير مكتملة، لذلك لا يمكن إرسال طلب الانضمام. يُرجى التواصل مع الدعم الفني.",
  INTERNAL_SERVER_ERROR: "حدث خطأ غير متوقع.",
  NETWORK_ERROR: "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.",
};

export const FIELD_ISSUE_MESSAGES: Record<FieldIssueCode, string> = {
  required: "هذا الحقل مطلوب.",
  invalid_type: "القيمة المدخلة غير صالحة.",
  too_short: "القيمة أقصر من المطلوب.",
  too_long: "القيمة أطول من المسموح.",
  invalid_format: "الصيغة غير صحيحة.",
  invalid_email: "البريد الإلكتروني غير صحيح.",
  invalid_phone: "رقم الهاتف غير صحيح. اكتبه بالصيغة الدولية مع رمز الدولة.",
  weak_password: "كلمة المرور لا تستوفي الشروط: 8 أحرف على الأقل، وتحتوي على حرف ورقم.",
  invalid_enum: "الاختيار غير صالح.",
  too_few_items: "اختر عنصرًا واحدًا على الأقل.",
  too_many_items: "عدد العناصر المختارة أكبر من المسموح.",
  out_of_range: "القيمة خارج النطاق المسموح.",
  unrecognized_key: "حقل غير معروف.",
};

/** The one rule that exists only in the browser (the "confirm password" field). */
export const CLIENT_FIELD_MESSAGES: Record<"password_mismatch", string> = {
  password_mismatch: "كلمتا المرور غير متطابقتين.",
};

/**
 * Field-specific wording. A field key is its path with item indexes replaced by `item`
 * (`subjects.2` → `subjects.item`). Anything not listed falls back to the generic text of its code.
 */
export const FIELD_MESSAGE_OVERRIDES: Record<string, Partial<Record<ClientFieldCode, string>>> = {
  fullName: {
    required: "اكتب اسمك الكامل.",
    too_short: "الاسم قصير جدًا (3 أحرف على الأقل).",
    too_long: "الاسم طويل جدًا (100 حرف كحد أقصى).",
    invalid_format: "اكتب اسمك الكامل من كلمتين على الأقل، بالحروف فقط.",
  },
  email: { required: "اكتب بريدك الإلكتروني.", too_long: "البريد الإلكتروني طويل جدًا." },
  phone: { required: "اكتب رقم هاتفك." },
  password: {
    required: "اكتب كلمة المرور.",
    too_short: "كلمة المرور قصيرة (8 أحرف على الأقل).",
    too_long: "كلمة المرور طويلة جدًا (128 حرفًا كحد أقصى).",
  },
  subjects: {
    too_few_items: "أضف مادة واحدة على الأقل.",
    too_many_items: "يمكنك إضافة 10 مواد كحد أقصى.",
  },
  "subjects.item": {
    too_short: "اسم المادة قصير (حرفان على الأقل).",
    too_long: "اسم المادة طويل (50 حرفًا كحد أقصى).",
    invalid_format: "اسم المادة يقبل الحروف والأرقام والمسافات والرموز - و & و + فقط.",
  },
  gradeLevels: { too_few_items: "اختر مرحلة دراسية واحدة على الأقل." },
  yearsOfExperience: {
    required: "اكتب سنوات خبرتك.",
    invalid_type: "اكتب عددًا صحيحًا بالأرقام.",
    out_of_range: "سنوات الخبرة تكون بين 0 و60.",
  },
  reason: {
    too_short: "اكتب سبب الرفض، أو اترك الحقل فارغًا.",
    too_long: "سبب الرفض طويل (500 حرف كحد أقصى).",
    invalid_format: "اكتب سبب الرفض بالعربية، دون رموز خاصة.",
    invalid_type: "سبب الرفض غير صالح.",
  },
  groupCode: {
    required: "اكتب رمز المجموعة الذي أعطاك إياه معلمك.",
    invalid_format: "رمز المجموعة يتكوّن من 8 رموز (أحرف إنجليزية كبيرة وأرقام)، مثل K7M3-QX9P.",
    too_long: "رمز المجموعة أطول من المسموح.",
  },
  ageConfirmation: { required: "يجب أن تؤكد أن عمرك 18 عامًا أو أكثر للمتابعة." },
  bio: {
    required: "اكتب نبذة مختصرة عنك.",
    too_short: "النبذة قصيرة (20 حرفًا على الأقل).",
    too_long: "النبذة طويلة (500 حرف كحد أقصى).",
    invalid_format: "النبذة تحتوي على رموز غير مسموحة.",
  },
};

/** Arabic text for one field error (server code or the browser-only one). */
export function fieldMessage(path: string, code: ClientFieldCode): string {
  const key = path.replace(/\.\d+(?=\.|$)/g, ".item");
  const specific = FIELD_MESSAGE_OVERRIDES[key]?.[code];
  if (specific !== undefined) return specific;
  return code === "password_mismatch" ? CLIENT_FIELD_MESSAGES.password_mismatch : FIELD_ISSUE_MESSAGES[code];
}

/** UI text for an API failure, chosen only by its code. */
export const getErrorMessage = (error: Pick<ApiError, "code">): string => API_ERROR_MESSAGES[error.code];

export const getFieldIssueMessage = (issue: Pick<ApiFieldIssue, "code">): string =>
  FIELD_ISSUE_MESSAGES[issue.code];

/**
 * Field errors of a `VALIDATION_ERROR` as `{ path → Arabic text }` for forms. When several issues
 * target the same path, the first one wins. Returns `{}` for any other error.
 */
export function fieldErrorsFrom(error: Pick<ApiError, "code" | "details">): Record<string, string> {
  if (error.code !== "VALIDATION_ERROR" || !Array.isArray(error.details)) return {};
  const result: Record<string, string> = {};
  for (const issue of error.details) {
    if (!(issue.path in result)) result[issue.path] = fieldMessage(issue.path, issue.code);
  }
  return result;
}

import type { ApiError, ApiErrorCode, ApiFieldIssue, FieldIssueCode } from "./types";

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
    if (!(issue.path in result)) result[issue.path] = getFieldIssueMessage(issue);
  }
  return result;
}

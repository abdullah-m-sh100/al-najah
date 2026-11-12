import type { GroupFieldCode } from "./groups";

/**
 * Every Arabic string of the teacher groups screens. Keep this file free of runtime imports: the unit tests load it
 * directly with Node.
 */
export const GROUPS_COPY = {
  nav: {
    label: "قائمة المعلم",
    home: "لوحة المعلم",
    groups: "مجموعاتي",
  },

  home: {
    manage: "إدارة مجموعاتي",
    create: "إنشاء مجموعة جديدة",
  },

  meta: {
    list: "مجموعاتي التعليمية",
    create: "إنشاء مجموعة",
    details: "تفاصيل المجموعة",
  },

  list: {
    title: "مجموعاتي التعليمية",
    subtitle: "أنشئ مجموعاتك وشارك رمز الانضمام مع طلابك.",
    create: "إنشاء مجموعة",
    loading: "جارٍ تحميل المجموعات",
    empty: "لم تنشئ أي مجموعة تعليمية بعد.",
    emptyHint: "أنشئ مجموعتك الأولى لتحصل على رمز انضمام تشاركه مع طلابك.",
    beyondLastPage: "لا توجد مجموعات في هذه الصفحة.",
    firstPage: "العودة إلى الصفحة الأولى",
    summary: (total: number) => `عدد مجموعاتك: ${total}`,
    listLabel: "قائمة المجموعات",
    code: "رمز الانضمام",
    createdAt: "تاريخ الإنشاء",
    details: "عرض التفاصيل",
    noDescription: "بلا وصف",
  },

  pagination: {
    label: "التنقل بين صفحات المجموعات",
    previous: "السابق",
    next: "التالي",
    pageOf: (page: number, total: number) => `صفحة ${page} من ${total}`,
  },

  form: {
    title: "إنشاء مجموعة جديدة",
    subtitle: "سيُنشأ رمز الانضمام تلقائيًا بعد حفظ المجموعة.",
    name: "اسم المجموعة",
    namePlaceholder: "مثال: الرياضيات للصف العاشر",
    nameHint: "من 3 إلى 80 حرفًا.",
    description: "وصف المجموعة (اختياري)",
    descriptionPlaceholder: "اكتب وصفًا مختصرًا يساعد طلابك على معرفة المجموعة.",
    counter: (n: number, max: number) => `${n} من ${max} حرفًا`,
    submit: "إنشاء المجموعة",
    submitting: "جارٍ الإنشاء…",
    cancel: "إلغاء",
    ambiguous: "تعذّر التأكد من نتيجة الطلب، فربما أُنشئت المجموعة بالفعل. راجع قائمة مجموعاتك قبل المحاولة مرة أخرى.",
    checkList: "مراجعة قائمة مجموعاتي",
  },

  fields: {
    name: {
      required: "اكتب اسم المجموعة.",
      too_short: "اسم المجموعة قصير (3 أحرف على الأقل).",
      too_long: "اسم المجموعة طويل (80 حرفًا كحد أقصى).",
      invalid_format: "اسم المجموعة يحتوي على رموز غير مسموحة.",
    } satisfies Record<GroupFieldCode, string>,
    description: {
      required: "اكتب وصف المجموعة.",
      too_short: "الوصف قصير.",
      too_long: "الوصف طويل (500 حرف كحد أقصى).",
      invalid_format: "الوصف يحتوي على رموز غير مسموحة.",
    } satisfies Record<GroupFieldCode, string>,
  },

  details: {
    loading: "جارٍ تحميل بيانات المجموعة",
    back: "العودة إلى مجموعاتي",
    created: "تم إنشاء المجموعة بنجاح",
    description: "الوصف",
    createdAt: "تاريخ الإنشاء",
    codeTitle: "رمز الانضمام",
    codeHint: "شارك هذا الرمز مع طلابك فقط؛ سيستخدمونه لطلب الانضمام إلى المجموعة، وتبقى الموافقة على كل طالب بيدك.",
    copy: "نسخ رمز الانضمام",
    copied: "تم نسخ رمز الانضمام",
    copyFailed: "تعذّر النسخ تلقائيًا. تم تحديد الرمز؛ انسخه يدويًا.",
    notFoundTitle: "لم يتم العثور على هذه المجموعة",
    notFoundBody: "ربما أُدخل الرابط بشكل غير صحيح، أو أن المجموعة لا تخصّك.",
  },

  errors: {
    loadFailed: "تعذّر تحميل البيانات.",
    retry: "إعادة المحاولة",
    unavailable: "خدمة المجموعات غير متاحة مؤقتًا. يرجى المحاولة لاحقًا.",
    rateLimited: (seconds: number | null) =>
      seconds === null
        ? "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد قليل."
        : `تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد ${seconds} ثانية.`,
    profileMissing: "ملفك التعريفي غير مكتمل، لذلك لا يمكن إنشاء مجموعة الآن. يُرجى التواصل مع إدارة المنصة.",
  },
} as const;

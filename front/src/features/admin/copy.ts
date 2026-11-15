import type { AccountStatus } from "../auth/types";
import type { TeacherFilter } from "./teachers";

/**
 * Every Arabic string of the admin teacher-management screens (API error texts live in `features/auth/messages.ts`).
 * Keep this file free of runtime imports: the unit tests load it directly with Node.
 */

export const TEACHER_STATUS_LABELS: Record<AccountStatus, string> = {
  pending_verification: "بانتظار تفعيل البريد",
  pending_approval: "قيد المراجعة",
  approved: "معتمد",
  rejected: "مرفوض",
  suspended: "موقوف",
};

export const FILTER_LABELS: Record<TeacherFilter, string> = {
  pending_approval: "قيد المراجعة",
  approved: "معتمد",
  rejected: "مرفوض",
  all: "الكل",
};

export const ADMIN_COPY = {
  nav: {
    label: "قائمة الإدارة",
    home: "لوحة التحكم",
    teachers: "إدارة المعلمين",
  },

  meta: {
    home: "لوحة التحكم",
    teachers: "إدارة المعلمين",
    teacher: "بيانات المعلم",
  },

  home: {
    eyebrow: (name: string) => `أهلًا، ${name}`,
    title: "مرحبًا بك في لوحة الإدارة",
    lead: "إدارة طلبات المعلمين ومتابعة العمليات الأساسية للمنصة من مكان واحد.",
    primaryAction: "إدارة طلبات المعلمين",
    overview: "نظرة عامة",
    overviewNote: "الأعداد كما يعيدها الخادم لحظة تحميل الصفحة.",
    counts: {
      pending_approval: "طلبات قيد المراجعة",
      approved: "معلمون معتمدون",
      rejected: "طلبات مرفوضة",
    },
    countHint: {
      pending_approval: "بانتظار قرارك",
      approved: "حسابات معتمدة",
      rejected: "لم تُعتمد",
    },
    viewList: "عرض القائمة",
    countUnavailable: "غير متاح",
    loadingCounts: "جارٍ تحميل الأعداد",
    countsFailed: "تعذّر تحميل بعض الأعداد.",
    recentTitle: "أحدث الطلبات قيد المراجعة",
    recentLead: "أحدث المعلمين الذين ينتظرون قرارك.",
    recentEmpty: "لا توجد طلبات قيد المراجعة حاليًا.",
    recentEmptyHint: "تظهر هنا طلبات المعلمين الجديدة بعد أن يُكملوا تسجيلهم.",
    recentLoading: "جارٍ تحميل أحدث الطلبات",
    viewAll: "عرض كل الطلبات",
    review: "مراجعة",
    registeredOn: (date: string) => `سجّل في ${date}`,
    noSubjects: "الملف غير مكتمل",
    quickTitle: "إجراءات سريعة",
    quick: {
      pending: "مراجعة طلبات المعلمين",
      approved: "عرض المعلمين المعتمدين",
      all: "عرض جميع المعلمين",
    },
  },

  list: {
    title: "إدارة المعلمين",
    subtitle: "راجع طلبات انضمام المعلمين، واعتمدها أو ارفضها.",
    filterLabel: "تصفية المعلمين حسب الحالة",
    loading: "جارٍ تحميل قائمة المعلمين",
    tableCaption: (filter: string) => `قائمة المعلمين: ${filter}`,
    scrollHint: "يمكنك تمرير الجدول أفقيًا لرؤية كل الأعمدة.",
    name: "الاسم",
    email: "البريد الإلكتروني",
    status: "الحالة",
    registeredAt: "تاريخ التسجيل",
    actions: "الإجراءات",
    review: "مراجعة الطلب",
    details: "عرض التفاصيل",
    profileMissing: "الملف غير مكتمل",
    summary: (total: number) => `عدد المعلمين في هذه القائمة: ${total}`,
    empty: {
      pending_approval: "لا توجد طلبات قيد المراجعة حاليًا.",
      approved: "لا يوجد معلمون معتمدون بعد.",
      rejected: "لا توجد طلبات مرفوضة.",
      all: "لا يوجد معلمون مسجلون بعد.",
    } satisfies Record<TeacherFilter, string>,
    beyondLastPage: "لا توجد نتائج في هذه الصفحة.",
    firstPage: "العودة إلى الصفحة الأولى",
  },

  pagination: {
    label: "التنقل بين صفحات القائمة",
    previous: "السابق",
    next: "التالي",
    pageOf: (page: number, total: number) => `صفحة ${page} من ${total}`,
  },

  details: {
    loading: "جارٍ تحميل بيانات المعلم",
    back: "العودة إلى قائمة المعلمين",
    accountSection: "بيانات الحساب",
    profileSection: "الملف التعريفي",
    decisionSection: "قرار الإدارة",
    fullName: "الاسم الكامل",
    email: "البريد الإلكتروني",
    phone: "رقم الهاتف",
    status: "الحالة",
    emailVerified: "تفعيل البريد الإلكتروني",
    verifiedYes: "مفعّل",
    verifiedNo: "غير مفعّل",
    registeredAt: "تاريخ التسجيل",
    lastLoginAt: "آخر تسجيل دخول",
    neverLoggedIn: "لم يسجّل الدخول بعد",
    decidedAt: "تاريخ القرار",
    reason: "سبب الرفض",
    noReason: "لم يُذكر سبب.",
    noPhone: "غير متوفر",
    subjects: "المواد",
    gradeLevels: "المراحل الدراسية",
    experience: "سنوات الخبرة",
    years: (n: number) => (n === 0 ? "أقل من سنة" : n === 1 ? "سنة واحدة" : n === 2 ? "سنتان" : n <= 10 ? `${n} سنوات` : `${n} سنة`),
    bio: "نبذة عن المعلم",
    profileMissingTitle: "ملف المعلم غير مكتمل",
    profileMissingBody: "لا يمكن اعتماد هذا المعلم أو رفضه حتى يكتمل ملفه. يُرجى التواصل مع الدعم الفني.",
    notFoundTitle: "لم يتم العثور على هذا المعلم",
    notFoundBody: "ربما أُدخل الرابط بشكل غير صحيح، أو لم يعد هذا الحساب متاحًا.",
    decidedNote: "تم اتخاذ القرار بشأن هذا المعلم، ولا توجد إجراءات أخرى متاحة له حاليًا.",
    pendingNote: "هذا المعلم بانتظار قرارك. راجع بياناته ثم اختر الإجراء المناسب.",
  },

  approve: {
    button: "اعتماد المعلم",
    title: "هل أنت متأكد من اعتماد هذا المعلم؟",
    body: (name: string) => `بعد الاعتماد سيتمكن ${name} من الوصول إلى ميزات المعلمين المعتمدين في المنصة.`,
    confirm: "تأكيد الاعتماد",
    submitting: "جارٍ الاعتماد…",
    success: "تم اعتماد المعلم بنجاح",
  },

  reject: {
    button: "رفض الطلب",
    title: "رفض طلب المعلم",
    body: (name: string) => `سيتم رفض طلب انضمام ${name}، وإنهاء جلساته الحالية، ولن يتمكن من تسجيل الدخول.`,
    reasonLabel: "سبب الرفض (اختياري)",
    reasonHint: "سيتمكن المعلم من رؤية سبب الرفض.",
    counter: (n: number, max: number) => `${n} من ${max} حرفًا`,
    confirm: "تأكيد الرفض",
    submitting: "جارٍ الرفض…",
    success: "تم رفض طلب المعلم",
  },

  dialog: {
    cancel: "إلغاء",
  },

  /**
   * What happens to the teacher's notification (S2-UNIFIED-07). Deliberately makes no delivery claim: in development
   * the message is stored in the local outbox, and no production mail provider exists yet (OD-03).
   */
  notification: {
    note: "بعد حفظ القرار تُنشأ رسالة إشعار للمعلم. يُحفظ إشعار المعلم في صندوق البريد المحلي أثناء التطوير، ولا يُرسل إلى بريده الإلكتروني الحقيقي. تعذّر الإشعار لا يغيّر القرار.",
  },

  common: {
    retry: "إعادة المحاولة",
  },

  errors: {
    rateLimited: (seconds: number | null) =>
      seconds === null
        ? "تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد قليل."
        : `تم إرسال طلبات كثيرة خلال وقت قصير. يرجى المحاولة بعد ${seconds} ثانية.`,
    conflict: "تم اتخاذ قرار بشأن هذا المعلم مسبقًا. تم تحديث بياناته من الخادم.",
    loadFailed: "تعذّر تحميل البيانات.",
  },
} as const;

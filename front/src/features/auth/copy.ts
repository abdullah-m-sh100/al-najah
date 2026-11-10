import type { GradeLevel } from "./types";

/**
 * Every Arabic string the authentication screens show that is not an API error or a field error
 * (those live in `messages.ts`). One place, so "no English UI text" (contract §12, AC-LANG-02) is easy to audit.
 *
 * Keep this file free of imports other than types: the unit tests load it directly with Node.
 */

export const COPY = {
  nav: {
    login: "تسجيل الدخول",
    registerTeacher: "إنشاء حساب معلم",
    logout: "تسجيل الخروج",
    loggingOut: "جارٍ تسجيل الخروج…",
    accountLabel: "حساب المستخدم",
    mainNavLabel: "التنقل الرئيسي",
  },

  common: {
    loadingPage: "جارٍ تحميل الصفحة",
    retry: "إعادة المحاولة",
    redirecting: "جارٍ التحويل…",
    required: "حقل مطلوب",
    add: "إضافة",
    remove: "إزالة",
    close: "إغلاق",
  },

  login: {
    title: "تسجيل الدخول",
    subtitle: "ادخل إلى حسابك في منصة النجاح.",
    email: "البريد الإلكتروني",
    emailPlaceholder: "اكتب بريدك الإلكتروني",
    password: "كلمة المرور",
    passwordPlaceholder: "اكتب كلمة المرور",
    submit: "تسجيل الدخول",
    submitting: "جارٍ تسجيل الدخول…",
    noAccount: "ليس لديك حساب؟",
    registerLink: "أنشئ حساب معلم",
    sessionExpired: "انتهت جلستك، يرجى تسجيل الدخول مرة أخرى.",
    serverUnreachable: "تعذّر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.",
    retryIn: (seconds: number) => `يمكنك المحاولة بعد ${seconds} ثانية.`,
  },

  notices: {
    unverifiedTitle: "لم يتم تفعيل بريدك الإلكتروني بعد.",
    unverifiedBody: "افتح الرسالة التي أرسلناها إليك واضغط على رابط التفعيل، أو اطلب رابطًا جديدًا.",
    rejectedTitle: "لم تتم الموافقة على طلب انضمامك.",
    suspendedTitle: "تم إيقاف حسابك مؤقتًا.",
    reasonLabel: "السبب:",
    support: "للاستفسار، يُرجى التواصل مع إدارة المنصة.",
  },

  register: {
    title: "إنشاء حساب معلم",
    subtitle: "أدخل بياناتك المهنية. بعد تفعيل بريدك الإلكتروني ستراجع الإدارة طلبك قبل تفعيل ميزات المعلم.",
    sectionAccount: "بيانات الحساب",
    sectionProfessional: "البيانات المهنية",
    fullName: "الاسم الكامل",
    fullNamePlaceholder: "اكتب اسمك الكامل",
    email: "البريد الإلكتروني",
    emailPlaceholder: "اكتب بريدك الإلكتروني",
    phone: "رقم الهاتف",
    phonePlaceholder: "ابدأ بعلامة + ثم رمز الدولة",
    phoneHint: "اكتب الرقم بالصيغة الدولية: علامة + ثم رمز الدولة ثم الرقم.",
    password: "كلمة المرور",
    passwordPlaceholder: "اختر كلمة مرور قوية",
    passwordHint: "من 8 إلى 128 حرفًا، وتحتوي على حرف ورقم.",
    confirmPassword: "تأكيد كلمة المرور",
    confirmPasswordPlaceholder: "أعد كتابة كلمة المرور",
    subjects: "المواد التي تدرّسها",
    subjectsPlaceholder: "اكتب اسم مادة ثم اضغط «إضافة»",
    subjectsHint: "أضف مادة واحدة على الأقل، وحتى 10 مواد.",
    subjectsEmpty: "لم تُضف أي مادة بعد.",
    gradeLevels: "المراحل الدراسية التي تدرّسها",
    gradeLevelsHint: "اختر مرحلة واحدة على الأقل.",
    yearsOfExperience: "سنوات الخبرة",
    yearsOfExperiencePlaceholder: "عدد صحيح من 0 إلى 60",
    bio: "نبذة مختصرة عنك",
    bioPlaceholder: "عرّف بنفسك وبخبرتك في التدريس",
    bioHint: "من 20 إلى 500 حرف.",
    bioCounter: (count: number) => `${count} / 500`,
    submit: "إنشاء الحساب",
    submitting: "جارٍ إنشاء الحساب…",
    haveAccount: "لديك حساب؟",
    loginLink: "تسجيل الدخول",
    alreadyRegisteredResend: "لم يصلك رابط التفعيل؟ أعد الإرسال",
    alreadyRegisteredLogin: "تسجيل الدخول",
  },

  checkEmail: {
    title: "تحقق من بريدك الإلكتروني",
    sentPrefix: "تم إنشاء حسابك. أرسلنا رابط التفعيل إلى",
    sentNoEmail: "إن كنت أنشأت حسابًا للتو فقد أرسلنا رابط التفعيل إلى بريدك الإلكتروني.",
    steps: "افتح الرسالة واضغط على رابط التفعيل. بعد ذلك تراجع الإدارة طلبك.",
    ignoreNote: "إن لم تطلب إنشاء حساب فتجاهل الرسالة.",
    askEmail: "اكتب بريدك الإلكتروني إن أردت إرسال رابط جديد.",
    emailLabel: "البريد الإلكتروني",
    emailPlaceholder: "اكتب بريدك الإلكتروني",
    backToLogin: "الانتقال إلى تسجيل الدخول",
  },

  resend: {
    button: "إعادة إرسال رابط التفعيل",
    buttonInLogin: "إعادة إرسال رابط التفعيل",
    sending: "جارٍ الإرسال…",
    countdown: (seconds: number) => `إعادة الإرسال بعد ${seconds} ثانية`,
    sent: "إن كان هذا البريد بانتظار التفعيل فقد أُرسل إليه رابط جديد.",
  },

  verify: {
    title: "تفعيل البريد الإلكتروني",
    loading: "جارٍ التحقق من بريدك الإلكتروني…",
    successPending: "تم تفعيل بريدك. حسابك الآن قيد مراجعة الإدارة.",
    successApproved: "تم تفعيل بريدك الإلكتروني. يمكنك الآن تسجيل الدخول.",
    loginLink: "تسجيل الدخول",
    expiredTitle: "انتهت صلاحية الرابط",
    expiredBody: "اكتب بريدك الإلكتروني لنرسل لك رابطًا جديدًا.",
    invalidTitle: "الرابط غير صالح",
    invalidBody: "الرابط غير صالح أو سبق استخدامه. إن فعّلت بريدك من قبل فسجّل الدخول.",
    emailLabel: "البريد الإلكتروني",
    emailPlaceholder: "اكتب بريدك الإلكتروني",
    retryIn: (seconds: number) => `يمكنك المحاولة بعد ${seconds} ثانية.`,
  },

  pending: {
    title: "حسابك قيد المراجعة",
    body: "حسابك قيد مراجعة الإدارة. سنتيح لك الميزات فور الموافقة.",
    welcome: (name: string) => `مرحبًا، ${name}`,
    refresh: "تحديث الحالة",
    refreshing: "جارٍ التحديث…",
    stillPending: "ما زال حسابك قيد المراجعة.",
  },

  homes: {
    teacherTitle: "لوحة المعلم",
    teacherBody: "تم اعتماد حسابك. سيتم تجهيز هذه الصفحة في مراحل لاحقة من المنصة.",
    adminTitle: "لوحة الإدارة",
    adminBody: "سيتم تجهيز هذه الصفحة في مراحل لاحقة من المنصة.",
    studentTitle: "منطقة الطالب",
    studentBody: "سيتم تجهيز هذه الصفحة في مراحل لاحقة من المنصة.",
    placeholderBadge: "صفحة مبدئية",
    logoutFailed: "تعذّر تسجيل الخروج. حاول مرة أخرى.",
  },

  meta: {
    login: "تسجيل الدخول",
    register: "إنشاء حساب معلم",
    checkEmail: "تحقق من بريدك الإلكتروني",
    verifyEmail: "تفعيل البريد الإلكتروني",
    pending: "حسابك قيد المراجعة",
    teacher: "لوحة المعلم",
    admin: "لوحة الإدارة",
    student: "منطقة الطالب",
  },
} as const;

/** Arabic labels of the grade codes (labels only; the codes are the API values, OD-07). */
export const GRADE_LEVEL_LABELS: Record<GradeLevel, string> = {
  grade_1: "الصف الأول",
  grade_2: "الصف الثاني",
  grade_3: "الصف الثالث",
  grade_4: "الصف الرابع",
  grade_5: "الصف الخامس",
  grade_6: "الصف السادس",
  grade_7: "الصف السابع",
  grade_8: "الصف الثامن",
  grade_9: "الصف التاسع",
  grade_10: "الصف العاشر",
  grade_11: "الصف الحادي عشر",
  grade_12: "الصف الثاني عشر",
  university: "جامعي",
};

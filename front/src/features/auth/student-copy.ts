/**
 * Arabic strings of the adult student registration screens (Sprint 3 contract §P). No runtime imports: the unit tests
 * load this file directly with Node.
 *
 * Wording rules: the age choice is a self-declaration ("إقرار"), never "verified age"; minor categories get an
 * explanation and no form; nothing claims legal compliance.
 */
export const STUDENT_COPY = {
  nav: { register: "إنشاء حساب طالب" },

  meta: {
    register: "إنشاء حساب طالب",
    checkEmail: "تحقق من بريدك الإلكتروني",
  },

  register: {
    title: "إنشاء حساب طالب",
    subtitle: "ستحتاج إلى بريد إلكتروني يخصّك وإلى رمز المجموعة الذي يعطيك إياه معلمك.",
    loading: "جارٍ التحقق من إتاحة التسجيل…",
    unavailableTitle: "تسجيل الطلاب غير متاح حاليًا",
    unavailableBody: "لا يمكن إنشاء حسابات الطلاب في الوقت الحالي. حاول لاحقًا أو تواصل مع معلمك.",
    statusFailed: "تعذّر التحقق من إتاحة التسجيل.",
    ageLegend: "اختر فئتك العمرية",
    ageHint: "اختيارك إقرار منك بعمرك، وليس تحققًا رسميًا منه.",
    ageOptions: {
      adult: "18 عامًا أو أكثر",
      minor_13_17: "من 13 إلى 17 عامًا",
      under_13: "أقل من 13 عامًا",
    },
    ageRequired: "اختر فئتك العمرية للمتابعة.",
    continue: "متابعة",
    changeAge: "تغيير الفئة العمرية",
    minorTitle: "التسجيل غير متاح لهذه الفئة العمرية حاليًا",
    minor_13_17:
      "يتطلب تسجيل الطلاب من 13 إلى 17 عامًا موافقة موثّقة من وليّ الأمر المخوَّل قانونيًا قبل إنشاء الحساب، وهذه الخدمة غير متاحة في المنصة بعد. لا تُنشئ حسابًا باختيار فئة عمرية غير فئتك.",
    under_13:
      "لا يمكن للطلاب دون 13 عامًا إنشاء حساب بأنفسهم. قد تتاح لاحقًا حسابات يديرها وليّ الأمر، وهي غير متاحة الآن.",
    email: "البريد الإلكتروني",
    emailPlaceholder: "اكتب بريدك الإلكتروني",
    emailHint: "سنرسل إليه رابطًا للتحقق. بعد ذلك تُكمل بياناتك وتختار كلمة المرور وتُدخل رمز المجموعة.",
    submit: "إرسال رابط التحقق",
    submitting: "جارٍ الإرسال…",
    haveAccount: "لديك حساب؟",
    loginLink: "تسجيل الدخول",
    teacherLink: "أنت معلم؟ أنشئ حساب معلم",
  },

  checkEmail: {
    steps: "افتح الرسالة واضغط على الرابط، ثم أكمل بياناتك واختر كلمة المرور وأدخل رمز المجموعة. لن يُنشأ حسابك قبل ذلك.",
  },

  complete: {
    title: "أكمل بيانات حساب الطالب",
    subtitle: "بعد إنشاء حسابك يُرسَل طلب انضمامك إلى المجموعة، ويراجعه المعلم قبل أن تصبح عضوًا فيها.",
    sectionAccount: "بيانات الحساب",
    sectionGroup: "المجموعة",
    fullName: "الاسم الكامل",
    fullNamePlaceholder: "اكتب اسمك الكامل",
    phone: "رقم الهاتف (اختياري)",
    phonePlaceholder: "ابدأ بعلامة + ثم رمز الدولة",
    phoneHint: "اختياري. لا يظهر رقمك للمعلم.",
    password: "كلمة المرور",
    passwordPlaceholder: "اختر كلمة مرور قوية",
    passwordHint: "من 8 إلى 128 حرفًا، وتحتوي على حرف ورقم.",
    confirmPassword: "تأكيد كلمة المرور",
    confirmPasswordPlaceholder: "أعد كتابة كلمة المرور",
    groupCode: "رمز المجموعة",
    groupCodePlaceholder: "مثال: K7M3-QX9P",
    groupCodeHint: "8 رموز يعطيك إياها معلمك. لا يمنحك الرمز وحده الوصول إلى المجموعة؛ يجب أن يوافق المعلم على طلبك.",
    ageConfirmation: "أقرّ بأن عمري 18 عامًا أو أكثر.",
    ageConfirmationHint: "هذا إقرار منك، ولا يُعدّ تحققًا رسميًا من العمر.",
    submit: "إنشاء الحساب وإرسال طلب الانضمام",
    submitting: "جارٍ إنشاء الحساب…",
    doneTitle: "تم إنشاء حسابك",
    donePending: (group: string) => `أُرسل طلب انضمامك إلى مجموعة «${group}»، وهو الآن بانتظار موافقة المعلم.`,
    doneNotCreatedTitle: "تم إنشاء حسابك، لكن لم يُرسَل طلب الانضمام",
    doneNotCreated: "حدث خطأ أثناء إرسال طلب الانضمام. سجّل الدخول ثم أدخل رمز المجموعة مرة أخرى من صفحة «منطقة الطالب».",
    unavailableTitle: "تسجيل الطلاب غير متاح حاليًا",
    unavailableBody: "لا يمكن إكمال تسجيل الطلاب في الوقت الحالي. حاول لاحقًا بالرابط نفسه إن كان ما زال صالحًا.",
    ambiguous: "تعذّر التأكد من نتيجة الطلب. لا تُعد الإرسال الآن: جرّب تسجيل الدخول أولًا، فربما أُنشئ حسابك بالفعل.",
  },
} as const;

/**
 * Every Arabic string and link of the public landing page. No runtime imports: the unit tests load this file
 * directly with Node.
 *
 * Accuracy rules (UI-REDESIGN-01):
 * - Only what works today is presented as a feature. Planned modules live in `ROADMAP` and are always labelled
 *   «قريبًا»; they get no link and no control.
 * - The Group code only SENDS a request: nothing here says it grants access.
 * - Student self-registration is only for adults (18+) and only while the server gate is open. It is never the
 *   primary call to action, and minors are never offered a sign-up path.
 * - No testimonials, user counts, partners, certifications or security guarantees.
 */

/** Public routes this page links to. Mirrors `ROUTES` in `features/auth/navigation.ts` (checked by the tests). */
export const LANDING_ROUTES = {
  home: "/",
  login: "/login",
  registerTeacher: "/register/teacher",
  registerStudent: "/register/student",
} as const;

/** In-page sections, in page order. `id` is the anchor, `nav` is the label in the header (if listed there). */
export const SECTIONS = {
  features: { id: "features", nav: "المزايا" },
  howItWorks: { id: "how-it-works", nav: "كيف تعمل" },
  audiences: { id: "audiences", nav: "لمن المنصة" },
  trust: { id: "trust", nav: null },
  roadmap: { id: "roadmap", nav: null },
  faq: { id: "faq", nav: "الأسئلة الشائعة" },
} as const;

export type SectionKey = keyof typeof SECTIONS;

/** The header's in-page links, in order. */
export const NAV_SECTIONS = (Object.values(SECTIONS) as Array<(typeof SECTIONS)[SectionKey]>).filter(
  (section): section is (typeof SECTIONS)[SectionKey] & { nav: string } => section.nav !== null,
);

export type IconKey =
  | "layers"
  | "key"
  | "userCheck"
  | "bell"
  | "shield"
  | "eyeOff"
  | "lock"
  | "users"
  | "video"
  | "file"
  | "quiz"
  | "assignment"
  | "discussion"
  | "announcement";

export const LANDING_COPY = {
  nav: {
    label: "أقسام الصفحة",
    home: "الرئيسية",
    menu: "القائمة",
    closeMenu: "إغلاق القائمة",
    menuTitle: "التنقل",
    account: "الحساب",
    studentAccount: "إنشاء حساب طالب",
  },

  meta: {
    title: "منصة النجاح | مجموعات تعليمية خاصة للمعلم وطلابه",
    description:
      "أنشئ مجموعاتك التعليمية، وشارك رمز انضمام فريدًا مع طلابك، وراجع طلباتهم قبل قبولهم. منصة النجاح مساحة منظّمة تجمع المعلم وطلابه.",
  },

  hero: {
    eyebrow: "مجموعات تعليمية خاصة لكل معلم",
    titleLead: "صفوفك التعليمية،",
    titleHighlight: "منظّمة في مكان واحد",
    lead: "أنشئ مجموعاتك، وشارك رمز الانضمام مع طلابك، وراجع طلباتهم قبل قبولهم. مساحة هادئة وواضحة تجمع المعلم وطلابه.",
    primary: "ابدأ كمعلم",
    secondary: "اكتشف كيف تعمل المنصة",
    dashboard: "الانتقال إلى لوحتك",
    haveAccount: "لديك حساب بالفعل؟",
    login: "تسجيل الدخول",
    studentPrompt: "طالب لديك رمز مجموعة؟",
    studentLink: "تحقّق من إتاحة تسجيل الطلاب",
    points: ["موافقة الإدارة على حسابات المعلمين", "القبول في المجموعة بيد المعلم"],
  },

  heroVisual: {
    label:
      "مثال توضيحي لواجهة المنصة: مجموعة تعليمية برمز انضمام، وعدد الطلاب المقبولين من أصل 200، وطلبات انضمام بانتظار موافقة المعلم، وإشعار قبول يصل إلى الطالب.",
    sample: "مثال توضيحي",
    teacherRole: "معلم",
    studentRole: "طالب",
    groups: "مجموعاتي",
    groupName: "الرياضيات — الصف العاشر",
    groupMeta: "مجموعة خاصة",
    codeLabel: "رمز الانضمام",
    code: "K7M3-QX9P",
    copy: "نسخ",
    capacity: "الطلاب المقبولون",
    capacityValue: "128 من 200",
    requests: "طلبات الانضمام",
    requestsCount: "2 جديد",
    pending: "قيد المراجعة",
    approve: "قبول",
    reject: "رفض",
    students: [
      { initial: "ر", name: "ريم ع.", email: "r•••@example.com" },
      { initial: "ي", name: "يوسف م.", email: "y•••@example.com" },
    ],
    notifyTitle: "تم قبول طلبك",
    notifyBody: "أصبحت عضوًا في المجموعة.",
  },

  benefits: {
    eyebrow: "المزايا",
    title: "كل ما تحتاجه لإدارة مجموعاتك، دون تعقيد",
    lead: "أدوات قليلة ومدروسة تغطي ما يحتاجه المعلم وطلابه اليوم، من إنشاء المجموعة حتى قبول أعضائها.",
    items: [
      {
        icon: "layers",
        title: "مجموعات خاصة لكل معلم",
        body: "أنشئ مجموعة لكل مادة أو صف باسم ووصف واضحين، وأدِرها جميعًا من لوحة واحدة.",
      },
      {
        icon: "key",
        title: "رمز انضمام فريد",
        body: "تحصل كل مجموعة تلقائيًا على رمز من 8 رموز تشاركه مع طلابك فقط.",
      },
      {
        icon: "userCheck",
        title: "القبول بيد المعلم",
        body: "الرمز يرسل طلب انضمام فقط، ولا يصبح الطالب عضوًا إلا بعد موافقتك.",
      },
      {
        icon: "bell",
        title: "حالة واضحة لكل طلب",
        body: "يتابع الطالب طلبه: قيد المراجعة أو مقبول أو مرفوض، وتُرسَل إليه رسالة بالبريد عند صدور القرار.",
      },
    ] satisfies ReadonlyArray<{ icon: IconKey; title: string; body: string }>,
  },

  howItWorks: {
    eyebrow: "كيف تعمل المنصة",
    title: "خطوات واضحة من التسجيل إلى الانضمام",
    lead: "مساران متكاملان: المعلم يجهّز مجموعته، والطالب يطلب الانضمام إليها. وفي كل مسار خطوة موافقة لا يمكن تجاوزها.",
    approval: "يتطلب موافقة",
    teacher: {
      label: "مسار المعلم",
      steps: [
        { title: "أنشئ حساب معلم", body: "ابدأ ببريدك الإلكتروني، ثم أكمل بياناتك المهنية.", approval: false },
        { title: "أكّد بريدك الإلكتروني", body: "افتح رابط التحقق الذي يصلك على بريدك.", approval: false },
        { title: "انتظر موافقة الإدارة", body: "تراجع إدارة المنصة حسابك قبل تفعيله.", approval: true },
        { title: "أنشئ مجموعاتك", body: "يُنشأ رمز الانضمام تلقائيًا لكل مجموعة.", approval: false },
        { title: "شارك رمز المجموعة", body: "أرسل الرمز إلى طلابك بالطريقة التي تناسبك.", approval: false },
        { title: "راجع طلبات الطلاب", body: "اقبل الطلب أو ارفضه، بحد أقصى 200 طالب مقبول في كل مجموعة.", approval: true },
      ],
    },
    student: {
      label: "مسار الطالب",
      steps: [
        { title: "أنشئ حساب طالب", body: "للطلاب من 18 عامًا فأكثر، عندما يكون التسجيل مفتوحًا.", approval: false },
        { title: "أكّد بريدك الإلكتروني", body: "ثم أكمل بياناتك واختر كلمة المرور.", approval: false },
        { title: "أدخل رمز المجموعة", body: "الرمز الذي أعطاك إياه معلمك.", approval: false },
        { title: "يُرسَل طلب انضمامك", body: "يصل طلبك إلى المعلم ليراجعه.", approval: false },
        { title: "انتظر موافقة المعلم", body: "الرمز وحده لا يمنحك الوصول إلى المجموعة.", approval: true },
        { title: "تابع مجموعاتك", body: "تظهر المجموعات المقبولة في «منطقة الطالب».", approval: false },
      ],
      note: "تسجيل الطلاب دون 18 عامًا غير متاح حاليًا.",
    },
  },

  audiences: {
    eyebrow: "لمن المنصة",
    title: "تجربة مصمَّمة لكل دور",
    lead: "لوحتان منفصلتان: يرى كل مستخدم ما يحتاجه فقط، دون ازدحام.",
    teacher: {
      badge: "للمعلم",
      title: "أدِر مجموعاتك وطلابك بثقة",
      items: [
        "أنشئ مجموعاتك وتابعها من لوحة المعلم.",
        "احصل على رمز انضمام لكل مجموعة وانسخه بنقرة.",
        "راجع طلبات الانضمام في قائمة مرتبة حسب الحالة.",
        "اقبل الطلبات أو ارفضها مع ذكر السبب إن أردت.",
        "أزل طالبًا من المجموعة عند الحاجة.",
      ],
      capacityTitle: "سعة واضحة",
      capacityBody: "حتى 200 طالب مقبول في كل مجموعة، وتظهر السعة دائمًا في صفحة الطلاب.",
      cta: "ابدأ كمعلم",
    },
    student: {
      badge: "للطالب",
      title: "انضم وتابع مجموعاتك بوضوح",
      items: [
        "انضم إلى مجموعة برمزها الذي يعطيك إياه معلمك.",
        "تابع طلباتك وهي قيد المراجعة.",
        "اعرض مجموعاتك المقبولة في مكان واحد.",
        "اعرف سبب الرفض إن ذكره المعلم، وأعد الطلب بعد 24 ساعة.",
        "غادر مجموعة انضممت إليها متى أردت.",
      ],
      statesTitle: "حالات الطلب",
      states: { pending: "قيد المراجعة", approved: "مقبول", rejected: "مرفوض" },
      cta: "تحقّق من إتاحة تسجيل الطلاب",
      ctaNote: "متاح للطلاب من 18 عامًا فأكثر عندما يكون التسجيل مفتوحًا.",
    },
  },

  trust: {
    eyebrow: "الخصوصية والثقة",
    title: "وصول مضبوط في كل خطوة",
    lead: "صُمّمت المنصة بحيث لا يصل أحد إلى مجموعة إلا بموافقة صريحة، ولا يرى كل مستخدم إلا ما يخصّه.",
    items: [
      { icon: "shield", title: "حسابات المعلمين بموافقة الإدارة", body: "لا يبدأ المعلم بإنشاء المجموعات قبل أن تراجع الإدارة حسابه وتوافق عليه." },
      { icon: "userCheck", title: "العضوية بموافقة المعلم", body: "كل طلب انضمام يراجعه معلم المجموعة، ويمكنه إزالة أي عضو لاحقًا." },
      { icon: "lock", title: "المجموعة لأصحابها", body: "تُعرض بيانات المجموعة لمعلمها ولطلابها المقبولين، ولا تظهر لغيرهم من المعلمين أو الطلاب." },
      { icon: "eyeOff", title: "خصوصية بيانات الطالب", body: "يظهر بريد الطالب للمعلم مخفيًا جزئيًا، ولا يظهر له رقم هاتفه." },
    ] satisfies ReadonlyArray<{ icon: IconKey; title: string; body: string }>,
  },

  roadmap: {
    eyebrow: "خارطة الطريق",
    title: "قريبًا في منصة النجاح",
    lead: "وحدات تعليمية نعمل عليها لتكتمل بها تجربة المجموعة. هذه الوحدات غير متاحة بعد.",
    badge: "قريبًا",
    items: [
      { icon: "video", title: "دروس الفيديو" },
      { icon: "file", title: "ملفات PDF" },
      { icon: "quiz", title: "الاختبارات" },
      { icon: "assignment", title: "الواجبات" },
      { icon: "discussion", title: "النقاشات" },
      { icon: "announcement", title: "الإعلانات" },
    ] satisfies ReadonlyArray<{ icon: IconKey; title: string }>,
  },

  faq: {
    eyebrow: "الأسئلة الشائعة",
    title: "إجابات مختصرة لأكثر ما يُسأل عنه",
    items: [
      {
        q: "كيف يسجّل المعلم في المنصة؟",
        a: "من صفحة «إنشاء حساب معلم» تُدخل بريدك الإلكتروني، ثم تفتح رابط التحقق الذي يصلك وتُكمل بياناتك.",
      },
      {
        q: "هل يحتاج حساب المعلم إلى موافقة؟",
        a: "نعم. بعد تأكيد البريد تراجع إدارة المنصة الحساب، ولا يمكن إنشاء مجموعات قبل الموافقة.",
      },
      {
        q: "كيف ينضم الطالب إلى مجموعة؟",
        a: "يُدخل الطالب رمز المجموعة الذي يعطيه إياه المعلم، فيُرسَل طلب انضمام يراجعه المعلم.",
      },
      {
        q: "هل يمنح رمز المجموعة وصولًا فوريًا؟",
        a: "لا. الرمز يرسل طلب انضمام فقط، ويصبح الطالب عضوًا بعد موافقة المعلم.",
      },
      {
        q: "هل يمكن للطالب الانضمام إلى أكثر من مجموعة؟",
        a: "نعم. يرسل طلبًا لكل مجموعة برمزها، ويراجع معلم كل مجموعة طلبه على حدة.",
      },
      {
        q: "ماذا يحدث أثناء انتظار الموافقة؟",
        a: "يظهر الطلب في «منطقة الطالب» بحالة «قيد المراجعة»، ولا يصل الطالب إلى المجموعة حتى يقرر المعلم. وإذا رُفض الطلب يمكنه إرسال طلب جديد بعد 24 ساعة.",
      },
      {
        q: "كم طالبًا تستوعب المجموعة؟",
        a: "حتى 200 طالب مقبول في كل مجموعة. وعند اكتمال العدد يجب أن يغادر طالب أو يُزال قبل قبول طالب جديد.",
      },
      {
        q: "هل التسجيل متاح لجميع الطلاب؟",
        a: "تسجيل الطلاب متاح لمن بلغوا 18 عامًا فأكثر وعندما يكون التسجيل مفتوحًا فقط، ولا يتاح حاليًا لمن هم دون ذلك.",
      },
    ],
  },

  cta: {
    title: "جاهز لتنظيم مجموعتك الأولى؟",
    body: "أنشئ حساب معلم، وبعد موافقة الإدارة تبدأ بإنشاء مجموعاتك ومشاركة رموزها مع طلابك.",
    primary: "ابدأ كمعلم",
    secondary: "تسجيل الدخول",
  },

  footer: {
    about: "مجموعات تعليمية خاصة تجمع المعلم وطلابه، بانضمام برمز وقبول بموافقة المعلم.",
    platform: "المنصة",
    account: "الحساب",
    login: "تسجيل الدخول",
    registerTeacher: "إنشاء حساب معلم",
    registerStudent: "إنشاء حساب طالب",
    rights: "جميع الحقوق محفوظة.",
    navLabel: "روابط التذييل",
  },
} as const;

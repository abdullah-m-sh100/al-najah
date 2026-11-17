import type { AccountStatus } from "../auth/types";
import type { MembershipFilter, StudentFilter } from "./students";
import type { StudentMembershipStatus } from "./types";

/**
 * Every Arabic string of the student directory screens (API error texts live in `features/auth/messages.ts`). Keep this
 * file free of runtime imports: the unit tests load it directly with Node.
 */

export const STUDENT_FILTER_LABELS: Record<StudentFilter, string> = {
  all: "الكل",
  approved: "نشطون",
  suspended: "موقوفون",
};

/** A student account status. Students are created "approved" (shown as active); any other status is named plainly. */
export const STUDENT_STATUS_LABELS: Record<AccountStatus, string> = {
  pending_verification: "بانتظار تفعيل البريد",
  pending_approval: "قيد المراجعة",
  approved: "نشط",
  rejected: "مرفوض",
  suspended: "موقوف",
};

export const MEMBERSHIP_STATUS_LABELS: Record<StudentMembershipStatus, string> = {
  pending: "معلّق",
  approved: "مقبول",
  rejected: "مرفوض",
  removed: "مُزال",
};

export const MEMBERSHIP_FILTER_LABELS: Record<MembershipFilter, string> = {
  all: "الكل",
  ...MEMBERSHIP_STATUS_LABELS,
};

export const STUDENT_COPY = {
  meta: { list: "الطلاب", details: "بيانات الطالب" },

  list: {
    title: "الطلاب",
    subtitle: "كل الطلاب المسجّلين في المنصة، وعلاقة كل طالب بالمعلمين والمجموعات.",
    filterLabel: "تصفية الطلاب حسب حالة الحساب",
    loading: "جارٍ تحميل قائمة الطلاب",
    tableCaption: (filter: string) => `قائمة الطلاب: ${filter}`,
    name: "الاسم والبريد الإلكتروني",
    phone: "رقم الهاتف",
    status: "الحالة",
    registeredAt: "تاريخ التسجيل",
    memberships: "العضويات",
    teachers: "المعلمون",
    actions: "الإجراءات",
    details: "عرض التفاصيل",
    noPhone: "غير مسجَّل",
    noMemberships: "لا عضويات",
    /** The two teacher counts: approved memberships only, and every membership whatever its status. */
    currentTeachers: "معلمون بعضوية معتمدة",
    linkedTeachers: "إجمالي المعلمين المرتبطين",
    linkedTeachersHint: "يشمل كل حالات العضوية: المعلّقة والمقبولة والمرفوضة والمُزالة.",
    summary: (total: number) =>
      total === 0
        ? "لا يوجد طلاب في هذه القائمة"
        : total === 1
          ? "طالب واحد في هذه القائمة"
          : total === 2
            ? "طالبان في هذه القائمة"
            : `${total} طالب في هذه القائمة`,
    empty: "لا يوجد طلاب مسجّلون بعد.",
    emptyHint: "يظهر هنا كل طالب يُكمل تسجيله في المنصة.",
    emptyFiltered: {
      all: "لا يوجد طلاب مسجّلون بعد.",
      approved: "لا يوجد طلاب نشطون.",
      suspended: "لا يوجد طلاب موقوفون.",
    } satisfies Record<StudentFilter, string>,
    noResults: "لا توجد نتائج مطابقة.",
    noResultsHint: "جرّب جزءًا آخر من الاسم، أو ابدأ بالبريد الإلكتروني (يحتوي على @)، أو غيّر الحالة.",
    clearSearch: "مسح البحث",
    showAll: "عرض كل الطلاب",
    beyondLastPage: "لا توجد نتائج في هذه الصفحة.",
    firstPage: "العودة إلى الصفحة الأولى",
  },

  search: {
    label: "ابحث عن طالب",
    placeholder: "اسم الطالب أو بريده الإلكتروني",
    hint: "اكتب جزءًا من الاسم، أو ابدأ بالبريد الإلكتروني (يحتوي على @). يبحث الخادم في كل الطلاب.",
    tooShort: "اكتب حرفين على الأقل للبحث.",
    submit: "بحث",
    clear: "مسح البحث",
    resultsFor: (total: number) =>
      total === 0 ? "لا توجد نتائج للبحث" : total === 1 ? "نتيجة واحدة للبحث" : total === 2 ? "نتيجتان للبحث" : `${total} نتيجة للبحث`,
    unavailableTitle: "البحث بالاسم غير متاح حاليًا",
    unavailableBody:
      "لم يكتمل إعداد البحث بالاسم بعد. تعمل القائمة والتصفية بالحالة والبحث بالبريد الإلكتروني (ابدأ بالنص الذي يسبق @) كالمعتاد.",
  },

  pagination: {
    label: "التنقل بين صفحات القائمة",
    previous: "السابق",
    next: "التالي",
    pageOf: (page: number, total: number) => `صفحة ${page} من ${total}`,
  },

  errors: {
    loadFailed: "تعذّر تحميل البيانات",
    retry: "إعادة المحاولة",
  },

  details: {
    loading: "جارٍ تحميل بيانات الطالب",
    back: "العودة إلى قائمة الطلاب",
    identitySection: "بيانات الحساب",
    relationsSection: "علاقات الطالب بالمعلمين والمجموعات",
    membershipsSection: "العضويات في المجموعات",
    fullName: "الاسم الكامل",
    email: "البريد الإلكتروني",
    phone: "رقم الهاتف",
    noPhone: "غير مسجَّل",
    status: "حالة الحساب",
    registeredAt: "تاريخ التسجيل",
    statusChangedAt: "تاريخ آخر تغيير للحالة",
    ageCategory: "الفئة العمرية",
    ageAdult: "بالغ",
    ageAssurance: "إقرار العمر",
    ageSelfDeclared: "إقرار ذاتي",
    ageDeclaredAt: "تاريخ الإقرار",
    profileMissing: "لا يوجد سجل للفئة العمرية لهذا الطالب.",
    teachers: "المعلمون",
    teachersHint: "تُعرض هنا كل معلمي الطالب: من له معهم عضوية بأي حالة (معلّقة أو مقبولة أو مرفوضة أو مُزالة).",
    teacherCountsLabel: "أعداد المعلمين",
    noTeachers: "لا يرتبط هذا الطالب بأي معلم بعد.",
    groupsOfTeacher: (n: number) => (n === 1 ? "مجموعة واحدة" : n === 2 ? "مجموعتان" : n <= 10 ? `${n} مجموعات` : `${n} مجموعة`),
    teacherUnavailable: "حساب المعلم غير متاح",
    viewTeacher: "عرض صفحة المعلم",
    subjects: "المواد",
    noSubjects: "لا توجد مواد مصنّفة بعد.",
    unclassifiedGroups: "مجموعات غير مصنفة",
    unclassifiedHint: "لم تُصنَّف هذه المجموعات في مادة بعد، ولا تُستنتج لها مادة.",
    truncatedTitle: "العلاقات جزئية",
    truncatedBody:
      "للطالب عضويات أكثر مما تقرؤه صفحة العلاقات (500). أعداد العضويات أدناه دقيقة، أما المعلمون والمجموعات فمن أحدث 500 عضوية.",
    membershipCounts: "عدد العضويات حسب الحالة",
    noMembershipsAtAll: "لا يرتبط هذا الطالب بأي مجموعة بعد.",
    noMembershipsFilter: "لا توجد عضويات بهذه الحالة.",
    membershipsFilterLabel: "تصفية العضويات حسب الحالة",
    membershipsLoading: "جارٍ تحميل العضويات",
    membershipsCaption: "عضويات الطالب في المجموعات",
    group: "المجموعة",
    teacher: "المعلم",
    subject: "المادة",
    membershipStatus: "حالة العضوية",
    requestedAt: "تاريخ الطلب",
    changedAt: "آخر تغيير",
    unclassified: "غير مصنفة",
    groupUnavailable: "مجموعة غير متاحة",
    removedByTeacher: "أزاله المعلم",
    removedByStudent: "غادر بنفسه",
    notFoundTitle: "لم يتم العثور على هذا الطالب",
    notFoundBody: "ربما أُدخل الرابط بشكل غير صحيح، أو لم يعد هذا الحساب متاحًا.",
    deleteSection: "حذف الحساب",
    deleteDisabled: "غير متاح — قيد قرار السياسة",
    deleteNote: "لا يوجد حذف نهائي للطلاب في هذه المرحلة. لن يُحذف أي حساب أو عضوية من هذه الصفحة.",
    deleteButton: "حذف الحساب",
  },
} as const;

/** «مقبول 2 · معلّق 1» — only the statuses above zero, in a fixed order. */
export function membershipSummaryText(parts: ReadonlyArray<{ status: StudentMembershipStatus; count: number }>): string {
  return parts.length === 0 ? STUDENT_COPY.list.noMemberships : parts.map((part) => `${MEMBERSHIP_STATUS_LABELS[part.status]} ${part.count}`).join(" · ");
}

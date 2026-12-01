/**
 * The teacher dashboard's own data and route rules — pure, loaded directly by the Node unit tests (no runtime imports).
 * The role-neutral helpers live in `src/lib/dashboard.ts`.
 *
 * Only the real teacher routes appear. Student management belongs to ONE group (`/teacher/groups/students?id=`), so it
 * is reached from that group, never from a global menu entry. The header search is a NAVIGATION search: the groups API
 * has no search parameter, so it never pretends to search groups.
 */

export const TEACHER_HOME_ROUTE = "/teacher";
export const TEACHER_GROUPS_ROUTE = "/teacher/groups";
export const TEACHER_GROUP_CREATE_ROUTE = "/teacher/groups/new";
export const TEACHER_GROUP_DETAILS_ROUTE = "/teacher/groups/details";
export const TEACHER_GROUP_STUDENTS_ROUTE = "/teacher/groups/students";
/** Sprint 4: a group's lessons (reached from the group, like its students). */
export const TEACHER_GROUP_LESSONS_ROUTE = "/teacher/groups/lessons";
export const TEACHER_LESSON_NEW_ROUTE = "/teacher/groups/lessons/new";
export const TEACHER_LESSON_EDIT_ROUTE = "/teacher/groups/lessons/edit";
/** Sprint 5: a group's quizzes (reached from the group, like its lessons). */
export const TEACHER_GROUP_QUIZZES_ROUTE = "/teacher/groups/quizzes";
export const TEACHER_QUIZ_NEW_ROUTE = "/teacher/groups/quizzes/new";
export const TEACHER_QUIZ_EDIT_ROUTE = "/teacher/groups/quizzes/edit";
export const TEACHER_QUIZ_RESULTS_ROUTE = "/teacher/groups/quizzes/results";
/** Sprint 6: a group's assignments and its private Q&A inbox (reached from the group, like its lessons and quizzes). */
export const TEACHER_GROUP_ASSIGNMENTS_ROUTE = "/teacher/groups/assignments";
export const TEACHER_ASSIGNMENT_NEW_ROUTE = "/teacher/groups/assignments/new";
export const TEACHER_ASSIGNMENT_EDIT_ROUTE = "/teacher/groups/assignments/edit";
export const TEACHER_ASSIGNMENT_RESULTS_ROUTE = "/teacher/groups/assignments/results";
export const TEACHER_GROUP_QA_ROUTE = "/teacher/groups/qa";
export const TEACHER_QA_THREAD_ROUTE = "/teacher/groups/qa/thread";
/** Sprint 7: announcements and notifications */
export const TEACHER_GROUP_ANNOUNCEMENTS_ROUTE = "/teacher/groups/announcements";
export const TEACHER_ANNOUNCEMENT_NEW_ROUTE = "/teacher/groups/announcements/new";
export const TEACHER_ANNOUNCEMENT_EDIT_ROUTE = "/teacher/groups/announcements/edit";
export const TEACHER_NOTIFICATIONS_ROUTE = "/teacher/notifications";
/** The pending teacher's screen: no dashboard shell (that teacher has no dashboard yet). */
export const TEACHER_PENDING_ROUTE = "/teacher/pending-approval";

/** A separate key from the admin one: each dashboard keeps its own UI preference. */
export const TEACHER_SIDEBAR_STORAGE_KEY = "alnajah.teacher.sidebar";

export const TEACHER_SHELL_COPY = {
  brandSubtitle: "لوحة المعلم",
  navLabel: "قائمة المعلم",
  drawerLabel: "قائمة المعلم",
  role: "معلم",
  search: {
    label: "البحث في صفحات لوحة المعلم",
    placeholder: "ابحث عن صفحة...",
    empty: "لا توجد صفحة مطابقة.",
    emptyHint: "جرّب: مجموعاتي، إنشاء، الرئيسية.",
    scopeNote: "يبحث في صفحات لوحة المعلم فقط، لا في أسماء المجموعات.",
  },
  titles: {
    home: "لوحة التحكم",
    groups: "مجموعاتي",
    create: "إنشاء مجموعة",
    details: "تفاصيل المجموعة",
    students: "طلاب المجموعة",
    lessons: "دروس المجموعة",
    lessonNew: "إضافة درس",
    lessonEdit: "إدارة الدرس",
    quizzes: "اختبارات المجموعة",
    quizNew: "إنشاء اختبار",
    quizEdit: "تعديل الاختبار",
    quizResults: "نتائج الاختبار",
    assignments: "واجبات المجموعة",
    assignmentNew: "إنشاء واجب",
    assignmentEdit: "تعديل الواجب",
    assignmentResults: "تسليمات الواجب",
    qa: "أسئلة الطلاب",
    qaThread: "محادثة الطالب",
    announcements: "إعلانات المجموعة",
    announcementNew: "إعلان جديد",
    announcementEdit: "تعديل الإعلان",
    notifications: "الإشعارات",
    fallback: "لوحة المعلم",
  },
} as const;

export type TeacherNavIcon = "dashboard" | "groups" | "create";

export interface TeacherNavItem {
  id: "home" | "groups";
  href: string;
  label: string;
  icon: TeacherNavIcon;
}

/** Two entries only: creating a group is an action inside «مجموعاتي», and students belong to a group. */
export const TEACHER_NAV_ITEMS: readonly TeacherNavItem[] = [
  { id: "home", href: TEACHER_HOME_ROUTE, label: TEACHER_SHELL_COPY.titles.home, icon: "dashboard" },
  { id: "groups", href: TEACHER_GROUPS_ROUTE, label: TEACHER_SHELL_COPY.titles.groups, icon: "groups" },
];

const pathOnly = (raw: string): string => {
  const path = (raw.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "");
  return path === "" ? "/" : path;
};
const within = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

/** `/teacher` is active only on itself; «مجموعاتي» on the list and on every group page (new, details, students). */
export function isTeacherNavActive(item: Pick<TeacherNavItem, "href">, pathname: string): boolean {
  const path = pathOnly(pathname);
  return item.href === TEACHER_HOME_ROUTE ? path === TEACHER_HOME_ROUTE : within(path, item.href);
}

/** The header title of a teacher path. The most specific route wins. */
export function teacherPageTitle(pathname: string): string {
  const path = pathOnly(pathname);
  const T = TEACHER_SHELL_COPY.titles;
  if (within(path, TEACHER_ASSIGNMENT_NEW_ROUTE)) return T.assignmentNew;
  if (within(path, TEACHER_ASSIGNMENT_EDIT_ROUTE)) return T.assignmentEdit;
  if (within(path, TEACHER_ASSIGNMENT_RESULTS_ROUTE)) return T.assignmentResults;
  if (within(path, TEACHER_GROUP_ASSIGNMENTS_ROUTE)) return T.assignments;
  if (within(path, TEACHER_ANNOUNCEMENT_NEW_ROUTE)) return T.announcementNew;
  if (within(path, TEACHER_ANNOUNCEMENT_EDIT_ROUTE)) return T.announcementEdit;
  if (within(path, TEACHER_GROUP_ANNOUNCEMENTS_ROUTE)) return T.announcements;
  if (within(path, TEACHER_NOTIFICATIONS_ROUTE)) return T.notifications;
  if (within(path, TEACHER_QA_THREAD_ROUTE)) return T.qaThread;
  if (within(path, TEACHER_GROUP_QA_ROUTE)) return T.qa;
  if (within(path, TEACHER_QUIZ_NEW_ROUTE)) return T.quizNew;
  if (within(path, TEACHER_QUIZ_EDIT_ROUTE)) return T.quizEdit;
  if (within(path, TEACHER_QUIZ_RESULTS_ROUTE)) return T.quizResults;
  if (within(path, TEACHER_GROUP_QUIZZES_ROUTE)) return T.quizzes;
  if (within(path, TEACHER_LESSON_NEW_ROUTE)) return T.lessonNew;
  if (within(path, TEACHER_LESSON_EDIT_ROUTE)) return T.lessonEdit;
  if (within(path, TEACHER_GROUP_LESSONS_ROUTE)) return T.lessons;
  if (within(path, TEACHER_GROUP_CREATE_ROUTE)) return T.create;
  if (within(path, TEACHER_GROUP_DETAILS_ROUTE)) return T.details;
  if (within(path, TEACHER_GROUP_STUDENTS_ROUTE)) return T.students;
  if (within(path, TEACHER_GROUPS_ROUTE)) return T.groups;
  if (path === TEACHER_HOME_ROUTE) return T.home;
  return T.fallback;
}

/** The teacher shell is used on every teacher page except the pending-approval screen. */
export const usesTeacherShell = (pathname: string): boolean => {
  const path = pathOnly(pathname);
  return within(path, TEACHER_HOME_ROUTE) && !within(path, TEACHER_PENDING_ROUTE);
};

export interface TeacherSearchDestination {
  id: string;
  href: string;
  title: string;
  description: string;
  icon: TeacherNavIcon;
  keywords: readonly string[];
}

export const TEACHER_SEARCH_DESTINATIONS: readonly TeacherSearchDestination[] = [
  {
    id: "home",
    href: TEACHER_HOME_ROUTE,
    title: "لوحة التحكم",
    description: "نظرة عامة على مجموعاتك وطلبات الطلاب",
    icon: "dashboard",
    keywords: ["الرئيسية", "نظرة عامة", "ملخص", "طلبات", "الطلاب"],
  },
  {
    id: "groups",
    href: TEACHER_GROUPS_ROUTE,
    title: "مجموعاتي",
    description: "كل مجموعاتك التعليمية ورموز الانضمام",
    icon: "groups",
    keywords: ["المجموعات", "مجموعة", "رمز", "رموز الانضمام", "الطلاب", "إدارة الطلاب", "قائمة"],
  },
  {
    id: "create",
    href: TEACHER_GROUP_CREATE_ROUTE,
    title: "إنشاء مجموعة جديدة",
    description: "مجموعاتي · أنشئ مجموعة واحصل على رمز انضمام",
    icon: "create",
    keywords: ["جديد", "جديدة", "إضافة", "مجموعة", "إنشاء"],
  },
];

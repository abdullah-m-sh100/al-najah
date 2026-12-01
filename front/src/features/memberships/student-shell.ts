/**
 * The student dashboard's own data and route rules — pure, loaded directly by the Node unit tests (no runtime imports).
 * The role-neutral helpers live in `src/lib/dashboard.ts`.
 *
 * Only real student destinations appear. The student area has ONE page of its own (`/student`); a group's lessons belong
 * to ONE group (`/student/groups/content?id=`, `/student/lessons/view?id=`), so they are reached from that group's card,
 * never from a global menu entry. The two section links are in-page anchors of that same page (the groups list and the
 * join form). There is NO header search: with a single page there is nothing a search could find that the sidebar does
 * not already show, and the memberships API has no search parameter — a search box would be decoration.
 */

export const STUDENT_HOME_ROUTE = "/student";
export const STUDENT_GROUP_CONTENT_ROUTE = "/student/groups/content";
export const STUDENT_LESSON_ROUTE = "/student/lessons/view";
/** Sprint 6: a group's assignments (and one assignment page) and the private Q&A «اسأل المعلم» (and one thread). */
export const STUDENT_GROUP_ASSIGNMENTS_ROUTE = "/student/groups/assignments";
export const STUDENT_ASSIGNMENT_ROUTE = "/student/assignments/view";
export const STUDENT_GROUP_QA_ROUTE = "/student/groups/qa";
export const STUDENT_QA_THREAD_ROUTE = "/student/qa/thread";
/** Sprint 7: announcements and notifications */
export const STUDENT_GROUP_ANNOUNCEMENTS_ROUTE = "/student/groups/announcements";
export const STUDENT_NOTIFICATIONS_ROUTE = "/student/notifications";
/** Sprint 5: a group's quizzes and the three quiz pages (all belong to one of the student's groups). */
export const STUDENT_GROUP_QUIZZES_ROUTE = "/student/groups/quizzes";
export const STUDENT_QUIZ_ROUTE = "/student/quizzes/view";
export const STUDENT_QUIZ_TAKE_ROUTE = "/student/quizzes/take";
export const STUDENT_QUIZ_RESULT_ROUTE = "/student/quizzes/result";

export const STUDENT_ROUTES = {
  dashboard: STUDENT_HOME_ROUTE,
  home: STUDENT_HOME_ROUTE,
  groupContent: STUDENT_GROUP_CONTENT_ROUTE,
  announcements: STUDENT_GROUP_ANNOUNCEMENTS_ROUTE,
  notifications: STUDENT_NOTIFICATIONS_ROUTE,
} as const;

/** Anchors of the student home page (ids of its sections). */
export const STUDENT_GROUPS_ANCHOR = "my-groups";
export const STUDENT_JOIN_ANCHOR = "join";

/** A separate key from the admin and teacher ones: each dashboard keeps its own UI preference. */
export const STUDENT_SIDEBAR_STORAGE_KEY = "alnajah.student.sidebar";

export const STUDENT_SHELL_COPY = {
  brandSubtitle: "لوحة الطالب",
  navLabel: "قائمة الطالب",
  drawerLabel: "قائمة الطالب",
  role: "طالب",
  titles: {
    home: "لوحة التحكم",
    groupContent: "محتوى المجموعة",
    lesson: "الدرس",
    quizzes: "اختبارات المجموعة",
    quiz: "الاختبار",
    quizTake: "حل الاختبار",
    quizResult: "نتيجة الاختبار",
    assignments: "واجبات المجموعة",
    assignment: "الواجب",
    qa: "اسأل المعلم",
    qaThread: "محادثتك مع المعلم",
    announcements: "إعلانات المجموعة",
    notifications: "الإشعارات",
    fallback: "لوحة الطالب",
  },
  nav: {
    home: "لوحة التحكم",
    groups: "مجموعاتي",
    join: "الانضمام إلى مجموعة",
  },
} as const;

export type StudentNavIcon = "dashboard" | "groups" | "join";

export interface StudentNavItem {
  id: "home" | "groups" | "join";
  href: string;
  label: string;
  icon: StudentNavIcon;
}

export const STUDENT_NAV_ITEMS: readonly StudentNavItem[] = [
  { id: "home", href: STUDENT_HOME_ROUTE, label: STUDENT_SHELL_COPY.nav.home, icon: "dashboard" },
  { id: "groups", href: `${STUDENT_HOME_ROUTE}#${STUDENT_GROUPS_ANCHOR}`, label: STUDENT_SHELL_COPY.nav.groups, icon: "groups" },
  { id: "join", href: `${STUDENT_HOME_ROUTE}#${STUDENT_JOIN_ANCHOR}`, label: STUDENT_SHELL_COPY.nav.join, icon: "join" },
];

const pathOnly = (raw: string): string => {
  const path = (raw.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "");
  return path === "" ? "/" : path;
};
const within = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

/**
 * Which sidebar entry is the current one. «لوحة التحكم» is current on the home page only. «مجموعاتي» is current inside a
 * group's own pages (its content and its lessons), because those belong to one of the student's groups. The join entry
 * is an action link to a form on the home page: it is never marked as the current page.
 */
export function isStudentNavActive(item: Pick<StudentNavItem, "href">, pathname: string): boolean {
  const path = pathOnly(pathname);
  if (item.href === STUDENT_HOME_ROUTE) return path === STUDENT_HOME_ROUTE;
  if (item.href === `${STUDENT_HOME_ROUTE}#${STUDENT_GROUPS_ANCHOR}`) {
    return within(path, "/student/groups") || within(path, "/student/lessons") || within(path, "/student/quizzes") || within(path, "/student/assignments") || within(path, "/student/qa");
  }
  return false;
}

/** The header title of a student path. The most specific route wins. */
export function studentPageTitle(pathname: string): string {
  const path = pathOnly(pathname);
  const T = STUDENT_SHELL_COPY.titles;
  if (within(path, STUDENT_ASSIGNMENT_ROUTE)) return T.assignment;
  if (within(path, STUDENT_GROUP_ASSIGNMENTS_ROUTE)) return T.assignments;
  if (within(path, STUDENT_GROUP_ANNOUNCEMENTS_ROUTE)) return T.announcements;
  if (within(path, STUDENT_NOTIFICATIONS_ROUTE)) return T.notifications;
  if (within(path, STUDENT_QA_THREAD_ROUTE)) return T.qaThread;
  if (within(path, STUDENT_GROUP_QA_ROUTE)) return T.qa;
  if (within(path, STUDENT_QUIZ_TAKE_ROUTE)) return T.quizTake;
  if (within(path, STUDENT_QUIZ_RESULT_ROUTE)) return T.quizResult;
  if (within(path, STUDENT_QUIZ_ROUTE)) return T.quiz;
  if (within(path, STUDENT_GROUP_QUIZZES_ROUTE)) return T.quizzes;
  if (within(path, STUDENT_LESSON_ROUTE)) return T.lesson;
  if (within(path, STUDENT_GROUP_CONTENT_ROUTE)) return T.groupContent;
  if (path === STUDENT_HOME_ROUTE) return T.home;
  return T.fallback;
}

/** The student shell is used on every student page. */
export const usesStudentShell = (pathname: string): boolean => within(pathOnly(pathname), STUDENT_HOME_ROUTE);

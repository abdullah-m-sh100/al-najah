/**
 * The admin dashboard's own data and route rules — pure, loaded directly by the Node unit tests (no runtime imports).
 * The role-neutral helpers (search, Arabic folding, initials, sidebar mode) live in `src/lib/dashboard.ts`.
 *
 * Only real, existing admin routes appear here. The header search is a NAVIGATION search over these destinations:
 * the teacher API has no search parameter, so the shell never pretends to search teachers.
 */

export const ADMIN_HOME_ROUTE = "/admin";
export const ADMIN_TEACHERS_ROUTE = "/admin/teachers";
export const ADMIN_TEACHER_DETAILS_ROUTE = "/admin/teachers/details";

/** One localStorage key per dashboard: an admin and a teacher on the same browser keep separate choices. */
export const SIDEBAR_STORAGE_KEY = "alnajah.admin.sidebar";

export const ADMIN_SHELL_COPY = {
  brandSubtitle: "لوحة الإدارة",
  navLabel: "قائمة الإدارة",
  drawerLabel: "قائمة الإدارة",
  role: "مدير المنصة",
  search: {
    label: "البحث في صفحات الإدارة",
    placeholder: "ابحث عن صفحة إدارية...",
    empty: "لا توجد صفحة إدارية مطابقة.",
    emptyHint: "جرّب: المعلمين، المراجعة، المعتمدون، المرفوضة.",
    scopeNote: "يبحث في صفحات لوحة الإدارة فقط.",
  },
  titles: {
    home: "لوحة التحكم",
    teachers: "إدارة المعلمين",
    teacherDetails: "تفاصيل المعلم",
    fallback: "لوحة الإدارة",
  },
} as const;

export type AdminNavIcon = "dashboard" | "teachers";

export interface AdminNavItem {
  id: "home" | "teachers";
  href: string;
  label: string;
  icon: AdminNavIcon;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { id: "home", href: ADMIN_HOME_ROUTE, label: ADMIN_SHELL_COPY.titles.home, icon: "dashboard" },
  { id: "teachers", href: ADMIN_TEACHERS_ROUTE, label: ADMIN_SHELL_COPY.titles.teachers, icon: "teachers" },
];

const pathOnly = (raw: string): string => {
  const path = (raw.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "");
  return path === "" ? "/" : path;
};
const within = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

/** `/admin` is active only on itself; a section is active on all of its sub-pages (the details page belongs to teachers). */
export function isNavActive(item: Pick<AdminNavItem, "href">, pathname: string): boolean {
  const path = pathOnly(pathname);
  return item.href === ADMIN_HOME_ROUTE ? path === ADMIN_HOME_ROUTE : within(path, item.href);
}

/** The header title of an admin path. The most specific route wins; an unknown admin path gets a neutral title. */
export function adminPageTitle(pathname: string): string {
  const path = pathOnly(pathname);
  if (within(path, ADMIN_TEACHER_DETAILS_ROUTE)) return ADMIN_SHELL_COPY.titles.teacherDetails;
  if (within(path, ADMIN_TEACHERS_ROUTE)) return ADMIN_SHELL_COPY.titles.teachers;
  if (path === ADMIN_HOME_ROUTE) return ADMIN_SHELL_COPY.titles.home;
  return ADMIN_SHELL_COPY.titles.fallback;
}

export interface SearchDestination {
  id: string;
  href: string;
  title: string;
  description: string;
  icon: AdminNavIcon;
  keywords: readonly string[];
}

/** Every destination is an existing page; the list filters are the `?status=` values the teacher list accepts. */
export const SEARCH_DESTINATIONS: readonly SearchDestination[] = [
  {
    id: "home",
    href: ADMIN_HOME_ROUTE,
    title: "لوحة التحكم",
    description: "نظرة عامة وأحدث طلبات المعلمين",
    icon: "dashboard",
    keywords: ["الرئيسية", "نظرة عامة", "ملخص", "الإدارة"],
  },
  {
    id: "pending",
    href: ADMIN_TEACHERS_ROUTE,
    title: "طلبات المعلمين قيد المراجعة",
    description: "إدارة المعلمين · الطلبات التي تنتظر قرارك",
    icon: "teachers",
    keywords: ["إدارة المعلمين", "المعلمين", "معلم", "طلبات", "مراجعة", "انتظار", "اعتماد", "رفض", "جديد"],
  },
  {
    id: "approved",
    href: `${ADMIN_TEACHERS_ROUTE}?status=approved`,
    title: "المعلمون المعتمدون",
    description: "إدارة المعلمين · الحسابات المعتمدة",
    icon: "teachers",
    keywords: ["معتمد", "مقبول", "موافقة", "المعلمين"],
  },
  {
    id: "rejected",
    href: `${ADMIN_TEACHERS_ROUTE}?status=rejected`,
    title: "طلبات المعلمين المرفوضة",
    description: "إدارة المعلمين · الطلبات المرفوضة",
    icon: "teachers",
    keywords: ["مرفوض", "رفض", "المعلمين"],
  },
  {
    id: "all",
    href: `${ADMIN_TEACHERS_ROUTE}?status=all`,
    title: "جميع المعلمين",
    description: "إدارة المعلمين · كل الحالات",
    icon: "teachers",
    keywords: ["الكل", "كل المعلمين", "قائمة", "المعلمين"],
  },
];

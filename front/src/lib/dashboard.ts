/**
 * Role-neutral dashboard helpers shared by the admin and teacher shells — pure (no React, no network, no imports), so
 * the Node unit tests load this file directly. Nothing here knows about roles, routes or permissions: each dashboard
 * supplies its own navigation, titles and search destinations, and the route guards stay the only access decision.
 */

export const DASHBOARD_COPY = {
  navSection: "القائمة الرئيسية",
  skipToContent: "انتقل إلى المحتوى",
  collapse: "إخفاء القائمة الجانبية",
  expand: "إظهار القائمة الجانبية",
  openDrawer: "فتح القائمة",
  closeDrawer: "إغلاق القائمة",
  logout: "تسجيل الخروج",
  loggingOut: "جارٍ تسجيل الخروج…",
  dismiss: "إغلاق الرسالة",
  signedInAs: "مسجّل الدخول باسم",
  search: {
    open: "فتح البحث",
    close: "إغلاق البحث",
    resultsLabel: "نتائج البحث",
    count: (n: number) => (n === 0 ? "لا توجد نتائج" : n === 1 ? "نتيجة واحدة" : n === 2 ? "نتيجتان" : `${n} نتائج`),
  },
} as const;

// ----------------------------------------------------------------- navigation search

export interface SearchEntry {
  id: string;
  href: string;
  title: string;
  description: string;
  /** Extra words that should find this page (synonyms, singular/plural). */
  keywords: readonly string[];
}

const DIACRITICS = /[ً-ْٰـ]/g; // harakat, dagger alef, tatweel

/** Folds the spelling variants people actually type: hamza forms of alef, taa marbuta, alef maqsura, «ال». */
export function normalizeArabic(raw: string): string {
  return raw
    .toLowerCase()
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (word.length > 3 && word.startsWith("ال") ? word.slice(2) : word))
    .join(" ");
}

/**
 * Entries whose title, description or keywords contain every word of the query (in any order), best first. An empty
 * query returns every entry, so the list doubles as a quick way to jump between pages.
 */
export function searchIn<T extends SearchEntry>(entries: readonly T[], query: string): T[] {
  const words = normalizeArabic(query).split(" ").filter(Boolean);
  if (words.length === 0) return [...entries];

  return entries
    .map((entry, order) => {
      const title = normalizeArabic(entry.title);
      const haystack = normalizeArabic([entry.title, entry.description, ...entry.keywords].join(" "));
      if (!words.every((word) => haystack.includes(word))) return null;
      const score = words.reduce((sum, word) => sum + (title.includes(word) ? 2 : 1) + (title.startsWith(word) ? 1 : 0), 0);
      return { entry, score, order };
    })
    .filter((hit): hit is { entry: T; score: number; order: number } => hit !== null)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((hit) => hit.entry);
}

/** Next/previous option index for the arrow keys, wrapping around; -1 when there is nothing to select. */
export function moveActive(current: number, count: number, direction: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return direction === 1 ? 0 : count - 1;
  return (current + direction + count) % count;
}

// ----------------------------------------------------------------- paths

/** Path without query, hash or trailing slash. */
export function pathOnly(raw: string): string {
  const path = (raw.split(/[?#]/, 1)[0] ?? "").replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/** The path is the prefix itself or one of its sub-paths (`/a/b` is within `/a`, `/ab` is not). */
export const isWithin = (pathname: string, prefix: string): boolean => {
  const path = pathOnly(pathname);
  return path === prefix || path.startsWith(`${prefix}/`);
};

// ----------------------------------------------------------------- account

/** One letter for an Arabic name (joined Arabic initials read badly); two capitals otherwise. Never empty. */
export function initialsOf(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (!first) return "؟";
  if (/\p{Script=Arabic}/u.test(first)) return Array.from(first)[0]!;
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]!.toUpperCase())
    .join("");
}

// ----------------------------------------------------------------- sidebar preference

/**
 * The collapsed/expanded choice is a pure UI preference kept in localStorage, under one key per dashboard. Nothing
 * about the user, the session or permissions is ever stored there.
 */
export type SidebarMode = "expanded" | "collapsed";

/** Anything but the exact stored word means the default (expanded). */
export const parseSidebarMode = (raw: string | null | undefined): SidebarMode => (raw === "collapsed" ? "collapsed" : "expanded");

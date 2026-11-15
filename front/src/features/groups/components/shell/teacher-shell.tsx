"use client";

import { usePathname } from "next/navigation";
import { FolderKanban, LayoutDashboard, PlusCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { DashboardConfig } from "@/components/dashboard/types";

import {
  TEACHER_HOME_ROUTE,
  TEACHER_NAV_ITEMS,
  TEACHER_SEARCH_DESTINATIONS,
  TEACHER_SHELL_COPY as S,
  TEACHER_SIDEBAR_STORAGE_KEY,
  isTeacherNavActive,
  teacherPageTitle,
  usesTeacherShell,
  type TeacherNavIcon,
} from "../../teacher-shell";

const ICONS: Record<TeacherNavIcon, LucideIcon> = { dashboard: LayoutDashboard, groups: FolderKanban, create: PlusCircle };

/** The teacher dashboard's content for the shared shell: its own pages, titles, search scope and role label. */
const TEACHER_DASHBOARD: DashboardConfig = {
  homeHref: TEACHER_HOME_ROUTE,
  brandSubtitle: S.brandSubtitle,
  navLabel: S.navLabel,
  drawerLabel: S.drawerLabel,
  roleLabel: S.role,
  storageKey: TEACHER_SIDEBAR_STORAGE_KEY,
  nav: TEACHER_NAV_ITEMS.map((item) => ({ id: item.id, href: item.href, label: item.label, icon: ICONS[item.icon] })),
  isActive: (href, pathname) => isTeacherNavActive({ href }, pathname),
  pageTitle: teacherPageTitle,
  search: { ...S.search, entries: TEACHER_SEARCH_DESTINATIONS.map((entry) => ({ ...entry, icon: ICONS[entry.icon] })) },
};

/**
 * The teacher area's frame, rendered inside the `/teacher` route guard: the guard has already decided that this is an
 * approved teacher (or, on the pending screen, a pending one). The pending-approval screen keeps the public page frame;
 * every other teacher page gets the dashboard shell. The API authorises and scopes every request again (own groups only).
 */
export function TeacherFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (!usesTeacherShell(pathname)) return <>{children}</>;
  return <DashboardShell config={TEACHER_DASHBOARD}>{children}</DashboardShell>;
}

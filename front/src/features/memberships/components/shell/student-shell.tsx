"use client";

import { FolderKanban, KeyRound, LayoutDashboard, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { DashboardConfig } from "@/components/dashboard/types";

import {
  STUDENT_HOME_ROUTE,
  STUDENT_NAV_ITEMS,
  STUDENT_SHELL_COPY as S,
  STUDENT_SIDEBAR_STORAGE_KEY,
  isStudentNavActive,
  studentPageTitle,
  type StudentNavIcon,
} from "../../student-shell";

const ICONS: Record<StudentNavIcon, LucideIcon> = { dashboard: LayoutDashboard, groups: FolderKanban, join: KeyRound };

/** The student dashboard's content for the shared shell: its own pages, titles and role label (student-shell.ts explains why it has no header search). */
const STUDENT_DASHBOARD: DashboardConfig = {
  homeHref: STUDENT_HOME_ROUTE,
  brandSubtitle: S.brandSubtitle,
  navLabel: S.navLabel,
  drawerLabel: S.drawerLabel,
  roleLabel: S.role,
  storageKey: STUDENT_SIDEBAR_STORAGE_KEY,
  nav: STUDENT_NAV_ITEMS.map((item) => ({ id: item.id, href: item.href, label: item.label, icon: ICONS[item.icon] })),
  isActive: (href, pathname) => isStudentNavActive({ href }, pathname),
  pageTitle: studentPageTitle,
};

/**
 * The student area's frame, rendered inside the `/student` route guard: the guard has already decided that this is an
 * approved student. Every student page gets the dashboard shell; the API authorises and scopes every request again
 * (own memberships only, approved membership of that exact group for content).
 */
export function StudentFrame({ children }: { children: ReactNode }) {
  return <DashboardShell config={STUDENT_DASHBOARD}>{children}</DashboardShell>;
}

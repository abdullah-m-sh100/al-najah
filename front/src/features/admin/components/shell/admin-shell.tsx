"use client";

import { LayoutDashboard, Users, UsersRound, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import type { DashboardConfig } from "@/components/dashboard/types";

import {
  ADMIN_HOME_ROUTE,
  ADMIN_NAV_ITEMS,
  ADMIN_SHELL_COPY as S,
  SEARCH_DESTINATIONS,
  SIDEBAR_STORAGE_KEY,
  adminPageTitle,
  isNavActive,
  type AdminNavIcon,
} from "../../shell";

const ICONS: Record<AdminNavIcon, LucideIcon> = { dashboard: LayoutDashboard, teachers: Users, students: UsersRound };

/** The admin dashboard's content for the shared shell: its own pages, titles, search scope and role label. */
const ADMIN_DASHBOARD: DashboardConfig = {
  homeHref: ADMIN_HOME_ROUTE,
  brandSubtitle: S.brandSubtitle,
  navLabel: S.navLabel,
  drawerLabel: S.drawerLabel,
  roleLabel: S.role,
  storageKey: SIDEBAR_STORAGE_KEY,
  nav: ADMIN_NAV_ITEMS.map((item) => ({ id: item.id, href: item.href, label: item.label, icon: ICONS[item.icon] })),
  isActive: (href, pathname) => isNavActive({ href }, pathname),
  pageTitle: adminPageTitle,
  search: { ...S.search, entries: SEARCH_DESTINATIONS.map((entry) => ({ ...entry, icon: ICONS[entry.icon] })) },
};

/**
 * The admin layout. Rendered inside the `/admin` route guard, so only a signed-in, approved admin ever sees it; the
 * API authorises every request again.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  return <DashboardShell config={ADMIN_DASHBOARD}>{children}</DashboardShell>;
}

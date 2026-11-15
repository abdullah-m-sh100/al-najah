import type { LucideIcon } from "lucide-react";

import type { SearchEntry } from "@/lib/dashboard";

export interface DashboardNavItem {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface DashboardSearchEntry extends SearchEntry {
  icon: LucideIcon;
}

/**
 * Everything that differs between the admin and the teacher dashboards. Presentation only: who may see a dashboard is
 * decided by the route guards (and, finally, by the API), never by this object.
 */
export interface DashboardConfig {
  homeHref: string;
  brandSubtitle: string;
  navLabel: string;
  drawerLabel: string;
  roleLabel: string;
  /** localStorage key of the collapsed/expanded UI preference (one per dashboard). */
  storageKey: string;
  nav: readonly DashboardNavItem[];
  isActive: (href: string, pathname: string) => boolean;
  pageTitle: (pathname: string) => string;
  /** Omitted when a dashboard has nothing worth searching (the student area): no search field is rendered at all. */
  search?: {
    label: string;
    placeholder: string;
    empty: string;
    emptyHint: string;
    scopeNote: string;
    entries: readonly DashboardSearchEntry[];
  };
}

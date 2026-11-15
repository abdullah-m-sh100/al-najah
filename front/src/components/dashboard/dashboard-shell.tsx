"use client";

import { useCallback, useState, type ReactNode } from "react";

import { DASHBOARD_COPY as S, parseSidebarMode, type SidebarMode } from "@/lib/dashboard";

import { DashboardDrawer } from "./dashboard-drawer";
import { DashboardHeader } from "./dashboard-header";
import { DashboardSidebar } from "./dashboard-sidebar";
import type { DashboardConfig } from "./types";

function readMode(key: string): SidebarMode {
  if (typeof window === "undefined") return "expanded";
  try {
    return parseSidebarMode(window.localStorage.getItem(key));
  } catch {
    return "expanded"; // storage blocked: the default works without it
  }
}

/**
 * The dashboard layout shared by the admin and teacher areas: a right-hand sidebar (expanded or icon-only from `lg`, a
 * modal drawer below), a sticky header and the page. It is always rendered INSIDE the area's route guard; it decides
 * nothing about access. The collapsed state is a UI preference only (localStorage, one key per dashboard).
 *
 * Collapsing changes one CSS variable: the sidebar's width and the content's inline-start padding both follow it, so
 * the content really gains the space (nothing is overlaid) and the page itself does not re-render.
 */
export function DashboardShell({ config, children }: { config: DashboardConfig; children: ReactNode }) {
  const { storageKey } = config;
  const [mode, setMode] = useState<SidebarMode>(() => readMode(storageKey));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const collapsed = mode === "collapsed";

  const toggleSidebar = useCallback(() => {
    setMode((current) => {
      const next: SidebarMode = current === "collapsed" ? "expanded" : "collapsed";
      try {
        window.localStorage.setItem(storageKey, next);
      } catch {
        // not persisted; the choice still applies to this visit
      }
      return next;
    });
  }, [storageKey]);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  return (
    <div className="dashboard-shell min-h-dvh bg-background" data-sidebar={mode}>
      <a
        href="#dashboard-main"
        className="sr-only z-50 rounded-control bg-primary px-4 py-2 font-bold text-white focus:not-sr-only focus:fixed focus:top-3 focus:inset-s-3"
      >
        {S.skipToContent}
      </a>

      <div
        id="dashboard-sidebar"
        className="fixed inset-y-0 inset-s-0 z-40 hidden w-(--dashboard-sidebar-w) shadow-[0_0_0_1px_rgb(15_23_42/0.04)] transition-[width] duration-200 ease-out lg:flex"
      >
        <DashboardSidebar config={config} collapsed={collapsed} />
      </div>

      <div className="flex min-h-dvh min-w-0 flex-col transition-[padding] duration-200 ease-out lg:ps-(--dashboard-sidebar-w)">
        <DashboardHeader config={config} collapsed={collapsed} onToggleSidebar={toggleSidebar} onOpenDrawer={openDrawer} />
        <main id="dashboard-main" tabIndex={-1} className="flex-1 px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      <DashboardDrawer config={config} open={drawerOpen} onClose={closeDrawer} />
    </div>
  );
}

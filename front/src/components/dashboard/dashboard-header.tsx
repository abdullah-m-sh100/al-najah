"use client";

import { usePathname } from "next/navigation";
import { Menu, PanelRightClose, PanelRightOpen, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DASHBOARD_COPY as S } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

import { DashboardIdentity } from "./dashboard-identity";
import { DashboardSearch } from "./dashboard-search";
import { NotificationsPopover } from "@/features/notifications/components/notifications-popover";
import type { DashboardConfig } from "./types";

const iconButton =
  "size-11 shrink-0 cursor-pointer items-center justify-center rounded-control text-muted transition-colors hover:bg-background hover:text-foreground";

/**
 * Dashboard header. RTL order: (right) sidebar toggle + page title · (centre) search · (left) signed-in identity.
 * From `lg` the toggle collapses/expands the sidebar; below it, it opens the drawer. Below `md` the search becomes a
 * button that opens a small panel under the header.
 */
export function DashboardHeader({
  config,
  collapsed,
  onToggleSidebar,
  onOpenDrawer,
}: {
  config: DashboardConfig;
  collapsed: boolean;
  onToggleSidebar: () => void;
  onOpenDrawer: () => void;
}) {
  const pathname = usePathname();
  const title = config.pageTitle(pathname);
  const hasSearch = config.search !== undefined;
  // Open only on the page where it was opened: any navigation closes it without an effect.
  const [searchOpenOn, setSearchOpenOn] = useState<string | null>(null);
  const searchOpen = searchOpenOn === pathname;
  const setSearchOpen = (open: boolean) => setSearchOpenOn(open ? pathname : null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // The mobile search panel also closes on a click outside it.
  useEffect(() => {
    if (!searchOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panelRef.current?.contains(target) && !searchButtonRef.current?.contains(target)) setSearchOpenOn(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [searchOpen]);

  const closeSearchPanel = (reason: "navigated" | "dismissed") => {
    setSearchOpen(false);
    if (reason === "dismissed") searchButtonRef.current?.focus();
  };

  const collapseLabel = collapsed ? S.expand : S.collapse;
  const CollapseIcon = collapsed ? PanelRightOpen : PanelRightClose;

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
      <div className="flex h-(--dashboard-header-h) items-center gap-2 px-3 sm:gap-3 sm:px-5 lg:px-8">
        {/* Right: toggle + title */}
        <div className={cn("flex min-w-0 items-center gap-1.5 sm:gap-2", hasSearch && "md:w-56 lg:w-64 lg:shrink-0")}>
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-expanded={!collapsed}
            aria-controls="dashboard-sidebar"
            aria-label={collapseLabel}
            title={collapseLabel}
            className={cn(iconButton, "hidden lg:inline-flex")}
          >
            <CollapseIcon aria-hidden="true" className="size-5" />
          </button>
          <button type="button" onClick={onOpenDrawer} aria-label={S.openDrawer} aria-haspopup="dialog" className={cn(iconButton, "inline-flex lg:hidden")}>
            <Menu aria-hidden="true" className="size-5" />
          </button>
          <p className="min-w-0 truncate text-base font-extrabold text-foreground sm:text-lg">{title}</p>
        </div>

        {/* Centre: search (inline from md) */}
        {hasSearch ? (
          <>
            <div className="hidden min-w-0 flex-1 justify-center md:flex">
              <DashboardSearch config={config} />
            </div>
            <div className="flex-1 md:hidden" />
          </>
        ) : (
          <div className="flex-1" />
        )}

        {/* Left: search button (mobile) + identity */}
        <div className={cn("flex shrink-0 items-center gap-1 sm:gap-2", hasSearch && "md:w-56 md:justify-end lg:w-64")}>
          {hasSearch && (
          <button
            ref={searchButtonRef}
            type="button"
            onClick={() => setSearchOpen(!searchOpen)}
            aria-expanded={searchOpen}
            aria-controls="dashboard-search-panel"
            aria-label={searchOpen ? S.search.close : S.search.open}
            className={cn(iconButton, "inline-flex md:hidden", searchOpen && "bg-background text-foreground")}
          >
            {searchOpen ? <X aria-hidden="true" className="size-5" /> : <Search aria-hidden="true" className="size-5" />}
          </button>
          )}
          <NotificationsPopover />
          <DashboardIdentity roleLabel={config.roleLabel} />
        </div>
      </div>

      {hasSearch && searchOpen && (
        <div id="dashboard-search-panel" ref={panelRef} className="animate-pop-in border-t border-border bg-surface px-3 py-3 sm:px-5 md:hidden">
          <DashboardSearch config={config} variant="panel" autoFocus onDone={closeSearchPanel} />
        </div>
      )}
    </header>
  );
}

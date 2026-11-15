"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GraduationCap, Loader2, LogOut } from "lucide-react";

import { useLogout } from "@/features/auth/components/logout-button";
import { SITE } from "@/lib/constants";
import { DASHBOARD_COPY as S } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

import { DashboardIdentity } from "./dashboard-identity";
import type { DashboardConfig } from "./types";

/** Shown next to an icon-only item; the item keeps its real text name for assistive technology. */
function Tooltip({ label }: { label: string }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-s-full top-1/2 z-50 ms-3 -translate-y-1/2 rounded-lg bg-foreground px-2.5 py-1 text-sm font-semibold whitespace-nowrap text-white opacity-0 shadow-elevated transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
    >
      {label}
    </span>
  );
}

const itemBase =
  "relative flex min-h-11 w-full items-center gap-3 overflow-hidden rounded-control px-3 text-[0.95rem] font-semibold whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

/**
 * Sidebar content: brand, the dashboard's real pages, and logout pinned to the very bottom. Used by the desktop rail
 * (expanded or icon-only) and by the mobile drawer (always expanded, with the signed-in identity above logout).
 * Logout is the existing flow ({@link useLogout}: `POST /auth/logout`, then signed out locally).
 */
export function DashboardSidebar({
  config,
  collapsed,
  onNavigate,
  showAccount = false,
}: {
  config: DashboardConfig;
  collapsed: boolean;
  onNavigate?: () => void;
  showAccount?: boolean;
}) {
  const pathname = usePathname();
  const { busy, errorMessage, run, clearError } = useLogout();
  const label = (text: string) => <span className={cn("min-w-0 truncate", collapsed && "sr-only")}>{text}</span>;

  return (
    <div className="flex h-full w-full flex-col bg-linear-to-b from-primary-deep to-primary text-white">
      {/* Brand — same height as the header so the two lines meet. */}
      <div className={cn("flex h-(--dashboard-header-h) shrink-0 items-center border-b border-white/10", collapsed ? "justify-center px-2" : "px-4")}>
        <Link
          href={config.homeHref}
          onClick={onNavigate}
          className="group relative flex min-w-0 items-center gap-3 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-linear-to-br from-secondary to-accent shadow-cta">
            <GraduationCap className="size-5" />
          </span>
          <span className={cn("min-w-0 leading-tight", collapsed && "sr-only")}>
            <span className="block truncate text-lg font-extrabold">{SITE.name}</span>
            <span className="block truncate text-xs font-semibold text-white/65">{config.brandSubtitle}</span>
          </span>
          {collapsed && <Tooltip label={SITE.name} />}
        </Link>
      </div>

      <nav aria-label={config.navLabel} className="flex-1 px-3 py-5">
        <p className={cn("px-3 pb-2 text-xs font-bold text-white/60", collapsed && "sr-only")}>{S.navSection}</p>
        <ul className="space-y-1">
          {config.nav.map((item) => {
            const Icon = item.icon;
            const active = config.isActive(item.href, pathname);
            return (
              <li key={item.id} className="group relative">
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    itemBase,
                    collapsed && "justify-center px-0",
                    active ? "bg-white/12 text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]" : "text-white/75 hover:bg-white/8 hover:text-white",
                  )}
                >
                  {/* Active marker on the inline-start edge: a short blue→teal bar (plus the filled row and aria-current). */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-y-2 inset-s-0 w-1 rounded-full bg-linear-to-b from-secondary to-accent transition-opacity",
                      active ? "opacity-100" : "opacity-0",
                    )}
                  />
                  <Icon aria-hidden="true" className={cn("size-5 shrink-0", active ? "text-white" : "text-white/70 group-hover:text-white")} />
                  {label(item.label)}
                </Link>
                {collapsed && <Tooltip label={item.label} />}
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Logout: always the very last control of the sidebar (expanded, collapsed and in the drawer). */}
      <div className="relative shrink-0 border-t border-white/10 px-3 py-4">
        {/* In the drawer the header has no room for the name: show who is signed in right above logout. */}
        {showAccount && <DashboardIdentity roleLabel={config.roleLabel} placement="drawer" />}
        <div className="group relative">
          <button
            type="button"
            onClick={() => void run()}
            disabled={busy}
            aria-busy={busy || undefined}
            className={cn(
              itemBase,
              "cursor-pointer text-white/80 hover:bg-white/8 hover:text-white disabled:cursor-wait disabled:opacity-70",
              collapsed && "justify-center px-0",
            )}
          >
            {busy ? <Loader2 aria-hidden="true" className="size-5 shrink-0 animate-spin" /> : <LogOut aria-hidden="true" className="size-5 shrink-0 -scale-x-100" />}
            {label(busy ? S.loggingOut : S.logout)}
          </button>
          {collapsed && <Tooltip label={busy ? S.loggingOut : S.logout} />}
        </div>
        {errorMessage && (
          <div
            role="alert"
            className={cn(
              "mt-3 rounded-control border border-red-200 bg-danger-soft p-3 text-sm leading-6 text-danger shadow-elevated",
              // Icon-only rail: the message opens beside the sidebar, over the content, instead of inside 76px.
              collapsed && "absolute bottom-3 inset-s-full z-50 mt-0 ms-3 w-72",
            )}
          >
            <p>{errorMessage}</p>
            <button type="button" onClick={clearError} className="mt-1 cursor-pointer font-bold underline underline-offset-4">
              {S.dismiss}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

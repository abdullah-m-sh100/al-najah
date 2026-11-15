"use client";

import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";

import { DASHBOARD_COPY as S } from "@/lib/dashboard";

import { DashboardSidebar } from "./dashboard-sidebar";
import type { DashboardConfig } from "./types";

/**
 * The sidebar as a modal drawer below `lg`. A native `<dialog>` opened with `showModal()`: the browser traps focus,
 * makes the page behind it inert and handles Escape; focus returns to the menu button when it closes. A click on the
 * backdrop, choosing a page, a route change or growing to desktop also close it. Logout stays at its bottom.
 */
export function DashboardDrawer({ config, open, onClose }: { config: DashboardConfig; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  // Navigation closes it.
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current !== pathname) {
      lastPath.current = pathname;
      onClose();
    }
  }, [pathname, onClose]);

  // The drawer only exists below lg.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    const onChange = () => {
      if (desktop.matches) onClose();
    };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-label={config.drawerLabel}
      className="dashboard-drawer lg:hidden"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click on the backdrop targets the <dialog> itself (its content fills the panel).
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative h-full shadow-elevated">
        <button
          type="button"
          onClick={onClose}
          aria-label={S.closeDrawer}
          autoFocus
          className="absolute top-3 inset-e-3 z-10 inline-flex size-10 cursor-pointer items-center justify-center rounded-control text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
        <DashboardSidebar config={config} collapsed={false} onNavigate={onClose} showAccount />
      </div>
    </dialog>
  );
}

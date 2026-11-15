"use client";

import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { AuthNav } from "@/features/auth/components/auth-nav";
import { useAuth } from "@/features/auth/components/auth-provider";
import { normalizePathname } from "@/features/auth/navigation";
import { LANDING_COPY, LANDING_ROUTES, NAV_SECTIONS } from "@/features/landing/content";
import { cn } from "@/lib/utils";

const MENU_ID = "site-menu";
const N = LANDING_COPY.nav;

/**
 * The section that is currently under the middle of the viewport (scrollspy), or `null` near the top of the page.
 * IntersectionObserver works in every browser; the native `:target-current` is not used so the two can never
 * highlight different links.
 */
function useActiveSection(ids: readonly string[]): string | null {
  const [active, setActive] = useState<string | null>(null);
  const key = ids.join(",");

  useEffect(() => {
    if (key === "") return;
    const elements = key
      .split(",")
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        // The first section in page order that crosses the middle band.
        setActive(elements.find((el) => visible.has(el.id))?.id ?? null);
      },
      { rootMargin: "-45% 0px -50% 0px", threshold: 0 },
    );
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [key]);

  return key === "" ? null : active;
}

const linkClasses =
  "relative inline-flex min-h-10 items-center rounded-control px-3 text-[0.95rem] font-semibold text-muted transition-colors hover:bg-light-blue/60 hover:text-primary " +
  "after:pointer-events-none after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:scale-x-50 after:rounded-full after:bg-gradient-brand after:opacity-0 after:transition";

/**
 * Header navigation. On the landing page it adds the in-page section links (inline from `lg`, in the menu below
 * it). The collapsed menu is a native `popover`: it closes on Escape, on an outside click and when a link inside it
 * is followed, and focus returns to the toggle. Below `sm` the account actions move into the menu too.
 */
export function SiteNav() {
  const pathname = usePathname();
  const isHome = normalizePathname(pathname) === LANDING_ROUTES.home;
  const { state } = useAuth();
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const active = useActiveSection(isHome ? NAV_SECTIONS.map((s) => s.id) : []);

  // Mirror the popover's state for the toggle icon; the browser already exposes it as "expanded" to AT.
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const onToggle = (event: Event) => setOpen((event as ToggleEvent).newState === "open");
    menu.addEventListener("toggle", onToggle);
    return () => menu.removeEventListener("toggle", onToggle);
  }, []);

  // Close on navigation and when the viewport grows past the collapsed layout.
  useEffect(() => {
    menuRef.current?.hidePopover();
  }, [pathname, state.status]);

  const collapseUntil = isHome ? "(min-width: 64rem)" : "(min-width: 40rem)";
  useEffect(() => {
    const query = window.matchMedia(collapseUntil);
    const onChange = () => {
      if (query.matches) menuRef.current?.hidePopover();
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [collapseUntil]);

  const closeOnLink = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("a")) menuRef.current?.hidePopover();
  };

  const collapsedOnly = isHome ? "lg:hidden" : "sm:hidden";

  return (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2 lg:justify-between">
      {isHome && (
        <nav aria-label={N.label} className="section-nav hidden lg:block">
          <ul className="flex items-center gap-1">
            <li>
              <a href="#top" aria-current="page" data-at-top={active === null || undefined} className={cn(linkClasses, "data-[at-top]:font-bold data-[at-top]:text-primary data-[at-top]:after:scale-x-100 data-[at-top]:after:opacity-100")}>
                {N.home}
              </a>
            </li>
            {NAV_SECTIONS.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} aria-current={active === section.id ? "true" : undefined} className={linkClasses}>
                  {section.nav}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <div className="flex items-center gap-2">
        <div className="hidden sm:block">
          <AuthNav />
        </div>
        <button
          type="button"
          popoverTarget={MENU_ID}
          aria-controls={MENU_ID}
          className={cn(
            "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-3.5 text-sm font-bold text-primary shadow-soft transition-colors hover:border-primary/30 hover:bg-light-blue/60",
            collapsedOnly,
          )}
        >
          {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
          <span>{open ? N.closeMenu : N.menu}</span>
        </button>
      </div>

      <div id={MENU_ID} ref={menuRef} popover="auto" className={cn("site-menu", collapsedOnly)} onClick={closeOnLink}>
        {isHome && (
          <nav aria-label={N.label}>
            <p className="px-3 pb-1 text-sm font-semibold text-subtle">{N.menuTitle}</p>
            <ul className="grid gap-0.5">
              {[{ id: "top", nav: N.home }, ...NAV_SECTIONS].map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    aria-current={(section.id === "top" ? active === null : active === section.id) ? "true" : undefined}
                    className="flex min-h-11 items-center rounded-control px-3 font-semibold text-foreground hover:bg-light-blue/60 hover:text-primary aria-[current=true]:bg-light-blue aria-[current=true]:font-bold aria-[current=true]:text-primary"
                  >
                    {section.nav}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className={cn("sm:hidden", isHome && "mt-3 border-t border-border pt-3")}>
          <p className="px-1 pb-2 text-sm font-semibold text-subtle">{N.account}</p>
          <AuthNav placement="menu" />
        </div>
      </div>
    </div>
  );
}

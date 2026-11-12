"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Container } from "@/components/layout";
import { cn } from "@/lib/utils";
import { ROUTES } from "@/features/auth/navigation";

import { ADMIN_COPY } from "../copy";
import { TEACHERS_ROUTE } from "../teachers";

const LINKS = [
  { href: ROUTES.admin, label: ADMIN_COPY.nav.home, active: (path: string) => path === ROUTES.admin },
  { href: TEACHERS_ROUTE, label: ADMIN_COPY.nav.teachers, active: (path: string) => path === TEACHERS_ROUTE || path.startsWith(`${TEACHERS_ROUTE}/`) },
] as const;

/**
 * The admin area's navigation. It is rendered inside the `/admin` route guard, so only a signed-in admin ever sees it;
 * the API authorises every admin request again (it is not a security boundary).
 */
export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label={ADMIN_COPY.nav.label} className="border-b border-border bg-surface">
      <Container className="flex gap-1 overflow-x-auto py-2">
        {LINKS.map((link) => {
          const current = link.active(pathname);
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center whitespace-nowrap rounded-control px-4 text-sm font-semibold transition-colors",
                current ? "bg-light-blue text-primary" : "text-muted hover:bg-light-blue hover:text-primary",
              )}
            >
              {link.label}
            </Link>
          );
        })}
      </Container>
    </nav>
  );
}

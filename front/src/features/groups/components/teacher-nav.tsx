"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Container } from "@/components/layout";
import { useAuth } from "@/features/auth/components/auth-provider";
import { ROUTES } from "@/features/auth/navigation";
import { cn } from "@/lib/utils";

import { GROUPS_COPY } from "../copy";
import { GROUP_ROUTES } from "../groups";

const LINKS = [
  { href: ROUTES.teacherHome, label: GROUPS_COPY.nav.home, active: (path: string) => path === ROUTES.teacherHome },
  { href: GROUP_ROUTES.list, label: GROUPS_COPY.nav.groups, active: (path: string) => path === GROUP_ROUTES.list || path.startsWith(`${GROUP_ROUTES.list}/`) },
] as const;

/**
 * The approved teacher's navigation. Rendered inside the `/teacher` route guard and only for an APPROVED teacher (a
 * pending teacher only ever sees the pending screen). It is not a security boundary: the API authorises every call.
 */
export function TeacherNav() {
  const pathname = usePathname();
  const { state } = useAuth();
  if (state.status !== "authenticated" || state.user.role !== "teacher" || state.user.status !== "approved") return null;

  return (
    <nav aria-label={GROUPS_COPY.nav.label} className="border-b border-border bg-surface">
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

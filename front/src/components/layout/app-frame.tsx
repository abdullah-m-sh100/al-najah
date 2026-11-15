"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { usesTeacherShell } from "@/features/groups/teacher-shell";
import { usesStudentShell } from "@/features/memberships/student-shell";

const isAdminArea = (pathname: string): boolean => pathname === "/admin" || pathname.startsWith("/admin/");

/** The admin, teacher and student dashboards bring their own shell (sidebar, header and `<main>`). */
export const usesDashboardShell = (pathname: string): boolean => isAdminArea(pathname) || usesTeacherShell(pathname) || usesStudentShell(pathname);

/**
 * The page frame. Public and other role pages get the site header, a `<main>` and the site footer. The dashboards bring
 * their own shell, so they get none of them: no doubled header and no nested `<main>`. The teacher's pending-approval
 * screen is not a dashboard and keeps the public frame. The header and footer stay Server Components; they are only
 * passed through here.
 */
export function AppFrame({ header, footer, children }: { header: ReactNode; footer: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  if (usesDashboardShell(pathname)) return <>{children}</>;
  return (
    <>
      {header}
      <main className="flex-1">{children}</main>
      {footer}
    </>
  );
}

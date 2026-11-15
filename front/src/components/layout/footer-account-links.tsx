"use client";

import Link from "next/link";

import { useAuth } from "@/features/auth/components/auth-provider";
import { LANDING_COPY, LANDING_ROUTES } from "@/features/landing/content";

const F = LANDING_COPY.footer;

/** Login and registration links for visitors only; a signed-in user would just be redirected away from them. */
export function FooterAccountLinks({ title, linkClass }: { title: string; linkClass: string }) {
  const { state } = useAuth();
  if (state.status === "authenticated") return null;

  return (
    <div>
      <h2 className="text-sm font-bold text-foreground">{title}</h2>
      <ul className="mt-3 space-y-1">
        <li>
          <Link href={LANDING_ROUTES.login} className={linkClass}>
            {F.login}
          </Link>
        </li>
        <li>
          <Link href={LANDING_ROUTES.registerTeacher} className={linkClass}>
            {F.registerTeacher}
          </Link>
        </li>
        <li>
          <Link href={LANDING_ROUTES.registerStudent} className={linkClass}>
            {F.registerStudent}
          </Link>
        </li>
      </ul>
    </div>
  );
}

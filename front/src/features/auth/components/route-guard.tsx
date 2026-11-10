"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { Spinner } from "@/components/ui";

import { afterLogin, decideAccess, requirementFor } from "../navigation";
import { COPY } from "../copy";
import { useAuth } from "./auth-provider";

/**
 * Client-side route guards (contract §7.4). They decide what to *show*; they grant nothing. Every protected
 * request is authorised again by the API (§5.2), so bypassing a guard in the browser only shows an empty page.
 */

export function PageSpinner({ label }: { label: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <Spinner size="lg" label={label} />
    </div>
  );
}

function AccessGate({ children, next }: { children: ReactNode; next?: string | null }) {
  const { state } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const decision = decideAccess(state, pathname);

  // A signed-in visitor of a guest page (login, registration) goes to `next` if it is allowed, else home.
  let target: string | null = null;
  if (decision.action === "redirect") {
    const isGuestPage = requirementFor(pathname)?.kind === "guest";
    target = isGuestPage && state.status === "authenticated" ? afterLogin(state.user, next) : decision.to;
  }

  useEffect(() => {
    if (target !== null) router.replace(target);
  }, [target, router]);

  if (decision.action === "render") return <>{children}</>;
  // `wait`: the first GET /auth/me has not answered. Nothing role-specific is rendered meanwhile (§7.7).
  return <PageSpinner label={decision.action === "wait" ? COPY.common.loadingPage : COPY.common.redirecting} />;
}

/** Wrap the layout of a protected area (`/teacher`, `/admin`, `/student`). The path decides the requirement. */
export function RouteGuard({ children }: { children: ReactNode }) {
  return <AccessGate>{children}</AccessGate>;
}

/** Wrap a page only guests should see (login, registration). `next` is the sanitised-on-use `?next=` value. */
export function GuestOnly({ children, next }: { children: ReactNode; next?: string | null }) {
  return <AccessGate next={next}>{children}</AccessGate>;
}

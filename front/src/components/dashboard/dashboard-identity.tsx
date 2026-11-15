"use client";

import { useAuth } from "@/features/auth/components/auth-provider";
import { DASHBOARD_COPY, initialsOf } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

function Avatar({ name, tone = "light" }: { name: string; tone?: "light" | "dark" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-gradient-brand text-base font-bold text-white",
        tone === "light" ? "ring-2 ring-white" : "ring-2 ring-white/20",
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * Who is signed in, from the session the AuthProvider already holds (no extra request). Deliberately NOT a button:
 * there is no profile or settings page and logout lives only at the bottom of the sidebar, so a dropdown would have
 * been a control without a purpose. `header`: in the top bar (name and role from `sm`; on phones the name stays in the
 * accessibility tree and is shown in the drawer). `drawer`: inside the mobile drawer, above logout.
 */
export function DashboardIdentity({ roleLabel, placement = "header" }: { roleLabel: string; placement?: "header" | "drawer" }) {
  const { state } = useAuth();
  if (state.status !== "authenticated") return null;
  const name = state.user.fullName;

  if (placement === "drawer") {
    return (
      <div className="mb-3 flex items-center gap-3 rounded-control bg-white/8 px-3 py-2.5">
        <Avatar name={name} tone="dark" />
        <p className="min-w-0 leading-tight">
          <span className="sr-only">{DASHBOARD_COPY.signedInAs} </span>
          <span className="block truncate font-bold text-white">{name}</span>
          <span className="block text-xs font-semibold text-white/65">{roleLabel}</span>
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-11 items-center gap-2.5" data-dashboard-account>
      <Avatar name={name} />
      <p className="min-w-0 leading-tight">
        <span className="sr-only">{DASHBOARD_COPY.signedInAs} </span>
        <span className="block max-w-[10rem] truncate text-sm font-bold text-foreground max-sm:sr-only">{name}</span>
        <span className="block text-xs font-semibold text-subtle max-sm:sr-only">{roleLabel}</span>
      </p>
    </div>
  );
}

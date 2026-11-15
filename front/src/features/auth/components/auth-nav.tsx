"use client";

import { ButtonLink } from "@/components/ui";
import { cn } from "@/lib/utils";

import { COPY } from "../copy";
import { STUDENT_COPY } from "../student-copy";
import { homeOrLanding, ROUTES } from "../navigation";
import { useAuth } from "./auth-provider";
import { LogoutButton } from "./logout-button";

/**
 * The account area of the site header: login/registration links, or the user's name and logout.
 *
 * `bar` is the inline header row; `menu` is the stacked version inside the collapsed (mobile) navigation, with
 * full-width targets of at least 44 px. Student registration is offered only in the menu: it is a gated, adults-only
 * flow (the page itself asks the server whether it is open), so it is not promoted next to the teacher action.
 */
export function AuthNav({ placement = "bar" }: { placement?: "bar" | "menu" }) {
  const { state } = useAuth();
  const menu = placement === "menu";

  if (state.status === "loading") {
    // Reserve the space so the header does not jump when the first answer arrives.
    return <span aria-hidden="true" className={cn("block", menu ? "h-24" : "h-9 w-24")} />;
  }

  if (state.status === "authenticated") {
    return (
      <nav aria-label={COPY.nav.accountLabel} className={cn("flex gap-2", menu ? "flex-col" : "items-center")}>
        <ButtonLink
          href={homeOrLanding(state.user)}
          variant="ghost"
          size={menu ? "md" : "sm"}
          className={cn("truncate", menu ? "min-h-11 w-full justify-start" : "max-w-[10rem]")}
        >
          {state.user.fullName}
        </ButtonLink>
        <LogoutButton size={menu ? "md" : "sm"} />
      </nav>
    );
  }

  if (menu) {
    return (
      <nav aria-label={COPY.nav.accountLabel} className="grid gap-2">
        <ButtonLink href={ROUTES.registerTeacher} className="min-h-11 w-full bg-gradient-brand">
          {COPY.nav.registerTeacher}
        </ButtonLink>
        <ButtonLink href={ROUTES.login} variant="outline" className="min-h-11 w-full">
          {COPY.nav.login}
        </ButtonLink>
        <ButtonLink href={ROUTES.registerStudent} variant="ghost" size="sm" className="min-h-11 w-full text-muted">
          {STUDENT_COPY.nav.register}
        </ButtonLink>
      </nav>
    );
  }

  return (
    <nav aria-label={COPY.nav.accountLabel} className="flex items-center gap-1 sm:gap-2">
      <ButtonLink href={ROUTES.login} variant="ghost" size="sm">
        {COPY.nav.login}
      </ButtonLink>
      <ButtonLink href={ROUTES.registerTeacher} size="sm" className="bg-gradient-brand shadow-cta hover:brightness-110">
        {COPY.nav.registerTeacher}
      </ButtonLink>
    </nav>
  );
}

"use client";

import { ButtonLink } from "@/components/ui";

import { COPY } from "../copy";
import { STUDENT_COPY } from "../student-copy";
import { homeOrLanding, ROUTES } from "../navigation";
import { useAuth } from "./auth-provider";
import { LogoutButton } from "./logout-button";

/** The account area of the site header: login/registration links, or the user's name and logout. */
export function AuthNav() {
  const { state } = useAuth();

  if (state.status === "loading") {
    // Reserve the space so the header does not jump when the first answer arrives.
    return <span aria-hidden="true" className="block h-9 w-24" />;
  }

  if (state.status === "authenticated") {
    return (
      <nav aria-label={COPY.nav.accountLabel} className="flex items-center gap-2">
        <ButtonLink href={homeOrLanding(state.user)} variant="ghost" size="sm" className="max-w-[10rem] truncate">
          {state.user.fullName}
        </ButtonLink>
        <LogoutButton size="sm" />
      </nav>
    );
  }

  return (
    <nav aria-label={COPY.nav.accountLabel} className="flex items-center gap-1 sm:gap-2">
      <ButtonLink href={ROUTES.login} variant="ghost" size="sm">
        {COPY.nav.login}
      </ButtonLink>
      <ButtonLink href={ROUTES.registerStudent} variant="outline" size="sm" className="hidden sm:inline-flex">
        {STUDENT_COPY.nav.register}
      </ButtonLink>
      <ButtonLink href={ROUTES.registerTeacher} size="sm">
        {COPY.nav.registerTeacher}
      </ButtonLink>
    </nav>
  );
}

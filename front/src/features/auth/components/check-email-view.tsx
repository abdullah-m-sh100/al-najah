"use client";

import { Alert, ButtonLink, Card } from "@/components/ui";

import { COPY } from "../copy";
import { ROUTES } from "../navigation";
import { useAuth } from "./auth-provider";
import { ResendByEmail, ResendVerification } from "./resend-verification";

/**
 * `/register/teacher/check-email` — shown after `201` from registration (contract §7.5). Anyone may open it.
 * The address arrives through memory only (App Router has no "router state"); after a reload it is gone, and the
 * page then asks for the address instead of guessing.
 */
export function CheckEmailView({ steps = COPY.checkEmail.steps }: { steps?: string } = {}) {
  const { pendingEmail } = useAuth();

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6">
        <h1 className="text-2xl font-extrabold text-primary">{COPY.checkEmail.title}</h1>

        <Alert variant="info">
          {pendingEmail ? (
            <p>
              {COPY.checkEmail.sentPrefix}{" "}
              {/* The address is an LTR island inside the RTL sentence. */}
              <bdi dir="ltr" className="font-semibold">
                {pendingEmail}
              </bdi>{" "}
              {COPY.checkEmail.sentSuffix}
            </p>
          ) : (
            <p>{COPY.checkEmail.sentNoEmail}</p>
          )}
        </Alert>

        <p className="text-sm leading-7 text-muted">{steps}</p>
        <p className="text-sm leading-7 text-muted">{COPY.checkEmail.haveAccount}</p>
        <p className="text-sm leading-7 text-muted">{COPY.checkEmail.ignoreNote}</p>

        {pendingEmail ? (
          <ResendVerification email={pendingEmail} startCooling />
        ) : (
          <ResendByEmail intro={COPY.checkEmail.askEmail} />
        )}

        <ButtonLink href={ROUTES.login} variant="ghost" className="w-full">
          {COPY.checkEmail.backToLogin}
        </ButtonLink>
      </Card>
    </div>
  );
}

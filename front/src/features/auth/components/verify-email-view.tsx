"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { verifyEmail } from "../api";
import { COPY } from "../copy";
import { useCountdown } from "../hooks";
import { getErrorMessage } from "../messages";
import { ROUTES } from "../navigation";
import { STUDENT_COPY } from "../student-copy";
import type { StudentRegistrationResponse } from "../types";
import { CompleteRegistrationForm } from "./complete-registration-form";
import { CompleteStudentRegistrationForm } from "./complete-student-registration-form";
import { ResendByEmail } from "./resend-verification";

type View =
  | { kind: "loading" }
  | { kind: "form"; email: string; role: "teacher" | "student" }
  | { kind: "done" }
  | { kind: "student_done"; result: StudentRegistrationResponse }
  | { kind: "unavailable" }
  | { kind: "exists" }
  | { kind: "expired" }
  | { kind: "invalid" }
  | { kind: "network" }
  | { kind: "rate_limited" };

/**
 * Checks the token (read-only, contract v0.4 §4.2). The token travels in the body of a POST: it is never put in a GET
 * request or in any URL the app builds, so link scanners and referrers cannot consume or leak it.
 */
async function check(token: string, cooldown: { start: (seconds: number) => void }): Promise<View> {
  try {
    const result = await verifyEmail({ token });
    return { kind: "form", email: result.email, role: result.role };
  } catch (error) {
    if (!isApiError(error)) return { kind: "network" };
    switch (error.code) {
      case "VERIFICATION_TOKEN_EXPIRED":
        return { kind: "expired" };
      case "VERIFICATION_TOKEN_INVALID":
      case "VALIDATION_ERROR":
        return { kind: "invalid" };
      case "STUDENT_REGISTRATION_UNAVAILABLE":
        return { kind: "unavailable" };
      case "RATE_LIMITED": {
        const details = error.details as { retryAfterSeconds?: number } | undefined;
        if (typeof details?.retryAfterSeconds === "number") cooldown.start(details.retryAfterSeconds);
        return { kind: "rate_limited" };
      }
      default:
        return { kind: "network" };
    }
  }
}

/**
 * `/verify-email?token=…` — steps 2 and 3 of the email-first flow (contract v0.4 §4.2, §4.3a, §7.4a, §7.7).
 * Must be rendered inside a `<Suspense>`.
 */
export function VerifyEmailView() {
  const params = useSearchParams();
  // Read once. The address is cleaned right below, so a reload (or a copied URL) never carries the token.
  const [initialToken] = useState<string | null>(() => {
    const value = params.get("token");
    return value !== null && value.trim() !== "" ? value : null;
  });
  // In memory only (never localStorage, a cookie or a URL). Dropped as soon as it is no longer needed.
  const [token, setToken] = useState<string | null>(initialToken);
  const [view, setView] = useState<View>(() => (initialToken === null ? { kind: "invalid" } : { kind: "loading" }));
  const started = useRef(false);
  const cooldown = useCountdown();
  const startCooldown = cooldown.start;

  useEffect(() => {
    if (initialToken === null) return;

    // Take the token out of the address bar and the history entry right after reading it (§7.7).
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }

    if (started.current) return; // React StrictMode runs effects twice in development: check only once
    started.current = true;
    void check(initialToken, { start: startCooldown }).then(setView);
  }, [initialToken, startCooldown]);

  function retry() {
    if (token === null || cooldown.active) return;
    setView({ kind: "loading" });
    void check(token, { start: startCooldown }).then(setView);
  }

  function finish(next: View) {
    setToken(null); // the capability is spent or useless: forget it
    setView(next);
  }

  const wide = view.kind === "form";

  return (
    <div className={`mx-auto w-full px-4 py-10 sm:py-14 ${wide ? "max-w-2xl" : "max-w-md"}`}>
      <Card className="space-y-6">
        {view.kind !== "form" && <h1 className="text-2xl font-extrabold text-primary">{COPY.verify.title}</h1>}

        {view.kind === "loading" && (
          <div className="flex items-center gap-3 text-muted" role="status">
            <Spinner size="md" label={COPY.verify.loading} />
            <span>{COPY.verify.loading}</span>
          </div>
        )}

        {view.kind === "form" && view.role === "student" && token !== null && (
          <CompleteStudentRegistrationForm
            token={token}
            email={view.email}
            onCreated={(result) => finish({ kind: "student_done", result })}
            onTokenProblem={(problem) => finish({ kind: problem })}
            onExists={() => finish({ kind: "exists" })}
            onUnavailable={() => finish({ kind: "unavailable" })}
          />
        )}

        {view.kind === "student_done" && (
          <>
            {view.result.membership ? (
              <Alert variant="success" title={STUDENT_COPY.complete.doneTitle}>
                {STUDENT_COPY.complete.donePending(view.result.membership.group.name)}
              </Alert>
            ) : (
              <Alert variant="info" title={STUDENT_COPY.complete.doneNotCreatedTitle}>
                {STUDENT_COPY.complete.doneNotCreated}
              </Alert>
            )}
            <ButtonLink href={ROUTES.login} className="w-full">
              {COPY.complete.loginLink}
            </ButtonLink>
          </>
        )}

        {view.kind === "unavailable" && (
          <Alert variant="info" title={STUDENT_COPY.complete.unavailableTitle}>
            {STUDENT_COPY.complete.unavailableBody}
          </Alert>
        )}

        {view.kind === "form" && view.role === "teacher" && token !== null && (
          <CompleteRegistrationForm
            token={token}
            email={view.email}
            onCreated={() => finish({ kind: "done" })}
            onTokenProblem={(problem) => finish({ kind: problem })}
            onExists={() => finish({ kind: "exists" })}
          />
        )}

        {view.kind === "done" && (
          <>
            <Alert variant="success" title={COPY.complete.doneTitle}>
              {COPY.complete.doneBody}
            </Alert>
            <ButtonLink href={ROUTES.login} className="w-full">
              {COPY.complete.loginLink}
            </ButtonLink>
          </>
        )}

        {view.kind === "exists" && (
          <>
            <Alert variant="info" title={COPY.complete.existsTitle}>
              {COPY.complete.existsBody}
            </Alert>
            <ButtonLink href={ROUTES.login} className="w-full">
              {COPY.complete.loginLink}
            </ButtonLink>
          </>
        )}

        {view.kind === "expired" && (
          <>
            <Alert variant="danger" title={COPY.verify.expiredTitle} />
            <ResendByEmail intro={COPY.verify.expiredBody} />
          </>
        )}

        {view.kind === "invalid" && (
          <>
            <Alert variant="danger" title={COPY.verify.invalidTitle}>
              {COPY.verify.invalidBody}
            </Alert>
            <ButtonLink href={ROUTES.registerTeacher} className="w-full">
              {COPY.verify.startAgain}
            </ButtonLink>
            <ButtonLink href={ROUTES.login} variant="outline" className="w-full">
              {COPY.verify.loginLink}
            </ButtonLink>
          </>
        )}

        {(view.kind === "network" || view.kind === "rate_limited") && (
          <>
            <Alert variant="danger">
              <p>{getErrorMessage({ code: view.kind === "network" ? "NETWORK_ERROR" : "RATE_LIMITED" })}</p>
              {view.kind === "rate_limited" && cooldown.active && <p>{COPY.verify.retryIn(cooldown.remaining)}</p>}
            </Alert>
            <Button variant="outline" onClick={retry} disabled={cooldown.active} className="w-full">
              {COPY.common.retry}
            </Button>
          </>
        )}
      </Card>
    </div>
  );
}

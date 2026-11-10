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
import type { AccountStatus } from "../types";
import { ResendByEmail } from "./resend-verification";

type VerifyState =
  | { kind: "loading" }
  | { kind: "success"; status: AccountStatus }
  | { kind: "expired" }
  | { kind: "invalid" }
  | { kind: "network" }
  | { kind: "rate_limited" };

/**
 * Runs one verification attempt. The token goes in the body of a POST: it is never put in a GET request or in any
 * URL the app builds, so link scanners and referrers cannot consume or leak it (contract §4.2).
 */
async function attempt(token: string, cooldown: { start: (seconds: number) => void }): Promise<VerifyState> {
  try {
    const result = await verifyEmail({ token });
    return { kind: "success", status: result.status };
  } catch (error) {
    if (!isApiError(error)) return { kind: "network" };
    switch (error.code) {
      case "VERIFICATION_TOKEN_EXPIRED":
        return { kind: "expired" };
      case "VERIFICATION_TOKEN_INVALID":
      case "VALIDATION_ERROR":
        return { kind: "invalid" };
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

/** `/verify-email?token=…` — contract §4.2, §7.5, §7.7. Must be rendered inside a `<Suspense>`. */
export function VerifyEmailView() {
  const params = useSearchParams();
  // Read once. The address is cleaned right below, so a reload (or a copied URL) never carries the token.
  const [token] = useState<string | null>(() => {
    const value = params.get("token");
    return value !== null && value.trim() !== "" ? value : null;
  });
  const [state, setState] = useState<VerifyState>(() => (token === null ? { kind: "invalid" } : { kind: "loading" }));
  const started = useRef(false);
  const cooldown = useCountdown();
  const startCooldown = cooldown.start;

  useEffect(() => {
    if (token === null) return;

    // Take the token out of the address bar and the history entry right after reading it (§7.7).
    const url = new URL(window.location.href);
    if (url.searchParams.has("token")) {
      url.searchParams.delete("token");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }

    if (started.current) return; // React StrictMode runs effects twice in development: verify only once
    started.current = true;
    void attempt(token, { start: startCooldown }).then(setState);
  }, [token, startCooldown]);

  function retry() {
    if (token === null || cooldown.active) return;
    setState({ kind: "loading" });
    void attempt(token, { start: startCooldown }).then(setState);
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6">
        <h1 className="text-2xl font-extrabold text-primary">{COPY.verify.title}</h1>

        {state.kind === "loading" && (
          <div className="flex items-center gap-3 text-muted" role="status">
            <Spinner size="md" label={COPY.verify.loading} />
            <span>{COPY.verify.loading}</span>
          </div>
        )}

        {state.kind === "success" && (
          <>
            <Alert variant="success">
              {state.status === "approved" ? COPY.verify.successApproved : COPY.verify.successPending}
            </Alert>
            <ButtonLink href={ROUTES.login} className="w-full">
              {COPY.verify.loginLink}
            </ButtonLink>
          </>
        )}

        {state.kind === "expired" && (
          <>
            <Alert variant="danger" title={COPY.verify.expiredTitle} />
            <ResendByEmail intro={COPY.verify.expiredBody} />
          </>
        )}

        {state.kind === "invalid" && (
          <>
            <Alert variant="danger" title={COPY.verify.invalidTitle}>
              {COPY.verify.invalidBody}
            </Alert>
            <ButtonLink href={ROUTES.login} variant="outline" className="w-full">
              {COPY.verify.loginLink}
            </ButtonLink>
          </>
        )}

        {(state.kind === "network" || state.kind === "rate_limited") && (
          <>
            <Alert variant="danger">
              <p>{getErrorMessage({ code: state.kind === "network" ? "NETWORK_ERROR" : "RATE_LIMITED" })}</p>
              {state.kind === "rate_limited" && cooldown.active && <p>{COPY.verify.retryIn(cooldown.remaining)}</p>}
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

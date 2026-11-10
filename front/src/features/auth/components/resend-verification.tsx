"use client";

import { useRef, useState, type FormEvent } from "react";

import { Alert, Button, Input } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { resendVerification } from "../api";
import { COPY } from "../copy";
import { useCountdown, useTransientMessage } from "../hooks";
import { getErrorMessage, fieldMessage } from "../messages";
import { validateEmail } from "../validation";
import type { ApiErrorCode } from "../types";

/** Seconds the button stays disabled after a successful send (§4.3: the Frontend runs its own 60 s countdown). */
export const RESEND_COOLDOWN_SECONDS = 60;

interface ResendVerificationProps {
  /** A valid, normalised email. */
  email: string;
  /** Start with the button already cooling down (the email was just sent by the registration). */
  startCooling?: boolean;
  label?: string;
}

/**
 * One resend attempt with its own state: sending flag, neutral success message, error code and the 60 s countdown.
 * The API answers `200` in every case (it never reveals whether the address has an account), so the success text
 * is deliberately conditional.
 */
function useResend(startCooling: boolean) {
  const cooldown = useCountdown(startCooling ? RESEND_COOLDOWN_SECONDS : 0);
  const success = useTransientMessage();
  const [sending, setSending] = useState(false);
  const [errorCode, setErrorCode] = useState<ApiErrorCode | null>(null);
  const busy = useRef(false); // closes the gap between two clicks inside one render

  async function send(email: string) {
    if (busy.current || cooldown.active) return;
    busy.current = true;
    setSending(true);
    setErrorCode(null);
    try {
      await resendVerification({ email });
      success.show(COPY.resend.sent);
      cooldown.start(RESEND_COOLDOWN_SECONDS);
    } catch (error) {
      if (isApiError(error)) {
        setErrorCode(error.code);
        const details = error.details as { retryAfterSeconds?: number } | undefined;
        if (error.code === "RATE_LIMITED" && typeof details?.retryAfterSeconds === "number") {
          cooldown.start(details.retryAfterSeconds);
        }
      } else {
        setErrorCode("INTERNAL_SERVER_ERROR");
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  }

  return { cooldown, success, sending, errorCode, send };
}

type Resend = ReturnType<typeof useResend>;

function buttonLabel(resend: Resend, idle: string) {
  if (resend.sending) return COPY.resend.sending;
  if (resend.cooldown.active) return COPY.resend.countdown(resend.cooldown.remaining);
  return idle;
}

function ResendFeedback({ resend }: { resend: Resend }) {
  return (
    <>
      {resend.success.message && <Alert variant="success">{resend.success.message}</Alert>}
      {resend.errorCode && <Alert variant="danger">{getErrorMessage({ code: resend.errorCode })}</Alert>}
    </>
  );
}

/** "Send me a new verification link" for a known email (already validated and normalised). */
export function ResendVerification({ email, startCooling = false, label = COPY.resend.button }: ResendVerificationProps) {
  const resend = useResend(startCooling);

  return (
    <div className="space-y-3">
      <ResendFeedback resend={resend} />
      <Button
        variant="outline"
        loading={resend.sending}
        disabled={resend.cooldown.active}
        onClick={() => void resend.send(email)}
        className="w-full sm:w-auto"
      >
        {buttonLabel(resend, label)}
      </Button>
    </div>
  );
}

/** The same, for a page that does not know the email yet: one form, one click — it validates and sends. */
export function ResendByEmail({ intro }: { intro: string }) {
  const resend = useResend(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = validateEmail(email);
    if (result.error) {
      setError(fieldMessage("email", result.error));
      return;
    }
    setError(null);
    void resend.send(result.value);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <p className="text-sm text-muted">{intro}</p>
      <ResendFeedback resend={resend} />
      <Input
        label={COPY.checkEmail.emailLabel}
        type="email"
        name="email"
        dir="ltr"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={COPY.checkEmail.emailPlaceholder}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={error ?? undefined}
        className="text-right"
      />
      <Button
        type="submit"
        variant="outline"
        loading={resend.sending}
        disabled={resend.cooldown.active}
        className="w-full sm:w-auto"
      >
        {buttonLabel(resend, COPY.resend.button)}
      </Button>
    </form>
  );
}

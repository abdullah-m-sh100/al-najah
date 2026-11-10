"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { Alert, Button, Card, CardDescription, Input } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { registerTeacher } from "../api";
import { COPY } from "../copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { fieldMessage, getErrorMessage } from "../messages";
import { ROUTES } from "../navigation";
import { issuesToFieldErrors, validateEmailRequest, type FieldErrors } from "../validation";
import type { ApiErrorCode, ApiFieldIssue } from "../types";
import { useAuth } from "./auth-provider";
import { GuestOnly } from "./route-guard";

/**
 * `/register/teacher` — step 1 of the email-first flow (contract v0.4 §4.1, §7.4a).
 * One field. No password and no profile are asked for or sent here: they come after the mailbox is proven.
 */
export function RegisterTeacherView() {
  return (
    <GuestOnly>
      <RequestLinkForm />
    </GuestOnly>
  );
}

function RequestLinkForm() {
  const router = useRouter();
  const { setPendingEmail } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);

  const [email, setEmail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [bannerCode, setBannerCode] = useState<ApiErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cooldown = useCountdown();

  async function submit() {
    if (submitting || cooldown.active) return;
    setBannerCode(null);

    const { errors, payload } = validateEmailRequest({ email });
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }

    setSubmitting(true);
    try {
      await registerTeacher(payload);
      // The address is kept in memory only, so the next page can show it. Nothing else exists to remember.
      setPendingEmail(payload.email);
      router.replace(ROUTES.checkEmail);
    } catch (error) {
      setSubmitting(false);
      handleError(error);
    }
  }

  function handleError(error: unknown) {
    if (!isApiError(error)) {
      setBannerCode("INTERNAL_SERVER_ERROR");
      return;
    }
    const details = error.details as { retryAfterSeconds?: number } | ApiFieldIssue[] | undefined;
    switch (error.code) {
      case "VALIDATION_ERROR":
        if (Array.isArray(details)) setFieldErrors(issuesToFieldErrors(details));
        setBannerCode("VALIDATION_ERROR"); // the server result always wins over the client's own check
        focusFirstInvalid(formRef.current);
        return;
      case "RATE_LIMITED":
        if (!Array.isArray(details) && typeof details?.retryAfterSeconds === "number") cooldown.start(details.retryAfterSeconds);
        setBannerCode("RATE_LIMITED");
        return;
      default:
        setBannerCode(error.code);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  const emailCode = fieldErrors.email;

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-primary">{COPY.register.title}</h1>
          <CardDescription>{COPY.register.subtitle}</CardDescription>
        </div>

        {bannerCode && (
          <Alert variant="danger">
            <p>{getErrorMessage({ code: bannerCode })}</p>
            {bannerCode === "RATE_LIMITED" && cooldown.active && <p>{COPY.login.retryIn(cooldown.remaining)}</p>}
            {bannerCode === "NETWORK_ERROR" && (
              <div className="pt-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void submit()} disabled={submitting}>
                  {COPY.common.retry}
                </Button>
              </div>
            )}
          </Alert>
        )}

        <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4">
          <Input
            label={COPY.register.email}
            type="email"
            name="email"
            dir="ltr"
            className="text-right"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={COPY.register.emailPlaceholder}
            hint={COPY.register.emailHint}
            value={email}
            readOnly={submitting}
            onChange={(event) => {
              setEmail(event.target.value);
              if (emailCode !== undefined) setFieldErrors({});
            }}
            error={emailCode !== undefined ? fieldMessage("email", emailCode) : undefined}
          />
          <Button type="submit" loading={submitting} disabled={cooldown.active} className="w-full">
            {submitting ? COPY.register.submitting : COPY.register.submit}
          </Button>
        </form>

        <p className="text-center text-sm text-muted">
          {COPY.register.haveAccount}{" "}
          <Link href={ROUTES.login} className="font-semibold text-secondary-hover underline">
            {COPY.register.loginLink}
          </Link>
        </p>
      </Card>
    </div>
  );
}

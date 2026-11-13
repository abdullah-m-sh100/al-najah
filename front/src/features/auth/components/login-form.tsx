"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Button, Card, CardDescription, Input } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { COPY } from "../copy";
import { STUDENT_COPY } from "../student-copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { fieldMessage, getErrorMessage } from "../messages";
import { ROUTES } from "../navigation";
import { issuesToFieldErrors, validateLogin, type FieldErrors } from "../validation";
import type { ApiErrorCode, ApiFieldIssue } from "../types";
import { AccountNotice } from "./account-notice";
import { useAuth } from "./auth-provider";
import { GuestOnly } from "./route-guard";

type FormProblem =
  | { kind: "error"; code: ApiErrorCode }
  | { kind: "network" };

type Outcome =
  | { kind: "none" }
  | { kind: "unverified"; email: string }
  | { kind: "blocked"; status: "rejected" | "suspended"; reason: string | null };

/** `/login` — contract §7.4, §7.5, §7.7. Must be rendered inside a `<Suspense>` (it reads the query string). */
export function LoginView() {
  const next = useSearchParams().get("next");
  return (
    <GuestOnly next={next}>
      <LoginForm />
    </GuestOnly>
  );
}

function LoginForm() {
  const params = useSearchParams();
  const { login, connectionError, blockedNotice, clearBlockedNotice } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);

  // §7.6: show the "session expired" message once, then take `reason` out of the address.
  const [sessionExpired] = useState(() => params.get("reason") === "session_expired");
  useEffect(() => {
    if (!sessionExpired) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("reason")) return;
    url.searchParams.delete("reason");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [sessionExpired]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [outcome, setOutcome] = useState<Outcome>({ kind: "none" });
  const [submitting, setSubmitting] = useState(false);
  const cooldown = useCountdown();

  async function submit() {
    if (submitting || cooldown.active) return;
    clearBlockedNotice();
    setProblem(null);
    setOutcome({ kind: "none" });

    const { errors, payload } = validateLogin({ email, password });
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }

    setSubmitting(true);
    try {
      // On success the provider's state changes and <GuestOnly> redirects (to `next` if allowed, else home).
      await login(payload);
    } catch (error) {
      handleError(error, payload.email);
    } finally {
      setSubmitting(false);
    }
  }

  function handleError(error: unknown, normalisedEmail: string) {
    if (!isApiError(error)) {
      setProblem({ kind: "error", code: "INTERNAL_SERVER_ERROR" });
      return;
    }
    const details = error.details as { reason?: unknown; retryAfterSeconds?: unknown } | ApiFieldIssue[] | undefined;
    switch (error.code) {
      case "EMAIL_NOT_VERIFIED":
        setOutcome({ kind: "unverified", email: normalisedEmail });
        return;
      case "ACCOUNT_REJECTED":
      case "ACCOUNT_SUSPENDED": {
        const reason = !Array.isArray(details) && typeof details?.reason === "string" ? details.reason : null;
        setOutcome({ kind: "blocked", status: error.code === "ACCOUNT_REJECTED" ? "rejected" : "suspended", reason });
        return;
      }
      case "VALIDATION_ERROR":
        if (Array.isArray(details)) setFieldErrors(issuesToFieldErrors(details));
        setProblem({ kind: "error", code: "VALIDATION_ERROR" });
        focusFirstInvalid(formRef.current);
        return;
      case "RATE_LIMITED":
        if (!Array.isArray(details) && typeof details?.retryAfterSeconds === "number") cooldown.start(details.retryAfterSeconds);
        setProblem({ kind: "error", code: "RATE_LIMITED" });
        return;
      case "NETWORK_ERROR":
        setProblem({ kind: "network" });
        return;
      default:
        setProblem({ kind: "error", code: error.code });
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  const emailError = fieldErrors.email ? fieldMessage("email", fieldErrors.email) : undefined;
  const passwordError = fieldErrors.password ? fieldMessage("password", fieldErrors.password) : undefined;

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-primary">{COPY.login.title}</h1>
          <CardDescription>{COPY.login.subtitle}</CardDescription>
        </div>

        {sessionExpired && <Alert variant="info">{COPY.login.sessionExpired}</Alert>}
        {connectionError && <Alert variant="danger">{COPY.login.serverUnreachable}</Alert>}
        {blockedNotice && <AccountNotice kind={blockedNotice.status} reason={blockedNotice.reason} />}
        {outcome.kind === "unverified" && <AccountNotice kind="unverified" email={outcome.email} />}
        {outcome.kind === "blocked" && <AccountNotice kind={outcome.status} reason={outcome.reason} />}

        {problem?.kind === "error" && (
          <Alert variant="danger">
            <p>{getErrorMessage({ code: problem.code })}</p>
            {problem.code === "RATE_LIMITED" && cooldown.active && <p>{COPY.login.retryIn(cooldown.remaining)}</p>}
          </Alert>
        )}
        {problem?.kind === "network" && (
          <Alert variant="danger">
            <p>{getErrorMessage({ code: "NETWORK_ERROR" })}</p>
            <div className="pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => void submit()} disabled={submitting}>
                {COPY.common.retry}
              </Button>
            </div>
          </Alert>
        )}

        <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4">
          <Input
            label={COPY.login.email}
            type="email"
            name="email"
            dir="ltr"
            className="text-right"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={COPY.login.emailPlaceholder}
            value={email}
            readOnly={submitting}
            onChange={(event) => setEmail(event.target.value)}
            error={emailError}
          />
          <Input
            label={COPY.login.password}
            type="password"
            name="password"
            autoComplete="current-password"
            placeholder={COPY.login.passwordPlaceholder}
            value={password}
            readOnly={submitting}
            onChange={(event) => setPassword(event.target.value)}
            error={passwordError}
          />
          <Button type="submit" loading={submitting} disabled={cooldown.active} className="w-full">
            {submitting ? COPY.login.submitting : COPY.login.submit}
          </Button>
        </form>

        <p className="text-center text-sm text-muted">
          {COPY.login.noAccount}{" "}
          <Link href={ROUTES.registerTeacher} className="font-semibold text-secondary-hover underline">
            {COPY.login.registerLink}
          </Link>
          {" · "}
          <Link href={ROUTES.registerStudent} className="font-semibold text-secondary-hover underline">
            {STUDENT_COPY.nav.register}
          </Link>
        </p>
      </Card>
    </div>
  );
}


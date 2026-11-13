"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Alert, Button, Card, CardDescription, Input, Spinner } from "@/components/ui";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { getStudentRegistrationStatus, registerStudent } from "../api";
import { COPY } from "../copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { fieldMessage, getErrorMessage } from "../messages";
import { ROUTES } from "../navigation";
import { STUDENT_COPY } from "../student-copy";
import type { ApiErrorCode, ApiFieldIssue, StudentAgeCategory, StudentRegistrationStatus } from "../types";
import { ageCategoryAllowsRegistration, issuesToFieldErrors, STUDENT_AGE_OPTIONS, validateEmailRequest, type FieldErrors } from "../validation";
import { useAuth } from "./auth-provider";
import { GuestOnly } from "./route-guard";

/**
 * `/register/student` — step 1 of the ADULT student flow (Sprint 3 contract §P.2). The server's gate decides whether a
 * form is shown at all; the age category is chosen first and only `adult` leads to the email form. Minor categories get
 * an explanation and no form. The server applies the same rules again: nothing here can open what it keeps closed.
 */
export function RegisterStudentView() {
  return (
    <GuestOnly>
      <StudentRegistration />
    </GuestOnly>
  );
}

type Gate = { kind: "loading" } | { kind: "ready"; status: StudentRegistrationStatus } | { kind: "failed" };

function StudentRegistration() {
  const [gate, setGate] = useState<Gate>({ kind: "loading" });
  const [reloads, setReloads] = useState(0);
  const [closedByServer, setClosedByServer] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getStudentRegistrationStatus(controller.signal)
      .then((status) => setGate({ kind: "ready", status }))
      .catch(() => {
        if (!controller.signal.aborted) setGate({ kind: "failed" });
      });
    return () => controller.abort();
  }, [reloads]);

  const open = gate.kind === "ready" && gate.status.enabled && !closedByServer;

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10 sm:py-14">
      <Card className="space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-primary">{STUDENT_COPY.register.title}</h1>
          <CardDescription>{STUDENT_COPY.register.subtitle}</CardDescription>
        </div>

        {gate.kind === "loading" && (
          <div className="flex items-center gap-3 text-muted" role="status">
            <Spinner size="md" label={STUDENT_COPY.register.loading} />
            <span>{STUDENT_COPY.register.loading}</span>
          </div>
        )}

        {gate.kind === "failed" && (
          <Alert variant="danger" title={STUDENT_COPY.register.statusFailed}>
            <p>{getErrorMessage({ code: "NETWORK_ERROR" })}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => {
                setGate({ kind: "loading" });
                setReloads((n) => n + 1);
              }}
            >
              {COPY.common.retry}
            </Button>
          </Alert>
        )}

        {gate.kind === "ready" && !open && (
          <Alert variant="info" title={STUDENT_COPY.register.unavailableTitle}>
            {STUDENT_COPY.register.unavailableBody}
          </Alert>
        )}

        {open && gate.kind === "ready" && <AgeThenEmail allowed={gate.status.allowedAgeCategories} onClosed={() => setClosedByServer(true)} />}

        <div className="space-y-2 text-center text-sm text-muted">
          <p>
            {STUDENT_COPY.register.haveAccount}{" "}
            <Link href={ROUTES.login} className="font-semibold text-secondary-hover underline">
              {STUDENT_COPY.register.loginLink}
            </Link>
          </p>
          <p>
            <Link href={ROUTES.registerTeacher} className="font-semibold text-secondary-hover underline">
              {STUDENT_COPY.register.teacherLink}
            </Link>
          </p>
        </div>
      </Card>
    </div>
  );
}

function AgeThenEmail({ allowed, onClosed }: { allowed: readonly StudentAgeCategory[]; onClosed: () => void }) {
  const [choice, setChoice] = useState<StudentAgeCategory | null>(null);
  const [confirmed, setConfirmed] = useState<StudentAgeCategory | null>(null);
  const [ageError, setAgeError] = useState(false);
  const legendId = useId();
  const errorId = useId();
  const resultRef = useRef<HTMLDivElement>(null);

  function next(event: FormEvent) {
    event.preventDefault();
    if (choice === null) {
      setAgeError(true);
      return;
    }
    setConfirmed(choice);
    requestAnimationFrame(() => resultRef.current?.focus());
  }

  if (confirmed !== null) {
    const adult = ageCategoryAllowsRegistration(confirmed, allowed);
    return (
      <div ref={resultRef} tabIndex={-1} className="space-y-4 outline-none">
        {adult ? (
          <EmailForm onClosed={onClosed} />
        ) : (
          <Alert variant="info" title={STUDENT_COPY.register.minorTitle}>
            {confirmed === "under_13" ? STUDENT_COPY.register.under_13 : STUDENT_COPY.register.minor_13_17}
          </Alert>
        )}
        <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setConfirmed(null)}>
          {STUDENT_COPY.register.changeAge}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={next} noValidate className="space-y-4">
      <fieldset aria-labelledby={legendId} aria-describedby={ageError ? errorId : `${legendId}-hint`} aria-invalid={ageError || undefined} className="space-y-3">
        <legend id={legendId} className="text-sm font-semibold">
          {STUDENT_COPY.register.ageLegend}
        </legend>
        <p id={`${legendId}-hint`} className="text-sm text-muted">
          {STUDENT_COPY.register.ageHint}
        </p>
        {STUDENT_AGE_OPTIONS.map((option) => (
          <label
            key={option}
            className={cn(
              "flex min-h-11 cursor-pointer items-center gap-3 rounded-control border bg-surface px-4 py-2",
              "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-secondary",
              choice === option ? "border-secondary bg-light-blue/50" : "border-border hover:border-secondary/60",
            )}
          >
            <input
              type="radio"
              name="ageCategory"
              value={option}
              checked={choice === option}
              onChange={() => {
                setChoice(option);
                setAgeError(false);
              }}
              className="size-4 accent-[var(--color-secondary)]"
            />
            <span>{STUDENT_COPY.register.ageOptions[option]}</span>
          </label>
        ))}
        {ageError && (
          <p id={errorId} role="alert" className="text-sm text-danger">
            {STUDENT_COPY.register.ageRequired}
          </p>
        )}
      </fieldset>
      <Button type="submit" className="w-full">
        {STUDENT_COPY.register.continue}
      </Button>
    </form>
  );
}

function EmailForm({ onClosed }: { onClosed: () => void }) {
  const router = useRouter();
  const { setPendingEmail } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [bannerCode, setBannerCode] = useState<ApiErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const cooldown = useCountdown();

  async function submit() {
    if (inFlight.current || cooldown.active) return;
    setBannerCode(null);
    const { errors, payload } = validateEmailRequest({ email });
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      await registerStudent({ email: payload.email, ageCategory: "adult" });
      setPendingEmail(payload.email);
      router.replace(ROUTES.studentCheckEmail);
    } catch (error) {
      inFlight.current = false;
      setSubmitting(false);
      if (!isApiError(error)) return setBannerCode("INTERNAL_SERVER_ERROR");
      const details = error.details as { retryAfterSeconds?: number } | ApiFieldIssue[] | undefined;
      if (error.code === "STUDENT_REGISTRATION_UNAVAILABLE") return onClosed();
      if (error.code === "VALIDATION_ERROR" && Array.isArray(details)) {
        setFieldErrors(issuesToFieldErrors(details));
        focusFirstInvalid(formRef.current);
      }
      if (error.code === "RATE_LIMITED" && !Array.isArray(details) && typeof details?.retryAfterSeconds === "number") {
        cooldown.start(details.retryAfterSeconds);
      }
      setBannerCode(error.code);
    }
  }

  const emailCode = fieldErrors.email;
  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      noValidate
      className="space-y-4"
    >
      {bannerCode && (
        <Alert variant="danger">
          <p>{getErrorMessage({ code: bannerCode })}</p>
          {bannerCode === "RATE_LIMITED" && cooldown.active && <p>{COPY.login.retryIn(cooldown.remaining)}</p>}
        </Alert>
      )}
      <Input
        label={STUDENT_COPY.register.email}
        type="email"
        name="email"
        dir="ltr"
        className="text-right"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={STUDENT_COPY.register.emailPlaceholder}
        hint={STUDENT_COPY.register.emailHint}
        value={email}
        readOnly={submitting}
        onChange={(event) => {
          setEmail(event.target.value);
          if (emailCode !== undefined) setFieldErrors({});
        }}
        error={emailCode !== undefined ? fieldMessage("email", emailCode) : undefined}
      />
      <Button type="submit" loading={submitting} disabled={cooldown.active} className="w-full">
        {submitting ? STUDENT_COPY.register.submitting : STUDENT_COPY.register.submit}
      </Button>
    </form>
  );
}

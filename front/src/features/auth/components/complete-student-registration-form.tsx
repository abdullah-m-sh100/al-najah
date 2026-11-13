"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { Alert, Button, CardDescription, Input } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { completeStudentRegistration } from "../api";
import { COPY } from "../copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { fieldMessage, getErrorMessage } from "../messages";
import { STUDENT_COPY } from "../student-copy";
import type { ApiErrorCode, ApiFieldIssue, StudentRegistrationResponse } from "../types";
import { issuesToFieldErrors, validateStudentCompletion, type FieldErrors, type StudentCompletionValues } from "../validation";

const empty: StudentCompletionValues = { fullName: "", phone: "", password: "", confirmPassword: "", groupCode: "", ageConfirmed: false };

interface Props {
  token: string;
  email: string;
  onCreated: (result: StudentRegistrationResponse) => void;
  onTokenProblem: (kind: "expired" | "invalid") => void;
  onExists: () => void;
  onUnavailable: () => void;
}

/**
 * Step 3 of the ADULT student flow (Sprint 3 contract §P): name, optional phone, password, the group code and the
 * adult self-declaration. One request per submit, never retried automatically: a failure whose outcome is unknown
 * (network, server error) tells the student to try logging in first instead of resubmitting.
 */
export function CompleteStudentRegistrationForm({ token, email, onCreated, onTokenProblem, onExists, onUnavailable }: Props) {
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const checkboxId = useId();
  const [values, setValues] = useState<StudentCompletionValues>(empty);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<{ code: ApiErrorCode; ambiguous?: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cooldown = useCountdown();

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function setField<K extends keyof StudentCompletionValues>(key: K, value: StudentCompletionValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    const errorKey = key === "ageConfirmed" ? "ageConfirmation" : key;
    setFieldErrors((current) => (errorKey in current ? Object.fromEntries(Object.entries(current).filter(([k]) => k !== errorKey)) : current));
  }

  const errorText = (field: string): string | undefined => {
    const code = fieldErrors[field];
    return code === undefined ? undefined : fieldMessage(field, code);
  };

  async function submit() {
    if (inFlight.current || cooldown.active) return;
    setBanner(null);
    const { errors, payload } = validateStudentCompletion(values, email, token);
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      onCreated(await completeStudentRegistration(payload));
    } catch (error) {
      inFlight.current = false;
      setSubmitting(false);
      handleError(error);
    }
  }

  function handleError(error: unknown) {
    if (!isApiError(error)) return setBanner({ code: "INTERNAL_SERVER_ERROR", ambiguous: true });
    const details = error.details as { retryAfterSeconds?: number } | ApiFieldIssue[] | undefined;
    switch (error.code) {
      case "VALIDATION_ERROR":
        if (Array.isArray(details)) setFieldErrors(issuesToFieldErrors(details));
        setBanner({ code: "VALIDATION_ERROR" });
        focusFirstInvalid(formRef.current);
        return;
      case "INVALID_GROUP_CODE":
        setFieldErrors((current) => ({ ...current, groupCode: "invalid_format" }));
        setBanner({ code: "INVALID_GROUP_CODE" });
        focusFirstInvalid(formRef.current);
        return;
      case "VERIFICATION_TOKEN_EXPIRED":
        return onTokenProblem("expired");
      case "VERIFICATION_TOKEN_INVALID":
        return onTokenProblem("invalid");
      case "EMAIL_ALREADY_REGISTERED":
        return onExists();
      case "STUDENT_REGISTRATION_UNAVAILABLE":
        return onUnavailable();
      case "RATE_LIMITED":
        if (!Array.isArray(details) && typeof details?.retryAfterSeconds === "number") cooldown.start(details.retryAfterSeconds);
        return setBanner({ code: "RATE_LIMITED" });
      case "NETWORK_ERROR":
      case "INTERNAL_SERVER_ERROR":
        return setBanner({ code: error.code, ambiguous: true });
      default:
        return setBanner({ code: error.code });
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  const ageError = errorText("ageConfirmation");

  return (
    <div className="space-y-6">
      <div>
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-extrabold text-primary outline-none">
          {STUDENT_COPY.complete.title}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {COPY.complete.verifiedFor}{" "}
          <bdi dir="ltr" className="font-semibold text-foreground">
            {email}
          </bdi>
        </p>
        <CardDescription>{STUDENT_COPY.complete.subtitle}</CardDescription>
      </div>

      <div aria-live="polite">
        {banner && (
          <Alert variant="danger">
            <p>{banner.ambiguous ? STUDENT_COPY.complete.ambiguous : getErrorMessage({ code: banner.code })}</p>
            {banner.code === "RATE_LIMITED" && cooldown.active && <p>{COPY.login.retryIn(cooldown.remaining)}</p>}
          </Alert>
        )}
      </div>

      <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-8">
        <fieldset className="space-y-4" disabled={submitting}>
          <legend className="mb-2 text-lg font-bold text-primary">{STUDENT_COPY.complete.sectionAccount}</legend>
          <Input
            label={STUDENT_COPY.complete.fullName}
            name="fullName"
            autoComplete="name"
            placeholder={STUDENT_COPY.complete.fullNamePlaceholder}
            value={values.fullName}
            onChange={(event) => setField("fullName", event.target.value)}
            error={errorText("fullName")}
          />
          <Input
            label={STUDENT_COPY.complete.phone}
            type="tel"
            name="phone"
            dir="ltr"
            className="text-right"
            autoComplete="tel"
            placeholder={STUDENT_COPY.complete.phonePlaceholder}
            hint={STUDENT_COPY.complete.phoneHint}
            value={values.phone}
            onChange={(event) => setField("phone", event.target.value)}
            error={errorText("phone")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={STUDENT_COPY.complete.password}
              type="password"
              name="password"
              autoComplete="new-password"
              placeholder={STUDENT_COPY.complete.passwordPlaceholder}
              hint={STUDENT_COPY.complete.passwordHint}
              value={values.password}
              onChange={(event) => setField("password", event.target.value)}
              error={errorText("password")}
            />
            <Input
              label={STUDENT_COPY.complete.confirmPassword}
              type="password"
              name="confirmPassword"
              autoComplete="new-password"
              placeholder={STUDENT_COPY.complete.confirmPasswordPlaceholder}
              value={values.confirmPassword}
              onChange={(event) => setField("confirmPassword", event.target.value)}
              error={errorText("confirmPassword")}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-4" disabled={submitting}>
          <legend className="mb-2 text-lg font-bold text-primary">{STUDENT_COPY.complete.sectionGroup}</legend>
          <Input
            label={STUDENT_COPY.complete.groupCode}
            name="groupCode"
            dir="ltr"
            className="text-right font-mono tracking-widest uppercase"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            placeholder={STUDENT_COPY.complete.groupCodePlaceholder}
            hint={STUDENT_COPY.complete.groupCodeHint}
            value={values.groupCode}
            onChange={(event) => setField("groupCode", event.target.value)}
            error={errorText("groupCode")}
          />
          <div className="space-y-1">
            <div className="flex min-h-11 items-start gap-3">
              <input
                id={checkboxId}
                type="checkbox"
                name="ageConfirmation"
                checked={values.ageConfirmed}
                onChange={(event) => setField("ageConfirmed", event.target.checked)}
                aria-invalid={ageError ? true : undefined}
                aria-describedby={`${checkboxId}-description`}
                className="mt-1 size-5 shrink-0 accent-[var(--color-secondary)]"
              />
              <label htmlFor={checkboxId} className="font-semibold leading-7">
                {STUDENT_COPY.complete.ageConfirmation}
              </label>
            </div>
            <p id={`${checkboxId}-description`} className={ageError ? "text-sm text-danger" : "text-sm text-muted"}>
              {ageError ?? STUDENT_COPY.complete.ageConfirmationHint}
            </p>
          </div>
        </fieldset>

        <Button type="submit" loading={submitting} disabled={cooldown.active} className="w-full">
          {submitting ? STUDENT_COPY.complete.submitting : STUDENT_COPY.complete.submit}
        </Button>
        <p className="text-center text-xs text-muted">{COPY.complete.lostTokenNote}</p>
      </form>
    </div>
  );
}

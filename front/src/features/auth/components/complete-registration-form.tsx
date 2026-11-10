"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Button, CardDescription, Input, Textarea } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { completeTeacherRegistration } from "../api";
import { COPY } from "../copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { fieldMessage, getErrorMessage } from "../messages";
import type { ApiErrorCode, ApiFieldIssue, GradeLevel } from "../types";
import { issuesToFieldErrors, LIMITS, validateCompletion, type CompletionFormValues, type FieldErrors } from "../validation";
import { GradeLevelPicker } from "./grade-level-picker";
import { TagInput } from "./tag-input";

const emptyValues: CompletionFormValues = {
  fullName: "",
  phone: "",
  password: "",
  confirmPassword: "",
  subjects: [],
  gradeLevels: [],
  yearsOfExperience: "",
  bio: "",
};

interface CompleteRegistrationFormProps {
  /** The token of the emailed link. Kept in memory by the parent; submitted only to this endpoint. */
  token: string;
  /** The address the token belongs to (from `verify-email`). Shown, never typed and never sent back. */
  email: string;
  /** `201`: the account exists. */
  onCreated: () => void;
  /** The link stopped being usable (used, replaced or expired) while the person was typing. */
  onTokenProblem: (kind: "expired" | "invalid") => void;
  /** An account for this address exists (created meanwhile). */
  onExists: () => void;
}

/**
 * Step 3 of the email-first flow (contract v0.4 §4.3a, §7.4a): the teacher's own data and password. The password
 * is chosen HERE, by the person who proved control of the mailbox; nothing typed before this point exists anywhere.
 */
export function CompleteRegistrationForm({ token, email, onCreated, onTokenProblem, onExists }: CompleteRegistrationFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const [values, setValues] = useState<CompletionFormValues>(emptyValues);
  const [subjectDraft, setSubjectDraft] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [bannerCode, setBannerCode] = useState<ApiErrorCode | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cooldown = useCountdown();

  // The form replaces a spinner: move focus to its heading so keyboard and screen-reader users land on it.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function setField<K extends keyof CompletionFormValues>(key: K, value: CompletionFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    // Editing a field clears its own error (the server and the next submit will judge again).
    setFieldErrors((current) => {
      if (!(key in current) && !Object.keys(current).some((k) => k.startsWith(`${key}.`))) return current;
      return Object.fromEntries(Object.entries(current).filter(([k]) => k !== key && !k.startsWith(`${key}.`)));
    });
  }

  const errorText = (field: string): string | undefined => {
    const direct = fieldErrors[field];
    if (direct !== undefined) return fieldMessage(field, direct);
    for (const [key, code] of Object.entries(fieldErrors)) {
      if (key.startsWith(`${field}.`)) return fieldMessage(key, code);
    }
    return undefined;
  };

  async function submit() {
    if (submitting || cooldown.active) return;
    setBannerCode(null);

    // A subject typed but not added yet still counts: nobody should lose it by pressing "create".
    const subjects = subjectDraft.trim() === "" ? values.subjects : [...values.subjects, subjectDraft];
    const { errors, payload } = validateCompletion({ ...values, subjects }, email, token);
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }

    setSubmitting(true);
    try {
      await completeTeacherRegistration(payload);
      onCreated(); // success is shown by the parent; no password or token is kept here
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
      case "VERIFICATION_TOKEN_EXPIRED":
        onTokenProblem("expired");
        return;
      case "VERIFICATION_TOKEN_INVALID":
        onTokenProblem("invalid");
        return;
      case "EMAIL_ALREADY_REGISTERED":
        onExists();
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

  const subjectItemErrors = Object.keys(fieldErrors)
    .filter((key) => key.startsWith("subjects."))
    .map((key) => Number(key.split(".")[1]))
    .filter((index) => Number.isInteger(index));

  return (
    <div className="space-y-6">
      <div>
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-extrabold text-primary outline-none">
          {COPY.complete.title}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {COPY.complete.verifiedFor}{" "}
          {/* The address is an LTR island inside the RTL sentence. */}
          <bdi dir="ltr" className="font-semibold text-foreground">
            {email}
          </bdi>
        </p>
        <CardDescription>{COPY.complete.subtitle}</CardDescription>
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

      <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-8">
        <fieldset className="space-y-4" disabled={submitting}>
          <legend className="mb-2 text-lg font-bold text-primary">{COPY.complete.sectionAccount}</legend>
          <Input
            label={COPY.complete.fullName}
            name="fullName"
            autoComplete="name"
            placeholder={COPY.complete.fullNamePlaceholder}
            value={values.fullName}
            onChange={(event) => setField("fullName", event.target.value)}
            error={errorText("fullName")}
          />
          <Input
            label={COPY.complete.phone}
            type="tel"
            name="phone"
            dir="ltr"
            className="text-right"
            autoComplete="tel"
            placeholder={COPY.complete.phonePlaceholder}
            hint={COPY.complete.phoneHint}
            value={values.phone}
            onChange={(event) => setField("phone", event.target.value)}
            error={errorText("phone")}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={COPY.complete.password}
              type="password"
              name="password"
              autoComplete="new-password"
              placeholder={COPY.complete.passwordPlaceholder}
              hint={COPY.complete.passwordHint}
              value={values.password}
              onChange={(event) => setField("password", event.target.value)}
              error={errorText("password")}
            />
            <Input
              label={COPY.complete.confirmPassword}
              type="password"
              name="confirmPassword"
              autoComplete="new-password"
              placeholder={COPY.complete.confirmPasswordPlaceholder}
              value={values.confirmPassword}
              onChange={(event) => setField("confirmPassword", event.target.value)}
              error={errorText("confirmPassword")}
            />
          </div>
        </fieldset>

        <fieldset className="space-y-4" disabled={submitting}>
          <legend className="mb-2 text-lg font-bold text-primary">{COPY.complete.sectionProfessional}</legend>
          <TagInput
            label={COPY.complete.subjects}
            hint={COPY.complete.subjectsHint}
            placeholder={COPY.complete.subjectsPlaceholder}
            items={values.subjects}
            onItemsChange={(items) => setField("subjects", items)}
            draft={subjectDraft}
            onDraftChange={setSubjectDraft}
            disabled={submitting}
            error={errorText("subjects")}
            invalidItems={subjectItemErrors}
          />
          <GradeLevelPicker
            legend={COPY.complete.gradeLevels}
            hint={COPY.complete.gradeLevelsHint}
            value={values.gradeLevels}
            onChange={(value: GradeLevel[]) => setField("gradeLevels", value)}
            disabled={submitting}
            error={errorText("gradeLevels")}
          />
          <Input
            label={COPY.complete.yearsOfExperience}
            type="text"
            inputMode="numeric"
            name="yearsOfExperience"
            dir="ltr"
            className="text-right"
            autoComplete="off"
            placeholder={COPY.complete.yearsOfExperiencePlaceholder}
            value={values.yearsOfExperience}
            onChange={(event) => setField("yearsOfExperience", event.target.value)}
            error={errorText("yearsOfExperience")}
          />
          <Textarea
            label={COPY.complete.bio}
            name="bio"
            placeholder={COPY.complete.bioPlaceholder}
            hint={COPY.complete.bioHint}
            counter={COPY.complete.bioCounter(values.bio.trim().length)}
            maxLength={LIMITS.bio.max + 200}
            value={values.bio}
            onChange={(event) => setField("bio", event.target.value)}
            error={errorText("bio")}
          />
        </fieldset>

        <Button type="submit" loading={submitting} disabled={cooldown.active} className="w-full">
          {submitting ? COPY.complete.submitting : COPY.complete.submit}
        </Button>
        <p className="text-center text-xs text-muted">{COPY.complete.lostTokenNote}</p>
      </form>
    </div>
  );
}

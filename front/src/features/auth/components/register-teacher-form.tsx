"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { Alert, Button, Card, CardDescription, Input, Textarea } from "@/components/ui";
import { isApiError } from "@/lib/api-client";

import { registerTeacher } from "../api";
import { COPY } from "../copy";
import { focusFirstInvalid, useCountdown } from "../hooks";
import { API_ERROR_MESSAGES, fieldMessage, getErrorMessage } from "../messages";
import { ROUTES } from "../navigation";
import {
  issuesToFieldErrors,
  LIMITS,
  validateRegistration,
  type FieldErrors,
  type RegistrationFormValues,
} from "../validation";
import type { ApiErrorCode, ApiFieldIssue, GradeLevel } from "../types";
import { useAuth } from "./auth-provider";
import { GradeLevelPicker } from "./grade-level-picker";
import { GuestOnly } from "./route-guard";
import { ResendVerification } from "./resend-verification";
import { TagInput } from "./tag-input";

const emptyValues: RegistrationFormValues = {
  fullName: "",
  email: "",
  phone: "",
  password: "",
  confirmPassword: "",
  subjects: [],
  gradeLevels: [],
  yearsOfExperience: "",
  bio: "",
};

/** `/register/teacher` — contract §4.1, §7.4, §7.7. */
export function RegisterTeacherView() {
  return (
    <GuestOnly>
      <RegisterTeacherForm />
    </GuestOnly>
  );
}

function RegisterTeacherForm() {
  const router = useRouter();
  const { setPendingEmail } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);

  const [values, setValues] = useState<RegistrationFormValues>(emptyValues);
  const [subjectDraft, setSubjectDraft] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [bannerCode, setBannerCode] = useState<ApiErrorCode | null>(null);
  const [emailTaken, setEmailTaken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cooldown = useCountdown();

  function setField<K extends keyof RegistrationFormValues>(key: K, value: RegistrationFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    // Editing a field clears its own error (the server and the next submit will judge again).
    setFieldErrors((current) => {
      if (!(key in current) && !Object.keys(current).some((k) => k.startsWith(`${key}.`))) return current;
      return Object.fromEntries(Object.entries(current).filter(([k]) => k !== key && !k.startsWith(`${key}.`)));
    });
    if (key === "email") setEmailTaken(null);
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
    setEmailTaken(null);

    // A subject typed but not added yet still counts: nobody should lose it by pressing "create".
    const subjects = subjectDraft.trim() === "" ? values.subjects : [...values.subjects, subjectDraft];
    const { errors, payload } = validateRegistration({ ...values, subjects });
    setFieldErrors(errors);
    if (payload === null) {
      focusFirstInvalid(formRef.current);
      return;
    }

    setSubmitting(true);
    try {
      await registerTeacher(payload);
      // The address is kept in memory only, so the next page can show it. No token or password is stored anywhere.
      setPendingEmail(payload.email);
      router.replace(ROUTES.checkEmail);
    } catch (error) {
      handleError(error, payload.email);
      setSubmitting(false);
    }
  }

  function handleError(error: unknown, email: string) {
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
      case "EMAIL_ALREADY_REGISTERED":
        setEmailTaken(email);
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

  const subjectItemErrors = Object.keys(fieldErrors)
    .filter((key) => key.startsWith("subjects."))
    .map((key) => Number(key.split(".")[1]))
    .filter((index) => Number.isInteger(index));
  const emailError = emailTaken !== null ? API_ERROR_MESSAGES.EMAIL_ALREADY_REGISTERED : errorText("email");

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:py-14">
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

        <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-8">
          <fieldset className="space-y-4" disabled={submitting}>
            <legend className="mb-2 text-lg font-bold text-primary">{COPY.register.sectionAccount}</legend>
            <Input
              label={COPY.register.fullName}
              name="fullName"
              autoComplete="name"
              placeholder={COPY.register.fullNamePlaceholder}
              value={values.fullName}
              onChange={(event) => setField("fullName", event.target.value)}
              error={errorText("fullName")}
            />
            <div>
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
                value={values.email}
                onChange={(event) => setField("email", event.target.value)}
                error={emailError}
              />
              {emailTaken !== null && (
                <div className="mt-3 space-y-3 rounded-control bg-light-blue p-4">
                  <Link href={ROUTES.login} className="inline-block text-sm font-semibold text-primary underline">
                    {COPY.register.alreadyRegisteredLogin}
                  </Link>
                  <p className="text-sm font-semibold text-primary">{COPY.register.alreadyRegisteredResend}</p>
                  <ResendVerification email={emailTaken} />
                </div>
              )}
            </div>
            <Input
              label={COPY.register.phone}
              type="tel"
              name="phone"
              dir="ltr"
              className="text-right"
              autoComplete="tel"
              placeholder={COPY.register.phonePlaceholder}
              hint={COPY.register.phoneHint}
              value={values.phone}
              onChange={(event) => setField("phone", event.target.value)}
              error={errorText("phone")}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label={COPY.register.password}
                type="password"
                name="password"
                autoComplete="new-password"
                placeholder={COPY.register.passwordPlaceholder}
                hint={COPY.register.passwordHint}
                value={values.password}
                onChange={(event) => setField("password", event.target.value)}
                error={errorText("password")}
              />
              <Input
                label={COPY.register.confirmPassword}
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                placeholder={COPY.register.confirmPasswordPlaceholder}
                value={values.confirmPassword}
                onChange={(event) => setField("confirmPassword", event.target.value)}
                error={errorText("confirmPassword")}
              />
            </div>
          </fieldset>

          <fieldset className="space-y-4" disabled={submitting}>
            <legend className="mb-2 text-lg font-bold text-primary">{COPY.register.sectionProfessional}</legend>
            <TagInput
              label={COPY.register.subjects}
              hint={COPY.register.subjectsHint}
              placeholder={COPY.register.subjectsPlaceholder}
              items={values.subjects}
              onItemsChange={(items) => setField("subjects", items)}
              draft={subjectDraft}
              onDraftChange={setSubjectDraft}
              disabled={submitting}
              error={errorText("subjects")}
              invalidItems={subjectItemErrors}
            />
            <GradeLevelPicker
              legend={COPY.register.gradeLevels}
              hint={COPY.register.gradeLevelsHint}
              value={values.gradeLevels}
              onChange={(value: GradeLevel[]) => setField("gradeLevels", value)}
              disabled={submitting}
              error={errorText("gradeLevels")}
            />
            <Input
              label={COPY.register.yearsOfExperience}
              type="text"
              inputMode="numeric"
              name="yearsOfExperience"
              dir="ltr"
              className="text-right"
              autoComplete="off"
              placeholder={COPY.register.yearsOfExperiencePlaceholder}
              value={values.yearsOfExperience}
              onChange={(event) => setField("yearsOfExperience", event.target.value)}
              error={errorText("yearsOfExperience")}
            />
            <Textarea
              label={COPY.register.bio}
              name="bio"
              placeholder={COPY.register.bioPlaceholder}
              hint={COPY.register.bioHint}
              counter={COPY.register.bioCounter(values.bio.trim().length)}
              maxLength={LIMITS.bio.max + 200}
              value={values.bio}
              onChange={(event) => setField("bio", event.target.value)}
              error={errorText("bio")}
            />
          </fieldset>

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


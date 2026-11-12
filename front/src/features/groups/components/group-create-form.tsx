"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Card, Input, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { fieldErrorsFrom } from "@/features/auth/messages";
import { focusFirstInvalid } from "@/features/auth/hooks";
import { isApiError } from "@/lib/api-client";

import { createGroup } from "../api";
import { GROUPS_COPY } from "../copy";
import {
  checkGroupForm,
  classifyGroupFailure,
  detailsHref,
  GROUP_DESCRIPTION_MAX,
  GROUP_NAME_LIMITS,
  GROUP_ROUTES,
  groupDescriptionLength,
  groupNameLength,
  isAmbiguousCreateFailure,
} from "../groups";
import { groupErrorMessage } from "./error-message";

/**
 * `/teacher/groups/new`. The request is sent at most once per submit: a ref blocks a second submit before React
 * re-renders, the button is disabled while sending, and nothing is ever retried automatically. After an AMBIGUOUS
 * failure (network, server error) the group may exist: the teacher is told to check the list first.
 */
export function GroupCreateForm() {
  const router = useRouter();
  const { reportApiError } = useAuth();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<{ name?: string; description?: string }>({});
  const [failure, setFailure] = useState<{ message: string; ambiguous: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (inFlight.current) return;
    setFailure(null);
    const check = checkGroupForm(name, description);
    if (!check.ok) {
      setErrors({
        ...(check.errors.name ? { name: GROUPS_COPY.fields.name[check.errors.name] } : {}),
        ...(check.errors.description ? { description: GROUPS_COPY.fields.description[check.errors.description] } : {}),
      });
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { group } = await createGroup(check.body);
      router.push(`${detailsHref(group.id)}&created=1`);
      return; // keep the form disabled while navigating
    } catch (error) {
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyGroupFailure(error) : "generic";
      if (kind === "validation" && isApiError(error)) {
        const fields = fieldErrorsFrom(error);
        setErrors({ ...(fields.name ? { name: fields.name } : {}), ...(fields.description ? { description: fields.description } : {}) });
        focusFirstInvalid(formRef.current);
      } else {
        setFailure({ message: isAmbiguousCreateFailure(kind) ? GROUPS_COPY.form.ambiguous : groupErrorMessage(error), ambiguous: isAmbiguousCreateFailure(kind) });
      }
    }
    inFlight.current = false;
    setSubmitting(false);
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <Card className="space-y-6">
        <header className="space-y-2">
          <h1 className="text-2xl font-extrabold text-primary">{GROUPS_COPY.form.title}</h1>
          <p className="text-muted">{GROUPS_COPY.form.subtitle}</p>
        </header>

        <div aria-live="assertive">
          {failure && (
            <Alert variant="danger">
              <p>{failure.message}</p>
              {failure.ambiguous && (
                <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm" className="mt-3">
                  {GROUPS_COPY.form.checkList}
                </ButtonLink>
              )}
            </Alert>
          )}
        </div>

        <form ref={formRef} onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5" aria-busy={submitting || undefined}>
          <Input
            name="name"
            label={GROUPS_COPY.form.name}
            placeholder={GROUPS_COPY.form.namePlaceholder}
            hint={`${GROUPS_COPY.form.nameHint} ${GROUPS_COPY.form.counter(groupNameLength(name), GROUP_NAME_LIMITS.max)}`}
            {...(errors.name ? { error: errors.name } : {})}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (errors.name) setErrors((prev) => (prev.description ? { description: prev.description } : {}));
            }}
            disabled={submitting}
            required
            autoComplete="off"
          />
          <Textarea
            name="description"
            label={GROUPS_COPY.form.description}
            placeholder={GROUPS_COPY.form.descriptionPlaceholder}
            {...(errors.description ? { error: errors.description } : {})}
            counter={GROUPS_COPY.form.counter(groupDescriptionLength(description), GROUP_DESCRIPTION_MAX)}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              if (errors.description) setErrors((prev) => (prev.name ? { name: prev.name } : {}));
            }}
            disabled={submitting}
            rows={4}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={submitting} className="min-h-11">
              {submitting ? GROUPS_COPY.form.submitting : GROUPS_COPY.form.submit}
            </Button>
            <ButtonLink href={GROUP_ROUTES.list} variant="outline" className="min-h-11">
              {GROUPS_COPY.form.cancel}
            </ButtonLink>
          </div>
        </form>
      </Card>
    </div>
  );
}

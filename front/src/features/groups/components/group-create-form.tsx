"use client";

import { FolderPlus } from "lucide-react";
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
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <Card className="space-y-6 rounded-panel p-6 shadow-soft sm:p-8">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-gradient-soft text-primary ring-1 ring-secondary/15">
            <FolderPlus className="size-5" />
          </span>
          <div>
            <h1 tabIndex={-1} className="text-lg font-extrabold text-foreground outline-none sm:text-xl">
              {GROUPS_COPY.form.title}
            </h1>
            <p className="text-muted">{GROUPS_COPY.form.subtitle}</p>
          </div>
        </div>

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
          <div className="flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row">
            <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
              {submitting ? GROUPS_COPY.form.submitting : GROUPS_COPY.form.submit}
            </Button>
            <ButtonLink href={GROUP_ROUTES.list} variant="outline" className="min-h-11">
              {GROUPS_COPY.form.cancel}
            </ButtonLink>
          </div>
        </form>
      </Card>

      <aside aria-labelledby="group-next-title" className="rounded-panel border border-border bg-surface p-5 shadow-soft">
        <h2 id="group-next-title" className="font-extrabold text-foreground">
          {GROUPS_COPY.form.nextTitle}
        </h2>
        <ol className="mt-4 space-y-3">
          {GROUPS_COPY.form.nextSteps.map((step, index) => (
            <li key={step} className="flex items-start gap-3 text-sm leading-7 text-muted">
              <span aria-hidden="true" className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-light-blue text-xs font-extrabold text-primary">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}

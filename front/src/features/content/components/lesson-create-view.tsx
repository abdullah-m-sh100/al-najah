"use client";

import { ArrowRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Card, Input, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { createLesson } from "../api";
import { checkLessonForm, classifyContentFailure, CONTENT_LIMITS, descriptionLength, isContentId, teacherLessonEditHref, teacherLessonsHref, type ContentFieldCode } from "../content";
import { CONTENT_COPY } from "../copy";
import { contentErrorMessage } from "./content-ui";

const F = CONTENT_COPY.form;

/** `/teacher/groups/lessons/new?groupId=` — a new DRAFT lesson. One request per submit; never retried automatically. */
export function LessonCreateView() {
  const groupId = useSearchParams().get("groupId") ?? "";
  const router = useRouter();
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<Partial<Record<"title" | "description", ContentFieldCode>>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isContentId(groupId)) {
    return (
      <Card className="mx-auto max-w-2xl space-y-3">
        <h1 className="text-xl font-bold text-foreground">{CONTENT_COPY.teacher.notFoundTitle}</h1>
        <p className="text-muted">{CONTENT_COPY.teacher.notFoundBody}</p>
      </Card>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkLessonForm(title, description);
    if (!check.ok) {
      setErrors(check.errors);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { lesson } = await createLesson(groupId, check.body);
      router.push(`${teacherLessonEditHref(lesson.id)}&created=1`);
    } catch (error) {
      inFlight.current = false;
      setSubmitting(false);
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyContentFailure(error) : "generic";
      setBanner(kind === "network" || kind === "generic" ? F.ambiguous : contentErrorMessage(error));
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <ButtonLink href={teacherLessonsHref(groupId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {CONTENT_COPY.editor.backToLessons}
      </ButtonLink>
      <section className="space-y-6 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-7">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none">{F.newTitle}</h1>
          <p className="mt-1 text-muted">{F.newSubtitle}</p>
        </div>
        <div aria-live="polite">{banner && <Alert variant="danger">{banner}</Alert>}</div>
        <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-5">
          <Input
            label={F.title}
            name="title"
            placeholder={F.titlePlaceholder}
            hint={F.titleHint}
            value={title}
            maxLength={CONTENT_LIMITS.lessonTitle.max + 40}
            readOnly={submitting}
            onChange={(e) => {
              setTitle(e.target.value);
              setErrors((c) => ({ ...c, title: undefined }));
            }}
            error={errors.title ? F.errors.title[errors.title] : undefined}
          />
          <Textarea
            label={F.description}
            name="description"
            rows={5}
            placeholder={F.descriptionPlaceholder}
            counter={F.counter(descriptionLength(description), CONTENT_LIMITS.lessonDescription.max)}
            value={description}
            readOnly={submitting}
            onChange={(e) => {
              setDescription(e.target.value);
              setErrors((c) => ({ ...c, description: undefined }));
            }}
            error={errors.description ? F.errors.description[errors.description] : undefined}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
              {submitting ? F.creating : F.create}
            </Button>
            <ButtonLink href={teacherLessonsHref(groupId)} variant="outline" className="min-h-11">
              {F.cancel}
            </ButtonLink>
          </div>
        </form>
      </section>
    </div>
  );
}

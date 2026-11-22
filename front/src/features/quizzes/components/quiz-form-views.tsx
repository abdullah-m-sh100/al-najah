"use client";

import { ArrowRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, Button, ButtonLink, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { createQuiz, getTeacherQuiz, updateQuiz } from "../api";
import { QUIZ_COPY } from "../copy";
import { checkQuizDraft, classifyQuizFailure, draftFromQuiz, emptyDraft, errorsFromIssues, isQuizId, teacherQuizResultsHref, teacherQuizzesHref, type QuizDraft } from "../quizzes";
import type { QuizBody, TeacherQuiz } from "../types";
import { QuizEditor, type DraftErrors } from "./quiz-editor";
import { LoadError, NotFoundCard, quizErrorMessage } from "./quiz-ui";
import { useLoad } from "./use-load";

const F = QUIZ_COPY.form;

type Notice = { tone: "success" | "info" | "danger"; text: string };

/** Focus the first invalid control after a failed check (the same convention as the other forms). */
const focusFirstInvalid = (root: HTMLElement | null) => requestAnimationFrame(() => root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

/** Validation errors the server reported, or `null` when the failure is of another kind. */
function serverFieldErrors(error: unknown): DraftErrors | null {
  if (!isApiError(error) || error.code !== "VALIDATION_ERROR" || !Array.isArray(error.details)) return null;
  const issues = error.details as Array<{ path: string; code: string }>;
  const errors = errorsFromIssues(issues);
  return Object.keys(errors).length > 0 ? errors : null;
}

/** `/teacher/groups/quizzes/new?groupId=` — a new DRAFT quiz. One request per submit; never retried automatically. */
export function QuizCreateView() {
  const groupId = useSearchParams().get("groupId") ?? "";
  const router = useRouter();
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<QuizDraft>(emptyDraft);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isQuizId(groupId)) return <NotFoundCard title={QUIZ_COPY.teacher.notFoundTitle} body={QUIZ_COPY.teacher.notFoundBody} />;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkQuizDraft(draft);
    if (!check.ok) {
      setErrors(check.errors);
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { quiz } = await createQuiz(groupId, check.body);
      router.push(`${teacherQuizResultsHref(quiz.id)}&created=1`);
    } catch (error) {
      inFlight.current = false;
      setSubmitting(false);
      if (reportApiError(error)) return;
      const fields = serverFieldErrors(error);
      if (fields) {
        setErrors(fields);
        focusFirstInvalid(formRef.current);
        return;
      }
      const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
      setBanner(kind === "network" || kind === "generic" ? F.ambiguous : quizErrorMessage(error));
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={teacherQuizzesHref(groupId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {QUIZ_COPY.manage.backToQuizzes}
      </ButtonLink>
      <header>
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none">{F.newTitle}</h1>
        <p className="mt-1 leading-8 text-muted">{F.newSubtitle}</p>
      </header>
      <div aria-live="polite">{banner && <Alert variant="danger">{banner}</Alert>}</div>
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6">
        <QuizEditor draft={draft} setDraft={setDraft} errors={errors} clearError={(path) => setErrors((c) => (path in c ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== path)) : c))} readOnly={false} disabled={submitting} />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
            {submitting ? F.creating : F.create}
          </Button>
          <ButtonLink href={teacherQuizzesHref(groupId)} variant="outline" className="min-h-11">
            {F.cancel}
          </ButtonLink>
        </div>
      </form>
    </div>
  );
}

/** `/teacher/groups/quizzes/edit?id=` — loads the quiz, then edits it (read-only once locked). */
export function QuizEditView() {
  const quizId = useSearchParams().get("id") ?? "";
  const valid = isQuizId(quizId);
  const { current, reload } = useLoad(valid, quizId, (signal) => getTeacherQuiz(quizId, signal));

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={QUIZ_COPY.manage.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={QUIZ_COPY.common.notFoundTitle} body={QUIZ_COPY.common.notFoundBody} />
    ) : (
      <LoadError title={QUIZ_COPY.manage.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }
  // Keyed by the stored revision: a reload that brings a newer version rebuilds the form from it.
  return <EditForm key={`${current.data.quiz.id}:${current.data.quiz.revision}`} quiz={current.data.quiz} groupId={current.data.group.id} onReload={reload} />;
}

function EditForm({ quiz, groupId, onReload }: { quiz: TeacherQuiz; groupId: string; onReload: () => void }) {
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<QuizDraft>(() => draftFromQuiz(quiz));
  // What the server holds now (the stored quiz, then the last saved draft): "unsaved" means "different from this".
  const [baseline, setBaseline] = useState(() => JSON.stringify(draftFromQuiz(quiz)));
  const [revision, setRevision] = useState(quiz.revision);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<QuizBody | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const readOnly = quiz.locked;
  const dirty = !readOnly && JSON.stringify(draft) !== baseline;

  async function send(body: QuizBody, expected: number) {
    inFlight.current = true;
    setSubmitting(true);
    setNotice(null);
    setConflict(null);
    try {
      const { quiz: saved } = await updateQuiz(quiz.id, expected, body);
      setRevision(saved.revision);
      setBaseline(JSON.stringify(draft));
      setNotice({ tone: "success", text: F.saved });
    } catch (error) {
      if (reportApiError(error)) return;
      const fields = serverFieldErrors(error);
      if (fields) {
        setErrors(fields);
        focusFirstInvalid(formRef.current);
        return;
      }
      const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
      if (kind === "quiz_revision_conflict") setConflict(body);
      else if (kind === "quiz_locked") {
        setNotice({ tone: "info", text: F.lockedBody });
        onReload();
      } else if (kind === "not_found") onReload();
      else setNotice({ tone: "danger", text: kind === "network" || kind === "generic" ? F.ambiguous : quizErrorMessage(error) });
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current || readOnly) return;
    const check = checkQuizDraft(draft);
    if (!check.ok) {
      setErrors(check.errors);
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    await send(check.body, revision);
  }

  /** "Save my changes on the latest version": read the latest revision, then save the SAME draft against it. */
  async function keepMine() {
    if (!conflict || inFlight.current) return;
    inFlight.current = true;
    try {
      const latest = await getTeacherQuiz(quiz.id);
      if (latest.quiz.locked) {
        setConflict(null);
        setNotice({ tone: "info", text: F.lockedBody });
        onReload();
        return;
      }
      inFlight.current = false;
      await send(conflict, latest.quiz.revision);
    } catch (error) {
      inFlight.current = false;
      if (reportApiError(error)) return;
      setNotice({ tone: "danger", text: quizErrorMessage(error) });
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={teacherQuizzesHref(groupId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {QUIZ_COPY.manage.backToQuizzes}
      </ButtonLink>
      <header>
        <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{F.editTitle}</h1>
        <p className="mt-1 text-muted">{quiz.title}</p>
      </header>

      {readOnly && (
        <Alert variant="info" title={F.readOnlyTitle}>
          {F.readOnlyBody}
        </Alert>
      )}
      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>
      {conflict && (
        <Alert variant="danger" title={F.conflictTitle}>
          <p>{F.conflictBody}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" className="min-h-11" onClick={() => void keepMine()}>
              {F.conflictKeepMine}
            </Button>
            <Button variant="outline" size="sm" className="min-h-11" onClick={onReload}>
              {F.conflictLoadLatest}
            </Button>
          </div>
        </Alert>
      )}

      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6">
        <QuizEditor draft={draft} setDraft={setDraft} errors={errors} clearError={(path) => setErrors((c) => (path in c ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== path)) : c))} readOnly={readOnly} disabled={submitting} />
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
              {submitting ? F.saving : F.save}
            </Button>
            <ButtonLink href={teacherQuizResultsHref(quiz.id)} variant="outline" className="min-h-11">
              {F.cancel}
            </ButtonLink>
            {dirty && <span className="text-sm text-muted">{F.unsaved}</span>}
          </div>
        )}
      </form>
    </div>
  );
}

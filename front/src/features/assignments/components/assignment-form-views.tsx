"use client";

import { ArrowRight, Lock } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";

import { Alert, Button, ButtonLink, Input, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LoadError, NotFoundCard, quizErrorMessage } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { createAssignment, getTeacherAssignment, updateAssignment } from "../api";
import {
  ASSIGNMENT_LIMITS,
  checkAssignmentDraft,
  classifyAssignmentFailure,
  draftFromAssignment,
  emptyAssignmentDraft,
  errorsFromIssues,
  isAssignmentId,
  teacherAssignmentResultsHref,
  teacherAssignmentsHref,
  textLength,
  type AssignmentDraft,
  type AssignmentFieldCode,
} from "../assignments";
import { assignmentFieldMessage, ASSIGNMENT_COPY } from "../copy";
import type { AssignmentBody, SubmissionMode, TeacherAssignment } from "../types";

const F = ASSIGNMENT_COPY.form;
const MODES: SubmissionMode[] = ["text", "pdf", "text_or_pdf"];

type Errors = Record<string, AssignmentFieldCode>;
type Notice = { tone: "success" | "info" | "danger"; text: string };

const focusFirstInvalid = (root: HTMLElement | null) => requestAnimationFrame(() => root?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
const without = (errors: Errors, key: string): Errors => (key in errors ? Object.fromEntries(Object.entries(errors).filter(([k]) => k !== key)) : errors);

/** Validation errors the server reported, or `null` when the failure is of another kind. */
function serverFieldErrors(error: unknown): Errors | null {
  if (!isApiError(error) || error.code !== "VALIDATION_ERROR" || !Array.isArray(error.details)) return null;
  const errors = errorsFromIssues(error.details as Array<{ path: string; code: string }>);
  return Object.keys(errors).length > 0 ? errors : null;
}

/** The fields of the assignment form. `frozen` (a submission exists): the type and the maximum score cannot change. */
function AssignmentFields({
  draft,
  setDraft,
  errors,
  setErrors,
  frozen,
  disabled,
}: {
  draft: AssignmentDraft;
  setDraft: Dispatch<SetStateAction<AssignmentDraft>>;
  errors: Errors;
  setErrors: Dispatch<SetStateAction<Errors>>;
  frozen: boolean;
  disabled: boolean;
}) {
  const err = (key: string) => (errors[key] ? assignmentFieldMessage(key, errors[key]) : undefined);
  const set = (key: keyof AssignmentDraft, value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((c) => without(c, key));
  };
  return (
    <div className="space-y-5">
      <Input label={F.title} name="title" placeholder={F.titlePlaceholder} hint={F.titleHint} value={draft.title} maxLength={ASSIGNMENT_LIMITS.title.max + 40} readOnly={disabled} onChange={(e) => set("title", e.target.value)} error={err("title")} />
      <Textarea
        label={F.instructions}
        name="instructions"
        rows={5}
        placeholder={F.instructionsPlaceholder}
        counter={F.counter(textLength(draft.instructions), ASSIGNMENT_LIMITS.instructions.max)}
        value={draft.instructions}
        readOnly={disabled}
        onChange={(e) => set("instructions", e.target.value)}
        error={err("instructions")}
      />
      <fieldset className="space-y-2" disabled={frozen || disabled}>
        <legend className="flex items-center gap-2 text-sm font-semibold">
          {F.mode}
          {frozen && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-subtle">
              <Lock aria-hidden="true" className="size-3.5" />
              {F.lockedNote}
            </span>
          )}
        </legend>
        {MODES.map((value) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border border-border p-3 has-[:checked]:border-secondary has-[:checked]:bg-light-blue has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70">
            <input type="radio" name="submissionMode" value={value} checked={draft.submissionMode === value} onChange={() => set("submissionMode", value)} className="mt-1.5 size-4 accent-primary" />
            <span>
              <span className="block font-semibold">{ASSIGNMENT_COPY.mode[value]}</span>
              <span className="block text-sm text-muted">{ASSIGNMENT_COPY.modeHint[value]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Input label={F.maxScore} name="maxScore" inputMode="numeric" hint={frozen ? F.lockedNote : F.maxScoreHint} value={draft.maxScore} readOnly={frozen || disabled} onChange={(e) => set("maxScore", e.target.value)} error={err("maxScore")} />
        <Input label={F.dueAt} name="dueAt" type="datetime-local" hint={F.dueHint} value={draft.dueAt} readOnly={disabled} onChange={(e) => set("dueAt", e.target.value)} error={err("dueAt")} />
      </div>
    </div>
  );
}

/** `/teacher/groups/assignments/new?groupId=` — a new DRAFT assignment. One request per submit; never retried automatically. */
export function AssignmentCreateView() {
  const groupId = useSearchParams().get("groupId") ?? "";
  const router = useRouter();
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<AssignmentDraft>(emptyAssignmentDraft);
  const [errors, setErrors] = useState<Errors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!isAssignmentId(groupId)) return <NotFoundCard title={ASSIGNMENT_COPY.teacher.notFoundTitle} body={ASSIGNMENT_COPY.teacher.notFoundBody} />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkAssignmentDraft(draft);
    if (!check.ok) {
      setErrors(check.errors);
      focusFirstInvalid(formRef.current);
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { assignment } = await createAssignment(groupId, check.body);
      router.push(`${teacherAssignmentResultsHref(assignment.id)}&created=1`);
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
      const kind = isApiError(error) ? classifyAssignmentFailure(error) : "generic";
      setBanner(kind === "network" || kind === "generic" ? F.ambiguous : quizErrorMessage(error));
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={teacherAssignmentsHref(groupId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {ASSIGNMENT_COPY.manage.backToAssignments}
      </ButtonLink>
      <header>
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none">{F.newTitle}</h1>
        <p className="mt-1 leading-8 text-muted">{F.newSubtitle}</p>
      </header>
      <div aria-live="polite">{banner && <Alert variant="danger">{banner}</Alert>}</div>
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-7">
        <AssignmentFields draft={draft} setDraft={setDraft} errors={errors} setErrors={setErrors} frozen={false} disabled={submitting} />
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
            {submitting ? F.creating : F.create}
          </Button>
          <ButtonLink href={teacherAssignmentsHref(groupId)} variant="outline" className="min-h-11">
            {F.cancel}
          </ButtonLink>
        </div>
      </form>
    </div>
  );
}

/** `/teacher/groups/assignments/edit?id=` — loads the assignment, then edits it (type and score frozen once locked). */
export function AssignmentEditView() {
  const id = useSearchParams().get("id") ?? "";
  const valid = isAssignmentId(id);
  const { current, reload } = useLoad(valid, id, (signal) => getTeacherAssignment(id, signal));

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={ASSIGNMENT_COPY.manage.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={ASSIGNMENT_COPY.common.notFoundTitle} body={ASSIGNMENT_COPY.common.notFoundBody} />
    ) : (
      <LoadError title={ASSIGNMENT_COPY.manage.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }
  // Keyed by the stored revision: a reload that brings a newer version rebuilds the form from it.
  return <EditForm key={`${current.data.assignment.id}:${current.data.assignment.revision}`} assignment={current.data.assignment} groupId={current.data.group.id} onReload={reload} />;
}

function EditForm({ assignment, groupId, onReload }: { assignment: TeacherAssignment; groupId: string; onReload: () => void }) {
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [draft, setDraft] = useState<AssignmentDraft>(() => draftFromAssignment(assignment));
  const [baseline, setBaseline] = useState(() => JSON.stringify(draftFromAssignment(assignment)));
  const [revision, setRevision] = useState(assignment.revision);
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [conflict, setConflict] = useState<AssignmentBody | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const frozen = assignment.locked;
  const dirty = JSON.stringify(draft) !== baseline;

  async function send(body: AssignmentBody, expected: number) {
    inFlight.current = true;
    setSubmitting(true);
    setNotice(null);
    setConflict(null);
    try {
      const { assignment: saved } = await updateAssignment(assignment.id, expected, body);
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
      const kind = isApiError(error) ? classifyAssignmentFailure(error) : "generic";
      if (kind === "revision_conflict") setConflict(body);
      else if (kind === "locked") {
        setNotice({ tone: "info", text: F.lockedBody });
        onReload();
      } else if (kind === "not_found") onReload();
      else setNotice({ tone: "danger", text: kind === "network" || kind === "generic" ? F.ambiguous : quizErrorMessage(error) });
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const check = checkAssignmentDraft(draft);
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
      const latest = await getTeacherAssignment(assignment.id);
      inFlight.current = false;
      const body: AssignmentBody = latest.assignment.locked ? { ...conflict, submissionMode: latest.assignment.submissionMode, maxScore: latest.assignment.maxScore } : conflict;
      await send(body, latest.assignment.revision);
    } catch (error) {
      inFlight.current = false;
      if (reportApiError(error)) return;
      setNotice({ tone: "danger", text: quizErrorMessage(error) });
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={teacherAssignmentsHref(groupId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {ASSIGNMENT_COPY.manage.backToAssignments}
      </ButtonLink>
      <header>
        <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{F.editTitle}</h1>
        <p className="mt-1 text-muted">{assignment.title}</p>
      </header>
      {frozen && (
        <Alert variant="info" title={F.lockedTitle}>
          {F.lockedBody}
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
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-6 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-7">
        <AssignmentFields draft={draft} setDraft={setDraft} errors={errors} setErrors={setErrors} frozen={frozen} disabled={submitting} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={submitting} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
            {submitting ? F.saving : F.save}
          </Button>
          <ButtonLink href={teacherAssignmentResultsHref(assignment.id)} variant="outline" className="min-h-11">
            {F.cancel}
          </ButtonLink>
          {dirty && <span className="text-sm text-muted">{F.unsaved}</span>}
        </div>
      </form>
    </div>
  );
}

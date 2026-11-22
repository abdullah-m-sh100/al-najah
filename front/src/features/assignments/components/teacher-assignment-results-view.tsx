"use client";

import { ArrowRight, ChevronLeft, ChevronRight, Download, ExternalLink, Lock, PencilLine, Send, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { Alert, Badge, Button, ButtonLink, Input, Spinner, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LoadError, NotFoundCard, quizErrorMessage } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { getTeacherAssignment, getTeacherSubmission, gradeSubmission, listTeacherSubmissions, publishAssignment, teacherFileUrl } from "../api";
import {
  ASSIGNMENT_LIMITS,
  checkGradeForm,
  classifyAssignmentFailure,
  errorsFromIssues,
  formatAssignmentDateTime,
  formatBytes,
  isAssignmentId,
  percentLabel,
  teacherAssignmentEditHref,
  teacherAssignmentsHref,
  textLength,
  type AssignmentFieldCode,
} from "../assignments";
import { ASSIGNMENT_COPY, gradeFieldMessage } from "../copy";
import type { TeacherAssignment, TeacherSubmission, TeacherSubmissionRow } from "../types";
import { AssignmentStatusBadge, dueLine, ModeBadge } from "./assignment-ui";

const M = ASSIGNMENT_COPY.manage;

type Notice = { tone: "success" | "info" | "danger"; text: string };
type Errors = Record<string, AssignmentFieldCode>;
const without = (errors: Errors, key: string): Errors => (key in errors ? Object.fromEntries(Object.entries(errors).filter(([k]) => k !== key)) : errors);

/**
 * `/teacher/groups/assignments/results?id=<assignmentId>` — one own assignment: summary, publication, participation, the
 * submissions and the grading panel (contract §10). Publication is confirmed in a dialog, sent once and never retried
 * automatically; a conflict reloads. Must be rendered inside `<Suspense>`.
 */
export function TeacherAssignmentResultsView() {
  const search = useSearchParams();
  const assignmentId = search.get("id") ?? "";
  const valid = isAssignmentId(assignmentId);
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(search.get("created") === "1" ? { tone: "success", text: ASSIGNMENT_COPY.form.created } : null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const assignment = useLoad(valid, assignmentId, (signal) => getTeacherAssignment(assignmentId, signal));
  const submissions = useLoad(valid, `${assignmentId}|${page}`, (signal) => listTeacherSubmissions(assignmentId, page, signal));
  const reloadAll = () => {
    assignment.reload();
    submissions.reload();
  };

  async function publish(target: TeacherAssignment) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      await publishAssignment(target.id, target.revision);
      setNotice({ tone: "success", text: M.published(target.title) });
      setConfirming(false);
      reloadAll();
    } catch (error) {
      if (reportApiError(error)) return setConfirming(false);
      const kind = isApiError(error) ? classifyAssignmentFailure(error) : "generic";
      if (kind === "revision_conflict" || kind === "status_conflict" || kind === "not_found") {
        setNotice({ tone: "info", text: kind === "status_conflict" ? M.alreadyPublished : M.stale });
        setConfirming(false);
        reloadAll();
      } else setDialogError(quizErrorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (assignment.current?.kind === "error" && assignment.current.failure === "not_found") {
    return <NotFoundCard title={ASSIGNMENT_COPY.common.notFoundTitle} body={ASSIGNMENT_COPY.common.notFoundBody} />;
  }

  const data = assignment.current?.kind === "ready" ? assignment.current.data : null;
  const a = data?.assignment ?? null;
  const list = submissions.current?.kind === "ready" ? submissions.current.data : null;

  return (
    <div className="space-y-6">
      <ButtonLink href={data ? teacherAssignmentsHref(data.group.id) : "/teacher/groups"} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {M.backToAssignments}
      </ButtonLink>

      {assignment.current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={M.loading} />
        </div>
      )}
      {assignment.current?.kind === "error" && <LoadError title={M.loadFailed} message={assignment.current.message} failure={assignment.current.failure} onRetry={reloadAll} />}

      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>

      {a && (
        <>
          <header className="space-y-3 rounded-panel border border-border bg-gradient-soft p-5 shadow-soft sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-2">
                <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{a.title}</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <AssignmentStatusBadge status={a.status} />
                  <ModeBadge mode={a.submissionMode} />
                  {a.status === "published" && a.closed && <Badge variant="danger" className="whitespace-nowrap">{ASSIGNMENT_COPY.common.closed}</Badge>}
                  {a.locked && (
                    <span className="inline-flex items-center gap-1 text-sm text-subtle" title={ASSIGNMENT_COPY.teacher.lockedHint}>
                      <Lock aria-hidden="true" className="size-4" />
                      {ASSIGNMENT_COPY.teacher.locked}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <ButtonLink href={teacherAssignmentEditHref(a.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
                  <PencilLine aria-hidden="true" className="size-4" />
                  {ASSIGNMENT_COPY.teacher.edit}
                </ButtonLink>
                {a.status === "draft" && (
                  <Button
                    className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto"
                    onClick={() => {
                      setDialogError(null);
                      setConfirming(true);
                    }}
                  >
                    <Send aria-hidden="true" className="size-4" />
                    {M.publish}
                  </Button>
                )}
              </div>
            </div>
            {a.instructions && <p className="leading-8 break-words whitespace-pre-line text-muted">{a.instructions}</p>}
            <p className="text-sm text-subtle">
              {ASSIGNMENT_COPY.common.maxScore(a.maxScore)} · {dueLine(a.dueAt)}
            </p>
          </header>

          <section aria-labelledby="participation" className="space-y-3">
            <h2 id="participation" className="text-lg font-extrabold text-foreground">{M.participationTitle}</h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label={M.members} value={a.members} />
              <Stat label={M.submitted} value={a.participation.submissions} />
              <Stat label={M.graded} value={a.participation.graded} />
              <Stat label={M.notSubmitted} value={Math.max(0, a.members - a.participation.submissions)} />
            </dl>
          </section>

          <section aria-labelledby="submissions" className="space-y-3">
            <h2 id="submissions" className="text-lg font-extrabold text-foreground">{M.submissionsTitle}</h2>
            {submissions.current === null && (
              <div className="flex justify-center py-8">
                <Spinner label={M.loading} />
              </div>
            )}
            {submissions.current?.kind === "error" && <LoadError title={M.loadFailed} message={submissions.current.message} failure={submissions.current.failure} onRetry={submissions.reload} />}
            {list && list.pagination.total === 0 && <p className="rounded-control border border-dashed border-border bg-surface p-5 text-muted">{M.noSubmissions}</p>}
            {list && list.submissions.length > 0 && (
              <ul aria-label={M.submissionsLabel} className="space-y-3">
                {list.submissions.map((row) => (
                  <SubmissionRow key={row.id} row={row} open={open === row.id} onToggle={() => setOpen((c) => (c === row.id ? null : row.id))}>
                    <SubmissionPanel assignmentId={a.id} submissionId={row.id} maxScore={a.maxScore} onChanged={submissions.reload} />
                  </SubmissionRow>
                ))}
              </ul>
            )}
            {list && list.pagination.totalPages > 1 && (
              <nav aria-label={ASSIGNMENT_COPY.common.pagination} className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronRight aria-hidden="true" className="size-4" />
                  {ASSIGNMENT_COPY.common.previous}
                </Button>
                <span className="text-sm text-muted">{ASSIGNMENT_COPY.common.pageOf(page, list.pagination.totalPages)}</span>
                <Button variant="outline" size="sm" className="min-h-11" disabled={page >= list.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                  {ASSIGNMENT_COPY.common.next}
                  <ChevronLeft aria-hidden="true" className="size-4" />
                </Button>
              </nav>
            )}
          </section>

          <ConfirmDialog
            open={confirming}
            title={M.publishTitle}
            description={M.publishBody(a.title)}
            confirmLabel={M.publishConfirm}
            busyLabel={M.publishing}
            busy={busy}
            error={dialogError}
            onConfirm={() => void publish(a)}
            onCancel={() => !busy && setConfirming(false)}
          />
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col-reverse rounded-panel border border-border bg-surface p-4 text-center shadow-soft">
      <dt className="mt-1 text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-extrabold text-primary tabular-nums">{value}</dd>
    </div>
  );
}

function SubmissionRow({ row, open, onToggle, children }: { row: TeacherSubmissionRow; open: boolean; onToggle: () => void; children: ReactNode }) {
  const graded = row.status === "graded";
  return (
    <li className="rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-lg font-extrabold break-words text-foreground">{row.student.fullName}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={graded ? "accent" : "info"} className="whitespace-nowrap">{ASSIGNMENT_COPY.submissionStatus[row.status]}</Badge>
            {row.hasText && <span className="text-subtle">{M.hasText}</span>}
            {row.hasFile && <span className="text-subtle">{M.hasFile}</span>}
          </div>
          <p className="text-sm text-subtle">
            {ASSIGNMENT_COPY.common.submittedAt}: <time dateTime={row.submittedAt}>{formatAssignmentDateTime(row.submittedAt)}</time>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 md:justify-end">
          {row.grade && (
            <p className="text-sm font-bold text-foreground tabular-nums">
              {M.colGrade}: {ASSIGNMENT_COPY.common.score(row.grade.score, row.grade.maxScore)} · {percentLabel(row.grade.percent)}
            </p>
          )}
          <Button variant="outline" size="sm" className="min-h-11" aria-expanded={open} onClick={onToggle}>
            {open ? <X aria-hidden="true" className="size-4" /> : null}
            {open ? M.close : M.open}
            <span className="sr-only">: {row.student.fullName}</span>
          </Button>
        </div>
      </div>
      {open && <div className="mt-4 space-y-4 border-t border-border pt-4">{children}</div>}
    </li>
  );
}

/** One submission: the student's text and PDF, and the grade form (a regrade is the same form). */
function SubmissionPanel({ assignmentId, submissionId, maxScore, onChanged }: { assignmentId: string; submissionId: string; maxScore: number; onChanged: () => void }) {
  const { current, reload } = useLoad(true, `${assignmentId}|${submissionId}`, (signal) => getTeacherSubmission(assignmentId, submissionId, signal));
  // The notice lives HERE: after a save the form is rebuilt from the new revision, which would otherwise erase it.
  const [notice, setNotice] = useState<Notice | null>(null);
  const refresh = () => {
    reload();
    onChanged();
  };
  if (current === null) {
    return (
      <div className="flex justify-center py-6">
        <Spinner label={M.loading} />
      </div>
    );
  }
  if (current.kind === "error") return <LoadError title={M.detailFailed} message={current.message} failure={current.failure} onRetry={reload} />;
  const s = current.data.submission;
  return (
    <div className="space-y-4">
      <h3 className="font-extrabold text-foreground">{M.detailsTitle}: {s.student.fullName}</h3>
      <section aria-label={M.textTitle} className="space-y-1.5">
        <h4 className="text-sm font-bold text-subtle">{M.textTitle}</h4>
        {s.text ? <p className="rounded-control border border-border bg-background p-3 leading-8 break-words whitespace-pre-wrap text-foreground">{s.text}</p> : <p className="text-sm text-muted">{M.noText}</p>}
      </section>
      <section aria-label={M.fileTitle} className="space-y-1.5">
        <h4 className="text-sm font-bold text-subtle">{M.fileTitle}</h4>
        {s.file ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="break-all text-sm text-foreground">
              {s.file.fileName} · {formatBytes(s.file.sizeBytes)}
            </span>
            <a href={teacherFileUrl(assignmentId, submissionId, false)} target="_blank" rel="noopener noreferrer" aria-label={M.viewLabel(s.file.fileName)} className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-primary/30 px-3 text-sm font-semibold text-primary hover:bg-light-blue">
              <ExternalLink aria-hidden="true" className="size-4" />
              {M.view}
            </a>
            <a href={teacherFileUrl(assignmentId, submissionId, true)} aria-label={M.downloadLabel(s.file.fileName)} className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-primary/30 px-3 text-sm font-semibold text-primary hover:bg-light-blue">
              <Download aria-hidden="true" className="size-4" />
              {M.download}
            </a>
          </div>
        ) : (
          <p className="text-sm text-muted">{M.noFile}</p>
        )}
      </section>
      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>
      <GradeForm key={`${s.revision}:${s.gradeRevision}`} assignmentId={assignmentId} submission={s} maxScore={maxScore} onResult={(n) => setNotice(n)} onRefresh={refresh} />
    </div>
  );
}

function GradeForm({ assignmentId, submission, maxScore, onResult, onRefresh }: { assignmentId: string; submission: TeacherSubmission; maxScore: number; onResult: (notice: Notice | null) => void; onRefresh: () => void }) {
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [scoreText, setScoreText] = useState(submission.grade ? String(submission.grade.score) : "");
  const [feedback, setFeedback] = useState(submission.feedback ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const regrading = submission.status === "graded";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    onResult(null);
    const check = checkGradeForm({ scoreText, feedback, maxScore, revision: submission.revision, gradeRevision: submission.gradeRevision });
    if (!check.ok) {
      setErrors(check.errors);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSaving(true);
    try {
      await gradeSubmission(assignmentId, submission.id, check.body);
      onResult({ tone: "success", text: M.gradeSaved });
      onRefresh();
    } catch (error) {
      inFlight.current = false;
      setSaving(false);
      if (reportApiError(error)) return;
      if (isApiError(error) && error.code === "VALIDATION_ERROR" && Array.isArray(error.details)) {
        const fields = errorsFromIssues(error.details as Array<{ path: string; code: string }>);
        if (Object.keys(fields).length > 0) {
          setErrors(fields);
          return;
        }
      }
      const kind = isApiError(error) ? classifyAssignmentFailure(error) : "generic";
      if (kind === "grade_conflict" || kind === "submission_conflict") {
        onResult({ tone: "info", text: kind === "grade_conflict" ? M.gradeConflict : M.submissionChanged });
        onRefresh();
      } else if (kind === "not_found") onRefresh();
      else onResult({ tone: "danger", text: kind === "network" || kind === "generic" ? M.ambiguous : quizErrorMessage(error) });
    }
  }

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4 rounded-control border border-border bg-background p-4" aria-label={M.gradeTitle}>
      <h4 className="font-extrabold text-foreground">{M.gradeTitle}</h4>
      <Input
        label={M.score}
        name="score"
        inputMode="numeric"
        hint={M.scoreHint(maxScore)}
        value={scoreText}
        readOnly={saving}
        className="sm:max-w-40"
        onChange={(e) => {
          setScoreText(e.target.value);
          setErrors((c) => without(c, "score"));
        }}
        error={errors.score ? gradeFieldMessage("score", errors.score) : undefined}
      />
      <Textarea
        label={M.feedback}
        name="feedback"
        rows={4}
        hint={M.feedbackHint}
        counter={ASSIGNMENT_COPY.form.counter(textLength(feedback), ASSIGNMENT_LIMITS.feedback.max)}
        value={feedback}
        readOnly={saving}
        onChange={(e) => {
          setFeedback(e.target.value);
          setErrors((c) => without(c, "feedback"));
        }}
        error={errors.feedback ? gradeFieldMessage("feedback", errors.feedback) : undefined}
      />
      {regrading && <p className="text-sm text-muted">{M.regradeNote}</p>}
      <Button type="submit" loading={saving} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
        {saving ? M.savingGrade : M.saveGrade}
      </Button>
    </form>
  );
}

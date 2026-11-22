"use client";

import { ArrowRight, Download, ExternalLink, FileUp, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LoadError, NotFoundCard, quizErrorMessage } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { getStudentAssignment, studentFileUrl, submitText, uploadSubmissionPdf } from "../api";
import {
  ASSIGNMENT_LIMITS,
  canReplace,
  canSubmit,
  checkPdfFile,
  checkSubmissionText,
  classifyAssignmentFailure,
  formatAssignmentDateTime,
  formatBytes,
  hasPdfSignature,
  isAssignmentId,
  modeAllowsPdf,
  modeAllowsText,
  percentLabel,
  progressPercent,
  studentGroupAssignmentsHref,
  textLength,
  type AssignmentFailureKind,
} from "../assignments";
import { ASSIGNMENT_COPY } from "../copy";
import type { StudentAssignment } from "../types";
import { dueLine, ModeBadge } from "./assignment-ui";

const V = ASSIGNMENT_COPY.view;

type Notice = { tone: "success" | "info" | "danger"; text: string };

/** The Arabic text of a failed WRITE, by kind. A network failure is never "success": the outcome is unknown. */
function failureNotice(kind: AssignmentFailureKind, error: unknown): Notice {
  switch (kind) {
    case "closed":
      return { tone: "info", text: V.closedBody };
    case "graded":
      return { tone: "info", text: V.gradedNow };
    case "submission_conflict":
      return { tone: "info", text: V.conflict };
    case "network":
    case "generic":
      return { tone: "danger", text: V.ambiguous };
    default:
      return { tone: "danger", text: quizErrorMessage(error) };
  }
}

/** Failures after which the page must read the submission again (it changed, closed or was graded elsewhere). */
const reloadsAfter = (kind: AssignmentFailureKind): boolean => kind === "closed" || kind === "graded" || kind === "submission_conflict" || kind === "not_found";

/**
 * `/student/assignments/view?id=<assignmentId>` — the instructions, the student's ONE submission and the result. The page
 * offers a write only while the server would accept it (published, before the deadline, ungraded); the server decides again
 * and its answer always wins. A write is sent once and never retried automatically. Must be inside `<Suspense>`.
 */
export function StudentAssignmentView() {
  const id = useSearchParams().get("id") ?? "";
  const valid = isAssignmentId(id);
  const { current, reload } = useLoad(valid, id, (signal) => getStudentAssignment(id, signal));
  // The notice lives here: a reload (after a save) rebuilds the page below, which would erase a notice kept inside it.
  const [notice, setNotice] = useState<Notice | null>(null);

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={V.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={ASSIGNMENT_COPY.common.notFoundTitle} body={ASSIGNMENT_COPY.common.notFoundBody}>
        <ButtonLink href="/student" variant="outline" size="sm" className="min-h-11">
          {ASSIGNMENT_COPY.student.back}
        </ButtonLink>
      </NotFoundCard>
    ) : (
      <LoadError title={V.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }
  return <AssignmentPage key={`${current.key}`} assignment={current.data.assignment} notice={notice} onNotice={setNotice} onReload={reload} />;
}

function AssignmentPage({ assignment: a, notice, onNotice, onReload }: { assignment: StudentAssignment; notice: Notice | null; onNotice: (n: Notice | null) => void; onReload: () => void }) {
  const s = a.submission;
  const editable = canSubmit(a) || canReplace(a);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={studentGroupAssignmentsHref(a.group.id)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {V.backToAssignments}
      </ButtonLink>

      <header className="space-y-3 rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
        <p className="text-sm font-semibold break-words text-subtle">{a.group.name}</p>
        <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{a.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <ModeBadge mode={a.submissionMode} />
          {ASSIGNMENT_COPY.common.maxScore(a.maxScore)}
        </div>
        <p className="text-sm text-subtle">{dueLine(a.dueAt)}</p>
      </header>

      <div aria-live="polite" role="status" className="space-y-3">
        {notice && <Alert variant={notice.tone}>{notice.text}</Alert>}
        {a.closed && !s && <Alert variant="info" title={V.closedTitle}>{V.closedUnsubmitted}</Alert>}
        {a.closed && s?.status === "submitted" && <Alert variant="info" title={V.closedTitle}>{V.closedBody}</Alert>}
        {s?.status === "graded" && <Alert variant="success" title={V.gradedTitle}>{V.gradedBody}</Alert>}
      </div>

      {a.instructions && (
        <section aria-labelledby="instructions" className="space-y-2 rounded-panel border border-border bg-surface p-5 shadow-soft">
          <h2 id="instructions" className="text-lg font-extrabold text-foreground">{V.instructions}</h2>
          <p className="leading-8 break-words whitespace-pre-line text-muted">{a.instructions}</p>
        </section>
      )}

      <section aria-labelledby="rules" className="space-y-2 rounded-panel border border-border bg-surface p-5 shadow-soft">
        <h2 id="rules" className="text-lg font-extrabold text-foreground">{V.rulesTitle}</h2>
        <ul className="list-disc space-y-1.5 ps-5 leading-8 text-muted">
          <li>{V.rules.oneSubmission}</li>
          <li>{a.dueAt ? V.rules.deadline(formatAssignmentDateTime(a.dueAt)) : V.rules.noDeadline}</li>
          {modeAllowsPdf(a.submissionMode) && <li>{V.rules.pdf}</li>}
          <li>{V.rules.maxScore(a.maxScore)}</li>
        </ul>
      </section>

      <section aria-labelledby="current" className="space-y-3 rounded-panel border border-border bg-surface p-5 shadow-soft">
        <h2 id="current" className="text-lg font-extrabold text-foreground">{V.currentTitle}</h2>
        {s ? (
          <div className="space-y-3">
            <p className="text-sm text-subtle">
              {ASSIGNMENT_COPY.common.submittedAt}: <time dateTime={s.submittedAt}>{formatAssignmentDateTime(s.submittedAt)}</time>
              {s.replacedAt && (
                <>
                  {" · "}
                  {ASSIGNMENT_COPY.common.replacedAt}: <time dateTime={s.replacedAt}>{formatAssignmentDateTime(s.replacedAt)}</time>
                </>
              )}
            </p>
            {s.text !== null && (
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-subtle">{V.currentText}</h3>
                <p className="rounded-control border border-border bg-background p-3 leading-8 break-words whitespace-pre-wrap text-foreground">{s.text}</p>
              </div>
            )}
            {s.file && (
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-subtle">{V.currentFile}</h3>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="break-all text-sm text-foreground">
                    {s.file.fileName} · {formatBytes(s.file.sizeBytes)}
                  </span>
                  <a href={studentFileUrl(a.id, false)} target="_blank" rel="noopener noreferrer" aria-label={V.viewFileLabel(s.file.fileName)} className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-primary/30 px-3 text-sm font-semibold text-primary hover:bg-light-blue">
                    <ExternalLink aria-hidden="true" className="size-4" />
                    {V.viewFile}
                  </a>
                  <a href={studentFileUrl(a.id, true)} aria-label={V.downloadFileLabel(s.file.fileName)} className="inline-flex min-h-11 items-center gap-1.5 rounded-control border border-primary/30 px-3 text-sm font-semibold text-primary hover:bg-light-blue">
                    <Download aria-hidden="true" className="size-4" />
                    {V.downloadFile}
                  </a>
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-muted">{V.noSubmission}</p>
        )}
      </section>

      {s && (
        <section aria-labelledby="grade" className="space-y-3 rounded-panel border border-border bg-surface p-5 shadow-soft">
          <h2 id="grade" className="text-lg font-extrabold text-foreground">{V.gradeTitle}</h2>
          {s.grade ? (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-panel border border-accent/40 bg-accent-soft p-4 text-center">
                  <p className="text-sm font-semibold text-accent-strong">{V.scoreLabel}</p>
                  <p className="mt-1 text-3xl font-extrabold text-accent-strong tabular-nums">{ASSIGNMENT_COPY.common.score(s.grade.score, s.grade.maxScore)}</p>
                </div>
                <div className="rounded-panel border border-border bg-background p-4 text-center">
                  <p className="text-sm font-semibold text-subtle">{V.percentLabel}</p>
                  <p className="mt-1 text-3xl font-extrabold text-primary tabular-nums">{percentLabel(s.grade.percent)}</p>
                </div>
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-subtle">{V.feedbackTitle}</h3>
                {s.grade.feedback ? <p className="rounded-control border border-border bg-background p-3 leading-8 break-words whitespace-pre-wrap text-foreground">{s.grade.feedback}</p> : <p className="text-sm text-muted">{V.noFeedback}</p>}
              </div>
              <p className="text-sm text-subtle">
                {V.gradedAt}: <time dateTime={s.grade.gradedAt}>{formatAssignmentDateTime(s.grade.gradedAt)}</time>
              </p>
            </div>
          ) : (
            <p className="text-muted">{V.pendingGrade}</p>
          )}
        </section>
      )}

      {editable && (
        <>
          {modeAllowsText(a.submissionMode) && <TextForm key={`text:${s?.revision ?? 0}`} assignment={a} onNotice={onNotice} onReload={onReload} />}
          {modeAllowsPdf(a.submissionMode) && <PdfForm key={`pdf:${s?.revision ?? 0}`} assignment={a} onNotice={onNotice} onReload={onReload} />}
        </>
      )}
    </div>
  );
}

function TextForm({ assignment: a, onNotice, onReload }: { assignment: StudentAssignment; onNotice: (n: Notice | null) => void; onReload: () => void }) {
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const s = a.submission;
  const [text, setText] = useState(s?.text ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const hasFile = s?.file != null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    onNotice(null);
    const check = checkSubmissionText(text, a.submissionMode, hasFile);
    if (!check.ok) {
      setError(check.code === "missing_component" ? (a.submissionMode === "text" ? (s ? V.textRequiredKept : V.textMissing) : V.textMissingOrFile) : ASSIGNMENT_COPY.form.errors[check.code]);
      return;
    }
    setError(null);
    inFlight.current = true;
    setSaving(true);
    try {
      await submitText(a.id, s?.revision ?? 0, check.text);
      onNotice({ tone: "success", text: V.saved });
      onReload();
    } catch (e) {
      inFlight.current = false;
      setSaving(false);
      if (reportApiError(e)) return;
      const kind = isApiError(e) ? classifyAssignmentFailure(e) : "generic";
      onNotice(failureNotice(kind, e));
      if (reloadsAfter(kind)) onReload();
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4 rounded-panel border border-border bg-surface p-5 shadow-soft" aria-label={V.textLabel}>
      <Textarea
        label={V.textLabel}
        name="text"
        rows={8}
        hint={V.textHint}
        placeholder={V.textPlaceholder}
        counter={V.textCounter(textLength(text), ASSIGNMENT_LIMITS.submissionText.max)}
        value={text}
        readOnly={saving}
        onChange={(e) => {
          setText(e.target.value);
          setError(null);
        }}
        {...(error ? { error } : {})}
      />
      <Button type="submit" loading={saving} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
        {saving ? V.submittingText : s ? V.replaceText : V.submitText}
      </Button>
    </form>
  );
}

function PdfForm({ assignment: a, onNotice, onReload }: { assignment: StudentAssignment; onNotice: (n: Notice | null) => void; onReload: () => void }) {
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const abortRef = useRef<(() => void) | null>(null);
  const s = a.submission;
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0] ?? null;
    setFile(null);
    setError(null);
    if (!picked) return;
    const verdict = checkPdfFile(picked);
    if (verdict !== "ok") {
      setError(V.fileErrors[verdict]);
      return;
    }
    try {
      const head = new Uint8Array(await picked.slice(0, 5).arrayBuffer());
      if (!hasPdfSignature(head)) return setError(V.fileErrors.fake);
    } catch {
      return setError(V.fileErrors.unreadable);
    }
    setFile(picked);
  }

  async function upload() {
    if (!file || inFlight.current) return;
    onNotice(null);
    inFlight.current = true;
    setProgress(0);
    const request = uploadSubmissionPdf(a.id, s?.revision ?? 0, file, (loaded, total) => setProgress(progressPercent(loaded, total)));
    abortRef.current = request.abort;
    try {
      await request.promise;
      onNotice({ tone: "success", text: V.uploaded });
      onReload();
    } catch (e) {
      inFlight.current = false;
      abortRef.current = null;
      setProgress(null);
      if (reportApiError(e)) return;
      const kind = isApiError(e) ? classifyAssignmentFailure(e) : "generic";
      onNotice(failureNotice(kind, e));
      if (reloadsAfter(kind)) onReload();
    }
  }

  const uploading = progress !== null;
  return (
    <section aria-labelledby="pdf-form" className="space-y-4 rounded-panel border border-border bg-surface p-5 shadow-soft">
      <h2 id="pdf-form" className="text-lg font-extrabold text-foreground">{V.fileLabel}</h2>
      {s?.file && <p className="text-sm text-muted">{V.fileKept}</p>}
      <div className="space-y-2">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-control border border-primary/30 bg-surface px-4 font-semibold text-primary hover:bg-light-blue has-[:focus-visible]:outline-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
          <FileUp aria-hidden="true" className="size-4" />
          {s?.file ? V.replaceFile : V.chooseFile}
          <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={uploading} onChange={(e) => void choose(e)} />
        </label>
        {file && <p className="text-sm text-foreground break-all">{V.fileChosen(file.name, formatBytes(file.size))}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      {uploading && (
        <div className="space-y-1.5">
          <progress value={progress ?? 0} max={100} aria-label={V.uploading(progress ?? 0)} className="h-2 w-full accent-primary" />
          <p className="text-sm text-muted tabular-nums">{V.uploading(progress ?? 0)}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        <Button className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto" disabled={!file || uploading} onClick={() => void upload()}>
          {V.uploadFile}
        </Button>
        {uploading && (
          <Button variant="outline" className="min-h-11" onClick={() => abortRef.current?.()}>
            <X aria-hidden="true" className="size-4" />
            {V.cancelUpload}
          </Button>
        )}
      </div>
    </section>
  );
}

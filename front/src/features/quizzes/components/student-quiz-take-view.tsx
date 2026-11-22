"use client";

import { ArrowLeft, ArrowRight, CheckCircle2, Clock, RefreshCw, Send } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Spinner } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { getAttempt, saveAnswers, submitAttempt } from "../api";
import { QUIZ_COPY } from "../copy";
import {
  answersToMap,
  answersToPayload,
  AUTOSAVE_DELAY_MS,
  classifyQuizFailure,
  formatClock,
  isQuizId,
  optionLabel,
  remainingSeconds,
  sameAnswerMaps,
  studentQuizHref,
  unansweredCount,
  type AnswerMap,
} from "../quizzes";
import type { AttemptPayload } from "../types";
import { LoadError, NotFoundCard, quizErrorMessage } from "./quiz-ui";
import { useLoad } from "./use-load";

const T = QUIZ_COPY.take;

type SaveState = "idle" | "pending" | "saving" | "saved" | "failed";

/**
 * `/student/quizzes/take?id=<quizId>` — resumes the student's ONE attempt from the server (a refresh never starts
 * another). A finalised or expired attempt is answered by the server (409) and shown as such. Must be inside `<Suspense>`.
 */
export function StudentQuizTakeView() {
  const quizId = useSearchParams().get("id") ?? "";
  const valid = isQuizId(quizId);
  const { current, reload } = useLoad(valid, quizId, (signal) => getAttempt(quizId, signal));
  const back = (
    <ButtonLink href={studentQuizHref(quizId)} variant="outline" size="sm" className="min-h-11">
      {T.toQuiz}
    </ButtonLink>
  );

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={T.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    if (current.failure === "attempt_expired") return <NotFoundCard title={T.expiredTitle} body={T.expiredBody}>{back}</NotFoundCard>;
    if (current.failure === "attempt_finalized") return <NotFoundCard title={T.finalizedTitle} body={T.finalizedBody}>{back}</NotFoundCard>;
    if (current.failure === "not_found") return <NotFoundCard title={T.notStartedTitle} body={T.notStartedBody}>{back}</NotFoundCard>;
    return <LoadError title={T.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />;
  }
  return <Taking key={current.key} quizId={quizId} payload={current.data} loadedAt={current.at} onReload={reload} />;
}

function Taking({ quizId, payload, loadedAt, onReload }: { quizId: string; payload: AttemptPayload; loadedAt: number; onReload: () => void }) {
  const router = useRouter();
  const { reportApiError } = useAuth();
  const { questions } = payload;
  const deadlineAt = payload.attempt.deadlineAt;

  const [answers, setAnswers] = useState<AnswerMap>(() => answersToMap(payload.attempt.answers));
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [index, setIndex] = useState(0);
  const [banner, setBanner] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [ambiguous, setAmbiguous] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  // The first value uses the load instant itself (no clock read while rendering); the interval keeps it moving.
  const [remaining, setRemaining] = useState<number | null>(() => remainingSeconds(deadlineAt, payload.serverNow, loadedAt, loadedAt));

  // The latest values for the (asynchronous) save jobs. Written only from event handlers and effects, never while rendering.
  const answersRef = useRef<AnswerMap>(answers);
  const savedRef = useRef<AnswerMap>(answers);
  const revisionRef = useRef(payload.attempt.revision);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const skipFocus = useRef(true);
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve());

  /** Saves and the final submit run strictly one after the other, so the revision is always the one the server expects. */
  const enqueue = useCallback(<R,>(job: () => Promise<R>): Promise<R> => {
    const run = queueRef.current.then(job, job);
    queueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }, []);

  const flush = useCallback(
    () =>
      enqueue(async () => {
        const snapshot = answersRef.current;
        if (sameAnswerMaps(snapshot, savedRef.current)) {
          if (mountedRef.current) setSaveState((s) => (s === "pending" || s === "failed" ? "saved" : s));
          return;
        }
        if (mountedRef.current) setSaveState("saving");
        try {
          const saved = await saveAnswers(quizId, revisionRef.current, answersToPayload(questions, snapshot));
          revisionRef.current = saved.revision;
          savedRef.current = snapshot;
          // "saved" is claimed only for what the server confirmed; a newer change still waits for its own save.
          if (mountedRef.current) setSaveState(sameAnswerMaps(answersRef.current, snapshot) ? "saved" : "pending");
        } catch (error) {
          if (!mountedRef.current || reportApiError(error)) return;
          const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
          if (kind === "attempt_revision_conflict") {
            setBanner(T.conflict);
            onReload();
          } else if (kind === "attempt_expired" || kind === "attempt_finalized" || kind === "not_found") onReload();
          else setSaveState("failed"); // kept locally; the student can retry, and the next change tries again
        }
      }),
    [enqueue, quizId, questions, reportApiError, onReload],
  );

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      // Leaving the page with an unsaved change: one last best-effort save (the server decides if it still counts).
      if (!sameAnswerMaps(answersRef.current, savedRef.current)) void flushRef.current();
    };
  }, []);

  useEffect(() => {
    if (deadlineAt === null) return;
    const id = setInterval(() => {
      const left = remainingSeconds(deadlineAt, payload.serverNow, loadedAt, Date.now());
      setRemaining(left);
      if (left === 0) {
        clearInterval(id);
        setTimedOut(true);
        onReload(); // the SERVER decides: it finalises the attempt and answers with the real state
      }
    }, 1000);
    return () => clearInterval(id);
  }, [deadlineAt, payload.serverNow, loadedAt, onReload]);

  useEffect(() => {
    if (skipFocus.current) {
      skipFocus.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [index]);

  function choose(questionId: string, optionId: string) {
    const next = { ...answersRef.current, [questionId]: optionId };
    answersRef.current = next;
    setAnswers(next);
    setSaveState("pending");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }

  async function confirmSubmit() {
    if (submitting) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    setSubmitting(true);
    setDialogError(null);
    await enqueue(async () => {
      try {
        await submitAttempt(quizId, revisionRef.current, answersToPayload(questions, answersRef.current));
        router.push(`${studentQuizHref(quizId)}&submitted=1`);
      } catch (error) {
        if (reportApiError(error)) return;
        const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
        if (kind === "attempt_revision_conflict") {
          setConfirming(false);
          setBanner(T.conflict);
          onReload();
        } else if (kind === "attempt_expired" || kind === "attempt_finalized" || kind === "not_found") {
          setConfirming(false);
          onReload();
        } else if (kind === "network" || kind === "generic") {
          // The request may or may not have been applied: never claim success, never resend by itself.
          setConfirming(false);
          setAmbiguous(true);
        } else setDialogError(quizErrorMessage(error));
        setSubmitting(false);
      }
    });
  }

  const question = questions[index];
  if (!question) return null;
  const total = questions.length;
  const answered = total - unansweredCount(questions, answers);
  const locked = ambiguous || timedOut || submitting;
  const announce = remaining === null ? "" : remaining <= 60 ? T.announce1 : remaining <= 300 ? T.announce5 : "";

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="space-y-3 rounded-panel border border-border bg-gradient-soft p-5 shadow-soft">
        <h1 tabIndex={-1} className="text-xl font-extrabold break-words text-foreground outline-none sm:text-2xl">{payload.quiz.title}</h1>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted tabular-nums">{T.answered(answered, total)}</p>
          <p aria-live="polite" className="font-semibold text-subtle">
            {saveState === "saving" && T.save.saving}
            {saveState === "saved" && (
              <span className="inline-flex items-center gap-1 text-accent-strong">
                <CheckCircle2 aria-hidden="true" className="size-4" />
                {T.save.saved}
              </span>
            )}
            {saveState === "pending" && T.save.pending}
          </p>
        </div>
        {remaining !== null && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="timer" aria-label={T.timeLeftLabel(formatClock(remaining))} className={`inline-flex items-center gap-2 rounded-control border px-3 py-1.5 font-extrabold tabular-nums ${remaining <= 60 ? "border-danger/40 bg-danger-soft text-danger" : "border-border bg-surface text-foreground"}`}>
              <Clock aria-hidden="true" className="size-4" />
              <span>{T.timeLeft}:</span>
              <span dir="ltr">{formatClock(remaining)}</span>
            </p>
            <p className="text-xs text-muted">{T.timerNote}</p>
          </div>
        )}
        <div aria-live="polite" className="sr-only">{announce}</div>
      </header>

      <div aria-live="polite" role="status" className="space-y-3">
        {banner && <Alert variant="info">{banner}</Alert>}
        {timedOut && <Alert variant="info">{T.timeUp}</Alert>}
        {saveState === "failed" && (
          <Alert variant="danger" title={T.save.failed}>
            <Button variant="outline" size="sm" className="mt-2 min-h-11" onClick={() => void flush()}>
              {T.save.retry}
            </Button>
          </Alert>
        )}
        {ambiguous && (
          <Alert variant="danger">
            <p>{T.submitAmbiguous}</p>
            <Button variant="outline" size="sm" className="mt-2 min-h-11" onClick={onReload}>
              <RefreshCw aria-hidden="true" className="size-4" />
              {T.refresh}
            </Button>
          </Alert>
        )}
      </div>

      <section aria-labelledby="current-question" className="space-y-4 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="current-question" ref={headingRef} tabIndex={-1} className="font-extrabold text-primary outline-none">
            {T.questionOf(index + 1, total)}
          </h2>
          <p className="text-sm font-semibold text-subtle">{T.points(question.points)}</p>
        </div>
        <fieldset disabled={locked} className="space-y-3" aria-describedby="current-question">
          <legend className="mb-3 text-lg leading-9 font-bold break-words whitespace-pre-line text-foreground">{question.text}</legend>
          <div role="radiogroup" aria-label={T.optionsLabel(index + 1)} className="space-y-2">
            {question.options.map((option) => {
              const selected = answers[question.id] === option.id;
              return (
                <label
                  key={option.id}
                  className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-control border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70 ${
                    selected ? "border-secondary bg-light-blue" : "border-border hover:border-secondary/60"
                  }`}
                >
                  <input type="radio" name={`q-${question.id}`} value={option.id} checked={selected} onChange={() => choose(question.id, option.id)} className="size-5 shrink-0 accent-primary" />
                  <span className="min-w-0 break-words text-base">{optionLabel(question.type, option.text)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <Button variant="outline" className="min-h-11" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>
            <ArrowRight aria-hidden="true" className="size-4" />
            {T.previous}
          </Button>
          <Button variant="outline" className="min-h-11" disabled={index === total - 1} onClick={() => setIndex((i) => i + 1)}>
            {T.next}
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </section>

      <nav aria-label={T.navLabel} className="rounded-panel border border-border bg-surface p-4 shadow-soft">
        <ol className="flex flex-wrap gap-2">
          {questions.map((q, i) => {
            const done = Boolean(answers[q.id]);
            return (
              <li key={q.id}>
                <button
                  type="button"
                  aria-label={T.jumpTo(i + 1, done)}
                  aria-current={i === index ? "step" : undefined}
                  onClick={() => setIndex(i)}
                  className={`inline-flex size-11 cursor-pointer items-center justify-center rounded-control border font-bold tabular-nums transition-colors ${
                    i === index ? "border-primary bg-primary text-white" : done ? "border-accent/40 bg-accent-soft text-accent-strong" : "border-border bg-surface text-foreground hover:border-secondary/60"
                  }`}
                >
                  {i + 1}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="flex justify-end">
        <Button
          className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto"
          disabled={locked}
          onClick={() => {
            setDialogError(null);
            setConfirming(true);
          }}
        >
          <Send aria-hidden="true" className="size-4" />
          {T.submit}
        </Button>
      </div>

      <ConfirmDialog
        open={confirming}
        title={T.submitTitle}
        description={T.submitBody(total - answered)}
        confirmLabel={T.submitConfirm}
        busyLabel={T.submitting}
        busy={submitting}
        error={dialogError}
        onConfirm={() => void confirmSubmit()}
        onCancel={() => !submitting && setConfirming(false)}
      />
    </div>
  );
}

"use client";

import { ArrowRight, ChevronLeft, ChevronRight, Lock, PencilLine, Send, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, Badge, Button, ButtonLink, Spinner } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { getTeacherAttempt, getTeacherQuiz, listTeacherAttempts, publishQuiz } from "../api";
import { QUIZ_COPY } from "../copy";
import { classifyQuizFailure, formatQuizDateTime, isQuizId, percentLabel, teacherQuizEditHref, teacherQuizzesHref } from "../quizzes";
import type { TeacherAttemptRow, TeacherQuiz } from "../types";
import { AvailabilityBadge, durationText, LoadError, NotFoundCard, QuizStatusBadge, quizErrorMessage, ReviewList, windowText } from "./quiz-ui";
import { useLoad } from "./use-load";

const M = QUIZ_COPY.manage;

type Notice = { tone: "success" | "info" | "danger"; text: string };

/**
 * `/teacher/groups/quizzes/results?id=<quizId>` — one own quiz: its summary, publication, participation and attempts
 * (contract §10). The owner sees a finalised attempt's answers at once (S5-03). Publication is confirmed in a dialog, sent
 * once and never retried automatically; a conflict reloads the page. Must be rendered inside `<Suspense>`.
 */
export function TeacherQuizResultsView() {
  const search = useSearchParams();
  const quizId = search.get("id") ?? "";
  const valid = isQuizId(quizId);
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [openAttempt, setOpenAttempt] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(search.get("created") === "1" ? { tone: "success", text: QUIZ_COPY.form.created } : null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const quiz = useLoad(valid, quizId, (signal) => getTeacherQuiz(quizId, signal));
  const attempts = useLoad(valid, `${quizId}|${page}`, (signal) => listTeacherAttempts(quizId, page, signal));
  const reloadAll = () => {
    quiz.reload();
    attempts.reload();
  };

  async function publish(target: TeacherQuiz) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      await publishQuiz(target.id, target.revision);
      setNotice({ tone: "success", text: M.published(target.title) });
      setConfirming(false);
      reloadAll();
    } catch (error) {
      if (reportApiError(error)) return setConfirming(false);
      const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
      if (kind === "quiz_revision_conflict" || kind === "quiz_status_conflict" || kind === "not_found") {
        setNotice({ tone: "info", text: kind === "quiz_status_conflict" ? M.alreadyPublished : M.stale });
        setConfirming(false);
        reloadAll();
      } else if (kind === "quiz_invalid") {
        setNotice({ tone: "danger", text: M.noQuestionsToPublish });
        setConfirming(false);
        reloadAll();
      } else setDialogError(quizErrorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (quiz.current?.kind === "error" && quiz.current.failure === "not_found") {
    return <NotFoundCard title={QUIZ_COPY.common.notFoundTitle} body={QUIZ_COPY.common.notFoundBody} />;
  }

  const data = quiz.current?.kind === "ready" ? quiz.current.data : null;
  const q = data?.quiz ?? null;
  const list = attempts.current?.kind === "ready" ? attempts.current.data : null;

  return (
    <div className="space-y-6">
      <ButtonLink href={data ? teacherQuizzesHref(data.group.id) : "/teacher/groups"} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {M.backToQuizzes}
      </ButtonLink>

      {quiz.current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={M.loading} />
        </div>
      )}
      {quiz.current?.kind === "error" && <LoadError title={M.loadFailed} message={quiz.current.message} failure={quiz.current.failure} onRetry={reloadAll} />}

      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>

      {q && (
        <>
          <header className="space-y-3 rounded-panel border border-border bg-gradient-soft p-5 shadow-soft sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-2">
                <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{q.title}</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <QuizStatusBadge status={q.status} />
                  {q.status === "published" && <AvailabilityBadge availability={q.availability} />}
                  {q.locked && (
                    <span className="inline-flex items-center gap-1 text-sm text-subtle" title={QUIZ_COPY.teacher.lockedHint}>
                      <Lock aria-hidden="true" className="size-4" />
                      {QUIZ_COPY.teacher.locked}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <ButtonLink href={teacherQuizEditHref(q.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
                  <PencilLine aria-hidden="true" className="size-4" />
                  {q.locked ? QUIZ_COPY.form.readOnlyTitle : QUIZ_COPY.teacher.edit}
                </ButtonLink>
                {q.status === "draft" && (
                  <Button
                    className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto"
                    disabled={q.questionCount === 0}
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
            {q.status === "draft" && q.questionCount === 0 && <p className="text-sm text-muted">{M.noQuestionsToPublish}</p>}
            {q.description && <p className="leading-8 break-words whitespace-pre-line text-muted">{q.description}</p>}
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Fact label={M.questionsLabel} value={QUIZ_COPY.common.questions(q.questionCount)} />
              <Fact label={M.pointsLabel} value={QUIZ_COPY.common.points(q.totalPoints)} />
              <Fact label={M.durationLabel} value={durationText(q.durationMinutes)} />
              <Fact label={M.releaseLabel} value={QUIZ_COPY.release[q.resultRelease]} />
              <div className="sm:col-span-2 lg:col-span-4">
                <Fact label={M.windowLabel} value={windowText(q)} />
              </div>
            </dl>
          </header>

          <section aria-labelledby="participation" className="space-y-3">
            <h2 id="participation" className="text-lg font-extrabold text-foreground">{M.participationTitle}</h2>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label={M.members} value={q.members} />
              <Stat label={M.started} value={q.participation.started} />
              <Stat label={M.submitted} value={q.participation.submitted} />
              <Stat label={M.notStarted} value={Math.max(0, q.members - q.participation.started)} />
            </dl>
            <p className="text-sm text-muted">{M.teacherSeesAll}</p>
          </section>

          <section aria-labelledby="attempts" className="space-y-3">
            <h2 id="attempts" className="text-lg font-extrabold text-foreground">{M.attemptsTitle}</h2>
            {attempts.current === null && (
              <div className="flex justify-center py-8">
                <Spinner label={M.loading} />
              </div>
            )}
            {attempts.current?.kind === "error" && <LoadError title={M.loadFailed} message={attempts.current.message} failure={attempts.current.failure} onRetry={attempts.reload} />}
            {list && list.pagination.total === 0 && <p className="rounded-control border border-dashed border-border bg-surface p-5 text-muted">{M.noAttempts}</p>}
            {list && list.attempts.length > 0 && (
              <ul aria-label={M.attemptsLabel} className="space-y-3">
                {list.attempts.map((attempt) => (
                  <AttemptRow key={attempt.id} attempt={attempt} totalPoints={q.totalPoints} open={openAttempt === attempt.id} onToggle={() => setOpenAttempt((c) => (c === attempt.id ? null : attempt.id))} quizId={q.id} />
                ))}
              </ul>
            )}
            {list && list.pagination.totalPages > 1 && (
              <nav aria-label={QUIZ_COPY.common.pagination} className="flex flex-wrap items-center justify-between gap-3">
                <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronRight aria-hidden="true" className="size-4" />
                  {QUIZ_COPY.common.previous}
                </Button>
                <span className="text-sm text-muted">{QUIZ_COPY.common.pageOf(page, list.pagination.totalPages)}</span>
                <Button variant="outline" size="sm" className="min-h-11" disabled={page >= list.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                  {QUIZ_COPY.common.next}
                  <ChevronLeft aria-hidden="true" className="size-4" />
                </Button>
              </nav>
            )}
          </section>

          <ConfirmDialog
            open={confirming}
            title={M.publishTitle}
            description={M.publishBody(q.title)}
            confirmLabel={M.publishConfirm}
            busyLabel={M.publishing}
            busy={busy}
            error={dialogError}
            onConfirm={() => void publish(q)}
            onCancel={() => !busy && setConfirming(false)}
          />
        </>
      )}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-control border border-border bg-surface p-3">
      <dt className="text-xs font-semibold text-subtle">{label}</dt>
      <dd className="mt-1 font-bold break-words text-foreground">{value}</dd>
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

function AttemptRow({ attempt, totalPoints, open, onToggle, quizId }: { attempt: TeacherAttemptRow; totalPoints: number; open: boolean; onToggle: () => void; quizId: string }) {
  const finished = attempt.status === "submitted";
  return (
    <li className="rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-lg font-extrabold break-words text-foreground">{attempt.student.fullName}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={finished ? "accent" : "info"} className="whitespace-nowrap">
              {finished ? M.submittedStatus : M.inProgress}
            </Badge>
            {attempt.finalizedBy && <span className="text-subtle">{attempt.finalizedBy === "deadline" ? M.byDeadline : M.byStudent}</span>}
          </div>
          {attempt.submittedAt && (
            <p className="text-sm text-subtle">
              {M.colSubmitted}: <time dateTime={attempt.submittedAt}>{formatQuizDateTime(attempt.submittedAt)}</time>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 md:justify-end">
          {attempt.result && (
            <p className="text-sm font-bold text-foreground tabular-nums">
              {M.colScore}: {QUIZ_COPY.common.score(attempt.result.earnedPoints, attempt.result.maxPoints || totalPoints)} · {percentLabel(attempt.result.percent)}
            </p>
          )}
          {finished && (
            <Button variant="outline" size="sm" className="min-h-11" aria-expanded={open} onClick={onToggle}>
              {open ? <X aria-hidden="true" className="size-4" /> : null}
              {open ? M.closeAttempt : M.viewAttempt}
              <span className="sr-only">: {attempt.student.fullName}</span>
            </Button>
          )}
        </div>
      </div>
      {open && <AttemptDetail quizId={quizId} attemptId={attempt.id} />}
    </li>
  );
}

function AttemptDetail({ quizId, attemptId }: { quizId: string; attemptId: string }) {
  const { current, reload } = useLoad(true, `${quizId}|${attemptId}`, (signal) => getTeacherAttempt(quizId, attemptId, signal));
  return (
    <div className="mt-4 space-y-3 border-t border-border pt-4">
      <h3 className="font-extrabold text-foreground">{M.attemptDetails}</h3>
      {current === null && (
        <div className="flex justify-center py-6">
          <Spinner label={M.loading} />
        </div>
      )}
      {current?.kind === "error" &&
        (current.failure === "attempt_not_finalized" ? <Alert variant="info">{M.attemptNotFinal}</Alert> : <LoadError title={M.attemptLoadFailed} message={current.message} failure={current.failure} onRetry={reload} />)}
      {current?.kind === "ready" && <ReviewList review={current.data.review} who="teacher" />}
    </div>
  );
}

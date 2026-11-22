"use client";

import { ArrowRight, Play } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, Button, ButtonLink, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { getStudentQuiz, startAttempt } from "../api";
import { QUIZ_COPY } from "../copy";
import { classifyQuizFailure, formatQuizDateTime, isQuizId, percentLabel, studentGroupQuizzesHref, studentQuizResultHref, studentQuizStatus, studentQuizTakeHref } from "../quizzes";
import type { StudentQuizDetail } from "../types";
import { AvailabilityBadge, durationText, LoadError, NotFoundCard, quizErrorMessage, windowText } from "./quiz-ui";
import { useLoad } from "./use-load";

const Q = QUIZ_COPY.quiz;

/**
 * `/student/quizzes/view?id=<quizId>` — the quiz's instructions and rules, and the ONE action that fits the student's
 * state: start, continue, or see the result. The questions are never part of this page. Must be inside `<Suspense>`.
 */
export function StudentQuizView() {
  const search = useSearchParams();
  const quizId = search.get("id") ?? "";
  const valid = isQuizId(quizId);
  const { current, reload } = useLoad(valid, quizId, (signal) => getStudentQuiz(quizId, signal));

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={Q.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={QUIZ_COPY.common.notFoundTitle} body={QUIZ_COPY.common.notFoundBody}>
        <ButtonLink href="/student" variant="outline" size="sm" className="min-h-11">
          {QUIZ_COPY.student.back}
        </ButtonLink>
      </NotFoundCard>
    ) : (
      <LoadError title={Q.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }
  return <QuizPage quiz={current.data.quiz} justSubmitted={search.get("submitted") === "1"} onReload={reload} />;
}

function QuizPage({ quiz, justSubmitted, onReload }: { quiz: StudentQuizDetail; justSubmitted: boolean; onReload: () => void }) {
  const router = useRouter();
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState<{ tone: "info" | "danger"; text: string } | null>(null);
  const status = studentQuizStatus(quiz);
  const when = quiz.resultRelease === "after_close" && quiz.closesAt ? formatQuizDateTime(quiz.closesAt) : null;

  async function start() {
    if (inFlight.current) return;
    inFlight.current = true;
    setStarting(true);
    setNotice(null);
    try {
      await startAttempt(quiz.id);
      router.push(studentQuizTakeHref(quiz.id));
    } catch (error) {
      inFlight.current = false;
      setStarting(false);
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyQuizFailure(error) : "generic";
      if (kind === "not_open") {
        setNotice({ tone: "info", text: quiz.availability === "scheduled" && quiz.opensAt ? Q.notOpenScheduled(formatQuizDateTime(quiz.opensAt)) : Q.notOpenClosed });
        onReload();
      } else if (kind === "attempt_finalized" || kind === "attempt_expired") {
        setNotice({ tone: "info", text: kind === "attempt_expired" ? Q.expired : Q.alreadyDone });
        onReload();
      } else if (kind === "not_found") onReload();
      else if (kind === "network" || kind === "generic") setNotice({ tone: "danger", text: Q.startFailedAmbiguous });
      else setNotice({ tone: "danger", text: quizErrorMessage(error) });
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={studentGroupQuizzesHref(quiz.group.id)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {Q.backToQuizzes}
      </ButtonLink>

      <header className="space-y-3 rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
        <p className="text-sm font-semibold break-words text-subtle">{quiz.group.name}</p>
        <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none">{quiz.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <AvailabilityBadge availability={quiz.availability} />
          <span className="text-sm text-muted">
            {QUIZ_COPY.common.questions(quiz.questionCount)} · {QUIZ_COPY.common.points(quiz.totalPoints)} · {durationText(quiz.durationMinutes)}
          </span>
        </div>
        <p className="text-sm text-subtle">{windowText(quiz)}</p>
      </header>

      <div aria-live="polite" role="status" className="space-y-3">
        {justSubmitted && quiz.attempt.state === "submitted" && (
          <Alert variant="success" title={Q.submittedTitle}>
            <p>{Q.submittedBody}</p>
          </Alert>
        )}
        {notice && <Alert variant={notice.tone}>{notice.text}</Alert>}
      </div>

      {quiz.description && (
        <section aria-labelledby="instructions" className="space-y-2 rounded-panel border border-border bg-surface p-5 shadow-soft">
          <h2 id="instructions" className="text-lg font-extrabold text-foreground">{Q.instructions}</h2>
          <p className="leading-8 break-words whitespace-pre-line text-muted">{quiz.description}</p>
        </section>
      )}

      <section aria-labelledby="rules" className="space-y-2 rounded-panel border border-border bg-surface p-5 shadow-soft">
        <h2 id="rules" className="text-lg font-extrabold text-foreground">{Q.rulesTitle}</h2>
        <ul className="list-disc space-y-1.5 ps-5 leading-8 text-muted">
          <li>{Q.rules.oneAttempt}</li>
          <li>{Q.rules.autosave}</li>
          {quiz.durationMinutes !== null && <li>{Q.rules.timer(quiz.durationMinutes)}</li>}
          {quiz.closesAt && <li>{Q.rules.closing(formatQuizDateTime(quiz.closesAt))}</li>}
          <li>{Q.rules.submit}</li>
        </ul>
      </section>

      <section aria-label={QUIZ_COPY.student.title} className="space-y-3">
        {status === "available" && (
          <Button className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto" loading={starting} onClick={() => void start()}>
            {!starting && <Play aria-hidden="true" className="size-4" />}
            {starting ? Q.starting : Q.start}
          </Button>
        )}
        {status === "in_progress" && (
          <ButtonLink href={studentQuizTakeHref(quiz.id)} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
            <Play aria-hidden="true" className="size-4" />
            {Q.continue}
          </ButtonLink>
        )}
        {status === "scheduled" && <Alert variant="info">{quiz.opensAt ? Q.notOpenScheduled(formatQuizDateTime(quiz.opensAt)) : Q.notOpenClosed}</Alert>}
        {status === "closed" && <Alert variant="info">{Q.notOpenClosed}</Alert>}
        {status === "submitted_waiting" && (
          <Alert variant="info" title={Q.submittedTitle}>
            {Q.waiting(when)}
          </Alert>
        )}
        {status === "submitted_released" && (
          <div className="space-y-3 rounded-panel border border-accent/40 bg-accent-soft p-5">
            <p className="font-bold text-accent-strong">{Q.scoreTitle}</p>
            {quiz.result && (
              <p className="text-2xl font-extrabold text-accent-strong tabular-nums">
                {QUIZ_COPY.common.score(quiz.result.earnedPoints, quiz.result.maxPoints)} · {percentLabel(quiz.result.percent)}
              </p>
            )}
            <ButtonLink href={studentQuizResultHref(quiz.id)} className="min-h-11 w-full sm:w-auto">
              {Q.viewResult}
            </ButtonLink>
          </div>
        )}
      </section>
    </div>
  );
}

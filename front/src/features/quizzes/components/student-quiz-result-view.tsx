"use client";

import { ArrowRight } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { Alert, ButtonLink, Spinner } from "@/components/ui";

import { getStudentResult } from "../api";
import { QUIZ_COPY } from "../copy";
import { formatQuizDateTime, isQuizId, percentLabel, studentQuizHref, studentQuizTakeHref } from "../quizzes";
import { LoadError, NotFoundCard, ReviewList } from "./quiz-ui";
import { useLoad } from "./use-load";

const R = QUIZ_COPY.result;

/**
 * `/student/quizzes/result?id=<quizId>` — the student's OWN result. The score and the review exist in the response only when
 * the server has released them (contract §11); before that this page shows the state and, for "after close", the instant.
 * Must be rendered inside `<Suspense>`.
 */
export function StudentQuizResultView() {
  const quizId = useSearchParams().get("id") ?? "";
  const valid = isQuizId(quizId);
  const { current, reload } = useLoad(valid, quizId, (signal) => getStudentResult(quizId, signal));
  const back = (
    <ButtonLink href={studentQuizHref(quizId)} variant="outline" size="sm" className="min-h-11">
      {R.back}
    </ButtonLink>
  );

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={R.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    if (current.failure === "attempt_not_finalized") {
      return (
        <NotFoundCard title={R.notFinalTitle} body={R.notFinalBody}>
          <ButtonLink href={studentQuizTakeHref(quizId)} size="sm" className="min-h-11">
            {QUIZ_COPY.quiz.continue}
          </ButtonLink>
        </NotFoundCard>
      );
    }
    if (current.failure === "not_found") return <NotFoundCard title={R.noAttemptTitle} body={R.noAttemptBody}>{back}</NotFoundCard>;
    return <LoadError title={R.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />;
  }

  const data = current.data;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={studentQuizHref(quizId)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {R.back}
      </ButtonLink>
      <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none">{R.title}</h1>

      {data.submittedAt && (
        <p className="text-sm text-muted">
          {R.submittedAt}: <time dateTime={data.submittedAt}>{formatQuizDateTime(data.submittedAt)}</time>
        </p>
      )}
      {data.finalizedBy && <p className="text-sm text-muted">{data.finalizedBy === "deadline" ? R.byDeadline : R.byStudent}</p>}

      {!data.released || !data.result ? (
        <Alert variant="info" title={R.notReleasedTitle}>
          {R.notReleased(data.availableAt ? formatQuizDateTime(data.availableAt) : null)}
        </Alert>
      ) : (
        <>
          <section aria-label={R.title} className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-panel border border-accent/40 bg-accent-soft p-5 text-center">
              <p className="text-sm font-semibold text-accent-strong">{R.score}</p>
              <p className="mt-1 text-3xl font-extrabold text-accent-strong tabular-nums">{QUIZ_COPY.common.score(data.result.earnedPoints, data.result.maxPoints)}</p>
            </div>
            <div className="rounded-panel border border-border bg-surface p-5 text-center shadow-soft">
              <p className="text-sm font-semibold text-subtle">{R.percent}</p>
              <p className="mt-1 text-3xl font-extrabold text-primary tabular-nums">{percentLabel(data.result.percent)}</p>
            </div>
          </section>
          <ReviewList review={data.result.review} who="student" />
        </>
      )}
    </div>
  );
}

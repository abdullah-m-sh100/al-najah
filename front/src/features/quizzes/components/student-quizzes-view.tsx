"use client";

import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Badge, Button, ButtonLink, Spinner } from "@/components/ui";

import { listStudentQuizzes } from "../api";
import { QUIZ_COPY } from "../copy";
import { formatQuizDateTime, isQuizId, percentLabel, studentQuizHref, studentQuizStatus, type StudentQuizStatus } from "../quizzes";
import type { StudentQuizSummary } from "../types";
import { durationText, LoadError, NotFoundCard, windowText } from "./quiz-ui";
import { useLoad } from "./use-load";

const S = QUIZ_COPY.student;

/** One line that says where the student stands (named in text; the colour of the badge is never the only signal). */
export function studentQuizLine(quiz: StudentQuizSummary, status: StudentQuizStatus): string | null {
  switch (status) {
    case "scheduled":
      return quiz.opensAt ? S.scheduledAt(formatQuizDateTime(quiz.opensAt)) : null;
    case "closed":
      return S.closedNoAttempt;
    case "submitted_waiting":
      return S.waitingResult(quiz.resultRelease === "after_close" && quiz.closesAt ? formatQuizDateTime(quiz.closesAt) : null);
    case "submitted_released":
      return quiz.result ? `${QUIZ_COPY.result.score}: ${QUIZ_COPY.common.score(quiz.result.earnedPoints, quiz.result.maxPoints)} · ${percentLabel(quiz.result.percent)}` : null;
    default:
      return null;
  }
}

const badgeVariant = (status: StudentQuizStatus) =>
  status === "available" || status === "submitted_released" ? ("accent" as const) : status === "closed" ? ("danger" as const) : ("info" as const);

/**
 * `/student/groups/quizzes?id=<groupId>` — the PUBLISHED quizzes of a group where the student's membership is approved.
 * Anything else (pending, rejected, removed, another group, an unapproved teacher) is the server's 404 → "not available".
 */
export function StudentQuizzesView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isQuizId(groupId);
  const [page, setPage] = useState(1);
  const { current, reload } = useLoad(valid, `${groupId}|${page}`, (signal) => listStudentQuizzes(groupId, page, signal));

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <NotFoundCard title={S.notFoundTitle} body={S.notFoundBody}>
        <ButtonLink href="/student" variant="outline" size="sm" className="min-h-11">
          {S.back}
        </ButtonLink>
      </NotFoundCard>
    );
  }
  const data = current?.kind === "ready" ? current.data : null;

  return (
    <div className="space-y-6">
      <ButtonLink href="/student" variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {S.back}
      </ButtonLink>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={S.loading} />
        </div>
      )}
      {current?.kind === "error" && <LoadError title={S.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />}

      {data && (
        <>
          <header className="rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
            <p className="text-sm font-semibold text-subtle">{S.title}</p>
            <h1 tabIndex={-1} className="mt-1 text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{data.group.name}</h1>
            <p className="mt-2 text-muted">{S.subtitle(data.group.name)}</p>
          </header>

          {data.pagination.total === 0 ? (
            <p className="rounded-panel border border-dashed border-border bg-surface p-6 text-muted">{S.empty}</p>
          ) : (
            <ul aria-label={S.listLabel} className="grid gap-4 md:grid-cols-2">
              {data.quizzes.map((quiz) => {
                const status = studentQuizStatus(quiz);
                const line = studentQuizLine(quiz, status);
                return (
                  <li key={quiz.id}>
                    <Link
                      href={studentQuizHref(quiz.id)}
                      aria-label={S.openLabel(quiz.title)}
                      className="group flex h-full flex-col gap-3 rounded-panel border border-border bg-surface p-5 shadow-soft transition-colors hover:border-secondary/40 hover:bg-sky-soft/50"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <ClipboardCheck aria-hidden="true" className="size-5 text-primary" />
                        <Badge variant={badgeVariant(status)} className="whitespace-nowrap">{S.status[status]}</Badge>
                      </span>
                      <span className="text-lg font-extrabold break-words text-foreground">{quiz.title}</span>
                      <span className="text-sm text-muted">
                        {QUIZ_COPY.common.questions(quiz.questionCount)} · {QUIZ_COPY.common.points(quiz.totalPoints)} · {durationText(quiz.durationMinutes)}
                      </span>
                      <span className="text-sm text-subtle">{windowText(quiz)}</span>
                      {line && <span className="text-sm font-semibold break-words text-foreground">{line}</span>}
                      <span className="mt-auto inline-flex items-center gap-1 pt-2 text-sm font-semibold text-primary">
                        {S.open}
                        <ArrowLeft aria-hidden="true" className="size-4" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {data.pagination.totalPages > 1 && (
            <nav aria-label={QUIZ_COPY.common.pagination} className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronRight aria-hidden="true" className="size-4" />
                {QUIZ_COPY.common.previous}
              </Button>
              <span className="text-sm text-muted">{QUIZ_COPY.common.pageOf(page, data.pagination.totalPages)}</span>
              <Button variant="outline" size="sm" className="min-h-11" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                {QUIZ_COPY.common.next}
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

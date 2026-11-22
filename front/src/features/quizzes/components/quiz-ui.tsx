"use client";

import { CheckCircle2, Eye, EyeOff, XCircle } from "lucide-react";
import type { ReactNode } from "react";

import { Alert, Badge, Button, Card } from "@/components/ui";
import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { QUIZ_COPY } from "../copy";
import { formatQuizDateTime, offersQuizReadRetry, optionLabel, type QuizFailureKind } from "../quizzes";
import type { Availability, QuizStatus, ReviewItem } from "../types";

/** Arabic text for a failed quiz request, chosen by code only; the server's message is never shown. */
export function quizErrorMessage(error: unknown): string {
  return isApiError(error) ? getErrorMessage(error) : getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
}

/** Draft / published, always named in text (colour and icon are never the only signal). */
export function QuizStatusBadge({ status }: { status: QuizStatus }) {
  const published = status === "published";
  const Icon = published ? Eye : EyeOff;
  return (
    <Badge variant={published ? "accent" : "info"} className="whitespace-nowrap" title={QUIZ_COPY.statusHint[status]}>
      <Icon aria-hidden="true" className="size-4" />
      {QUIZ_COPY.status[status]}
    </Badge>
  );
}

export function AvailabilityBadge({ availability }: { availability: Availability }) {
  return (
    <Badge variant={availability === "open" ? "accent" : availability === "closed" ? "danger" : "info"} className="whitespace-nowrap">
      {QUIZ_COPY.availability[availability]}
    </Badge>
  );
}

/** "يبدأ: … · يُغلق: …" or the always-open text. */
export function windowText(quiz: { opensAt: string | null; closesAt: string | null }): string {
  const parts = [quiz.opensAt ? QUIZ_COPY.common.opens(formatQuizDateTime(quiz.opensAt)) : null, quiz.closesAt ? QUIZ_COPY.common.closes(formatQuizDateTime(quiz.closesAt)) : null].filter(Boolean);
  return parts.length === 0 ? QUIZ_COPY.common.noWindow : parts.join(" · ");
}

export const durationText = (minutes: number | null): string => (minutes === null ? QUIZ_COPY.common.noLimit : QUIZ_COPY.common.minutes(minutes));

/** A not-found card shared by the quiz pages. */
export function NotFoundCard({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <Card className="mx-auto max-w-3xl space-y-3">
      <h1 tabIndex={-1} className="text-xl font-bold text-foreground outline-none">{title}</h1>
      <p className="leading-8 text-muted">{body}</p>
      {children}
    </Card>
  );
}

/** A failed READ: the Arabic message, and a manual retry only where a retry can help. */
export function LoadError({ title, message, failure, onRetry }: { title: string; message: string; failure: QuizFailureKind; onRetry: () => void }) {
  return (
    <Alert variant="danger" title={title}>
      <p>{message}</p>
      {offersQuizReadRetry(failure) && (
        <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={onRetry}>
          {QUIZ_COPY.common.retry}
        </Button>
      )}
    </Alert>
  );
}

/**
 * The per-question review of a FINALISED attempt: the chosen option and the correct one are always named in text (the
 * colour and the icon are never the only signal). Rendered for a teacher, or for a student's RELEASED result only.
 */
export function ReviewList({ review, who }: { review: ReviewItem[]; who: "student" | "teacher" }) {
  const C = QUIZ_COPY.review;
  return (
    <ol aria-label={C.title} className="space-y-4">
      {review.map((item, index) => (
        <li key={item.questionId} className="rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-subtle">{C.questionOf(index + 1)}</p>
            <Badge variant={item.correct ? "accent" : "danger"} className="whitespace-nowrap">
              {item.correct ? <CheckCircle2 aria-hidden="true" className="size-4" /> : <XCircle aria-hidden="true" className="size-4" />}
              {item.correct ? C.correct : C.wrong} · {C.earned(item.earnedPoints, item.points)}
            </Badge>
          </div>
          <p className="mt-2 text-base leading-8 font-bold break-words whitespace-pre-line text-foreground">{item.text}</p>
          <ul className="mt-3 space-y-2">
            {item.options.map((option) => {
              const chosen = option.id === item.selectedOptionId;
              const right = option.id === item.correctOptionId;
              return (
                <li
                  key={option.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-control border px-3 py-2 text-sm ${
                    right ? "border-accent/40 bg-accent-soft text-accent-strong" : chosen ? "border-danger/30 bg-danger-soft text-danger" : "border-border text-foreground"
                  }`}
                >
                  <span className="min-w-0 break-words">{optionLabel(item.type, option.text)}</span>
                  <span className="flex flex-wrap gap-2 text-xs font-bold">
                    {chosen && <span>{who === "student" ? C.yourAnswer : C.studentAnswer}</span>}
                    {right && <span>{C.correctAnswer}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {item.selectedOptionId === null && <p className="mt-2 text-sm text-muted">{who === "student" ? C.noAnswer : C.noAnswerTeacher}</p>}
        </li>
      ))}
    </ol>
  );
}

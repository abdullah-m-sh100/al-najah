"use client";

import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, ClipboardList } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Badge, Button, ButtonLink, Spinner } from "@/components/ui";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";

import { listStudentAssignments } from "../api";
import { isAssignmentId, studentAssignmentHref, studentAssignmentStatus, type StudentAssignmentStatus } from "../assignments";
import { ASSIGNMENT_COPY } from "../copy";
import { dueLine, ModeBadge } from "./assignment-ui";

const S = ASSIGNMENT_COPY.student;

const badgeVariant = (status: StudentAssignmentStatus) => (status === "graded" || status === "submitted" ? ("accent" as const) : status === "closed" ? ("danger" as const) : ("info" as const));

/**
 * `/student/groups/assignments?id=<groupId>` — the PUBLISHED assignments of a group where the student's membership is
 * approved, with the student's own status. Anything else is the server's 404 → "not available".
 */
export function StudentAssignmentsView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isAssignmentId(groupId);
  const [page, setPage] = useState(1);
  const { current, reload } = useLoad(valid, `${groupId}|${page}`, (signal) => listStudentAssignments(groupId, page, signal));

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
            <p className="mt-2 leading-8 text-muted">{S.subtitle(data.group.name)}</p>
          </header>

          {data.pagination.total === 0 ? (
            <p className="rounded-panel border border-dashed border-border bg-surface p-6 text-muted">{S.empty}</p>
          ) : (
            <ul aria-label={S.listLabel} className="grid gap-4 md:grid-cols-2">
              {data.assignments.map((a) => {
                const status = studentAssignmentStatus(a);
                return (
                  <li key={a.id}>
                    <Link
                      href={studentAssignmentHref(a.id)}
                      aria-label={S.openLabel(a.title)}
                      className="group flex h-full flex-col gap-3 rounded-panel border border-border bg-surface p-5 shadow-soft transition-colors hover:border-secondary/40 hover:bg-sky-soft/50"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <ClipboardList aria-hidden="true" className="size-5 text-primary" />
                        <Badge variant={badgeVariant(status)} className="whitespace-nowrap">{S.status[status]}</Badge>
                      </span>
                      <span className="text-lg font-extrabold break-words text-foreground">{a.title}</span>
                      <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
                        <ModeBadge mode={a.submissionMode} />
                        {ASSIGNMENT_COPY.common.maxScore(a.maxScore)}
                      </span>
                      <span className="text-sm text-subtle">{dueLine(a.dueAt)}</span>
                      {status === "closed" && <span className="text-sm font-semibold text-foreground">{S.closedUnsubmitted}</span>}
                      {a.submission?.grade && <span className="text-sm font-semibold text-foreground tabular-nums">{S.gradedLine(a.submission.grade.score, a.submission.grade.maxScore, a.submission.grade.percent)}</span>}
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
            <nav aria-label={ASSIGNMENT_COPY.common.pagination} className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronRight aria-hidden="true" className="size-4" />
                {ASSIGNMENT_COPY.common.previous}
              </Button>
              <span className="text-sm text-muted">{ASSIGNMENT_COPY.common.pageOf(page, data.pagination.totalPages)}</span>
              <Button variant="outline" size="sm" className="min-h-11" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                {ASSIGNMENT_COPY.common.next}
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

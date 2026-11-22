"use client";

import { ArrowRight, ChevronLeft, ChevronRight, ClipboardList, Lock, PencilLine, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Badge, Button, ButtonLink, Spinner } from "@/components/ui";
import { GROUP_ROUTES } from "@/features/groups/groups";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";

import { listTeacherAssignments } from "../api";
import { isAssignmentId, teacherAssignmentEditHref, teacherAssignmentNewHref, teacherAssignmentResultsHref } from "../assignments";
import { ASSIGNMENT_COPY } from "../copy";
import { AssignmentStatusBadge, dueLine, ModeBadge } from "./assignment-ui";

const T = ASSIGNMENT_COPY.teacher;

/**
 * `/teacher/groups/assignments?id=<groupId>` — the assignments of ONE own group (contract §10). A foreign or missing group is
 * the server's 404 → "not found". Must be rendered inside `<Suspense>`.
 */
export function TeacherAssignmentsView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isAssignmentId(groupId);
  const [page, setPage] = useState(1);
  const { current, reload } = useLoad(valid, `${groupId}|${page}`, (signal) => listTeacherAssignments(groupId, page, signal));

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <NotFoundCard title={T.notFoundTitle} body={T.notFoundBody}>
        <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm" className="min-h-11">
          {T.backToGroup}
        </ButtonLink>
      </NotFoundCard>
    );
  }

  const data = current?.kind === "ready" ? current.data : null;
  return (
    <div className="space-y-6">
      <ButtonLink href={`${GROUP_ROUTES.details}?id=${encodeURIComponent(groupId)}`} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {T.backToGroup}
      </ButtonLink>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{T.title}</h1>
          {data && <p className="break-words text-muted">{T.subtitle(data.group.name)}</p>}
        </div>
        {data && data.pagination.total > 0 && (
          <ButtonLink href={teacherAssignmentNewHref(groupId)} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
            <Plus aria-hidden="true" className="size-5" />
            {T.add}
          </ButtonLink>
        )}
      </header>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={T.loading} />
        </div>
      )}
      {current?.kind === "error" && <LoadError title={T.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />}

      {data && data.pagination.total === 0 && (
        <section className="rounded-panel border border-dashed border-border bg-surface p-8 text-center shadow-soft">
          <h2 className="text-lg font-extrabold text-foreground">{T.empty}</h2>
          <p className="mx-auto mt-2 max-w-md text-muted">{T.emptyHint}</p>
          <ButtonLink href={teacherAssignmentNewHref(groupId)} className="mt-5 min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
            <Plus aria-hidden="true" className="size-5" />
            {T.addFirst}
          </ButtonLink>
        </section>
      )}

      {data && data.assignments.length > 0 && (
        <ul aria-label={T.listLabel} className="space-y-3">
          {data.assignments.map((a) => (
            <li key={a.id} className="rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
              <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                <div className="flex min-w-0 gap-3">
                  <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-sky-soft text-primary">
                    <ClipboardList className="size-5" />
                  </span>
                  <div className="min-w-0 space-y-1.5">
                    <h2 className="text-lg font-extrabold break-words text-foreground">{a.title}</h2>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <AssignmentStatusBadge status={a.status} />
                      <ModeBadge mode={a.submissionMode} />
                      {a.status === "published" && a.closed && <Badge variant="danger" className="whitespace-nowrap">{ASSIGNMENT_COPY.common.closed}</Badge>}
                      {a.locked && (
                        <span className="inline-flex items-center gap-1 text-subtle" title={T.lockedHint}>
                          <Lock aria-hidden="true" className="size-4" />
                          {T.locked}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted">
                      {ASSIGNMENT_COPY.common.maxScore(a.maxScore)} · {dueLine(a.dueAt)}
                    </p>
                    <p className="text-sm text-subtle tabular-nums">{T.participation(a.participation.submissions, a.participation.graded)}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 md:justify-end">
                  <ButtonLink href={teacherAssignmentResultsHref(a.id)} size="sm" className="min-h-11">
                    {T.manage}
                    <span className="sr-only">: {a.title}</span>
                  </ButtonLink>
                  <ButtonLink href={teacherAssignmentEditHref(a.id)} variant="outline" size="sm" className="min-h-11">
                    <PencilLine aria-hidden="true" className="size-4" />
                    {T.edit}
                    <span className="sr-only">: {a.title}</span>
                  </ButtonLink>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {data && data.pagination.totalPages > 1 && (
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
    </div>
  );
}

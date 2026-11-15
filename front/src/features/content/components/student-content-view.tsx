"use client";

import { ArrowLeft, ArrowRight, BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { listStudentLessons } from "../api";
import { classifyContentFailure, isContentId, offersReadRetry, previewText, studentLessonHref, type ContentFailureKind } from "../content";
import { CONTENT_COPY } from "../copy";
import type { StudentLessonListResponse } from "../types";
import { contentErrorMessage } from "./content-ui";

const S = CONTENT_COPY.student;
type Loaded = { key: string } & ({ kind: "ready"; data: StudentLessonListResponse } | { kind: "error"; failure: ContentFailureKind; message: string });

/**
 * `/student/groups/content?id=<groupId>` — the PUBLISHED lessons of a group where the student's membership is approved.
 * Anything else (pending, rejected, removed, left, another group) is the server's 404 → "content not available".
 */
export function StudentContentView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isContentId(groupId);
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${groupId}|${page}|${reloads}`;

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    listStudentLessons(groupId, page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyContentFailure(error) : "generic", message: contentErrorMessage(error) });
      });
    return () => controller.abort();
  }, [groupId, valid, page, requestKey, reportApiError]);

  const current = valid ? (loaded?.key === requestKey ? loaded : null) : ({ key: "", kind: "error", failure: "not_found", message: "" } as Loaded);

  return (
    <div className="mx-auto w-full max-w-page space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <ButtonLink href="/student" variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {S.back}
      </ButtonLink>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={S.loading} />
        </div>
      )}

      {current?.kind === "error" &&
        (current.failure === "not_found" ? (
          <Card className="space-y-3">
            <h1 tabIndex={-1} className="text-xl font-bold text-foreground outline-none">{S.notFoundTitle}</h1>
            <p className="leading-8 text-muted">{S.notFoundBody}</p>
          </Card>
        ) : (
          <Alert variant="danger" title={S.loadFailed}>
            <p>{current.message}</p>
            {offersReadRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
                {S.retry}
              </Button>
            )}
          </Alert>
        ))}

      {current?.kind === "ready" && (
        <>
          <header className="rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
            <p className="text-sm font-semibold text-subtle">{S.title}</p>
            <h1 tabIndex={-1} className="mt-1 text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{current.data.group.name}</h1>
            <p className="mt-2 text-muted">{S.subtitle(current.data.group.name)}</p>
          </header>

          {current.data.pagination.total === 0 ? (
            <Card>
              <p className="text-muted">{S.empty}</p>
            </Card>
          ) : (
            <ol aria-label={S.listLabel} className="grid gap-4 md:grid-cols-2">
              {current.data.lessons.map((lesson, index) => {
                const number = (current.data.pagination.page - 1) * current.data.pagination.pageSize + index + 1;
                return (
                  <li key={lesson.id}>
                    <Link
                      href={studentLessonHref(lesson.id)}
                      className="group flex h-full flex-col gap-3 rounded-panel border border-border bg-surface p-5 shadow-soft transition-colors hover:border-secondary/40 hover:bg-sky-soft/50"
                      aria-label={S.openLabel(lesson.title)}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-subtle">
                        <BookOpen aria-hidden="true" className="size-4 text-primary" />
                        {S.lessonNumber(number)}
                      </span>
                      <span className="text-lg font-extrabold break-words text-foreground">{lesson.title}</span>
                      {lesson.description && <span className="break-words text-sm leading-7 text-muted">{previewText(lesson.description)}</span>}
                      <span className="mt-auto flex items-center justify-between gap-2 pt-2 text-sm">
                        <span className="text-subtle">{S.attachments(lesson.attachments.pdf, lesson.attachments.video)}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-primary">
                          {S.open}
                          <ArrowLeft aria-hidden="true" className="size-4" />
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}

          {current.data.pagination.totalPages > 1 && (
            <nav aria-label={S.pagination} className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronRight aria-hidden="true" className="size-4" />
                {S.previous}
              </Button>
              <span className="text-sm text-muted">{S.pageOf(page, current.data.pagination.totalPages)}</span>
              <Button variant="outline" size="sm" className="min-h-11" disabled={page >= current.data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                {S.next}
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

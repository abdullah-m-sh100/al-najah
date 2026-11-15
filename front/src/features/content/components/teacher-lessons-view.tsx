"use client";

import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, FileText, Plus, Settings2, Video } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { GROUP_ROUTES } from "@/features/groups/groups";
import { isApiError } from "@/lib/api-client";

import { deleteLesson, listTeacherLessons, moveLesson, publishLesson, unpublishLesson } from "../api";
import { classifyContentFailure, isContentId, offersReadRetry, previewText, teacherLessonEditHref, teacherLessonNewHref, type ContentFailureKind } from "../content";
import { CONTENT_COPY } from "../copy";
import type { TeacherLessonListResponse, TeacherLessonSummary } from "../types";
import { contentErrorMessage, LessonStatusBadge } from "./content-ui";

const T = CONTENT_COPY.teacher;
type Loaded = { key: string } & ({ kind: "ready"; data: TeacherLessonListResponse } | { kind: "error"; failure: ContentFailureKind; message: string });
type Action = { kind: "publish" | "unpublish" | "delete"; lesson: TeacherLessonSummary };

/**
 * `/teacher/groups/lessons?id=<groupId>` — the lessons of ONE own group (contract §9). A foreign or missing group is the
 * same 404 → "not found". Publication and deletion are confirmed in a dialog; every action is sent once and never retried
 * automatically; a conflict reloads the list. Must be rendered inside `<Suspense>`.
 */
export function TeacherLessonsView() {
  const search = useSearchParams();
  const groupId = search.get("id") ?? "";
  const valid = isContentId(groupId);
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "danger"; text: string } | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const requestKey = `${groupId}|${page}|${reloads}`;
  const reload = () => setReloads((n) => n + 1);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    listTeacherLessons(groupId, page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyContentFailure(error) : "generic", message: contentErrorMessage(error) });
      });
    return () => controller.abort();
  }, [groupId, valid, page, requestKey, reportApiError]);

  const current = valid ? (loaded?.key === requestKey ? loaded : null) : ({ key: requestKey, kind: "error", failure: "not_found", message: "" } as Loaded);

  async function confirm() {
    if (!action || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    const { lesson } = action;
    try {
      if (action.kind === "publish") await publishLesson(lesson.id, lesson.revision);
      else if (action.kind === "unpublish") await unpublishLesson(lesson.id, lesson.revision);
      else await deleteLesson(lesson.id, lesson.revision);
      setNotice({ tone: "success", text: action.kind === "publish" ? T.published(lesson.title) : action.kind === "unpublish" ? T.unpublished(lesson.title) : T.deleted(lesson.title) });
      setAction(null);
      reload();
    } catch (error) {
      if (reportApiError(error)) return setAction(null);
      const kind = isApiError(error) ? classifyContentFailure(error) : "generic";
      if (kind === "revision_conflict" || kind === "status_conflict" || kind === "not_found") {
        setNotice({ tone: "info", text: T.stale });
        setAction(null);
        reload();
      } else setDialogError(contentErrorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function move(lesson: TeacherLessonSummary, direction: "up" | "down", orderVersion: number) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await moveLesson(lesson.id, direction, orderVersion);
      setNotice({ tone: "success", text: T.moved });
    } catch (error) {
      if (!reportApiError(error)) {
        const kind = isApiError(error) ? classifyContentFailure(error) : "generic";
        setNotice({ tone: kind === "order_conflict" ? "info" : "danger", text: kind === "order_conflict" ? T.orderConflict : contentErrorMessage(error) });
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
      reload();
    }
  }

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <Card className="mx-auto max-w-3xl space-y-3">
        <h1 tabIndex={-1} className="text-xl font-bold text-foreground outline-none">{T.notFoundTitle}</h1>
        <p className="text-muted">{T.notFoundBody}</p>
        <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm" className="min-h-11">
          {T.back}
        </ButtonLink>
      </Card>
    );
  }

  const data = current?.kind === "ready" ? current.data : null;
  const dialog = action
    ? {
        publish: { title: T.publishTitle, body: T.publishBody(action.lesson.title), confirm: T.publishConfirm, busy: T.publishing, variant: "primary" as const },
        unpublish: { title: T.unpublishTitle, body: T.unpublishBody(action.lesson.title), confirm: T.unpublishConfirm, busy: T.unpublishing, variant: "danger" as const },
        delete: { title: T.deleteTitle, body: T.deleteBody(action.lesson.title), confirm: T.deleteConfirm, busy: T.deleting, variant: "danger" as const },
      }[action.kind]
    : null;
  const full = data ? data.quota.lessons >= data.quota.max : false;

  return (
    <div className="space-y-6">
      <ButtonLink href={`${GROUP_ROUTES.details}?id=${encodeURIComponent(groupId)}`} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {T.back}
      </ButtonLink>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{T.title}</h1>
          {data && <p className="break-words text-muted">{T.subtitle(data.group.name)}</p>}
          {data && <p className="text-sm text-subtle tabular-nums">{T.quota(data.quota.lessons, data.quota.max)}</p>}
        </div>
        {data && data.pagination.total > 0 && !full && (
          <ButtonLink href={teacherLessonNewHref(groupId)} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
            <Plus aria-hidden="true" className="size-5" />
            {T.add}
          </ButtonLink>
        )}
      </header>

      {full && <Alert variant="info">{T.limitReached}</Alert>}
      <div aria-live="polite" role="status">
        {notice && <Alert variant={notice.tone}>{notice.text}</Alert>}
      </div>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={T.loading} />
        </div>
      )}

      {current?.kind === "error" && (
        <Alert variant="danger" title={T.loadFailed}>
          <p>{current.message}</p>
          {offersReadRetry(current.failure) && (
            <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
              {T.retry}
            </Button>
          )}
        </Alert>
      )}

      {data && data.pagination.total === 0 && (
        <section className="rounded-panel border border-dashed border-border bg-surface p-8 text-center shadow-soft">
          <h2 className="text-lg font-extrabold text-foreground">{T.empty}</h2>
          <p className="mx-auto mt-2 max-w-md text-muted">{T.emptyHint}</p>
          <ButtonLink href={teacherLessonNewHref(groupId)} className="mt-5 min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
            <Plus aria-hidden="true" className="size-5" />
            {T.addFirst}
          </ButtonLink>
        </section>
      )}

      {data && data.lessons.length > 0 && (
        <ol aria-label={T.listLabel} className="space-y-3">
          {data.lessons.map((lesson, index) => {
            const number = (data.pagination.page - 1) * data.pagination.pageSize + index + 1;
            const first = number === 1;
            const last = number === data.pagination.total;
            return (
              <li key={lesson.id} className="rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div className="flex min-w-0 gap-3">
                    <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-sky-soft font-extrabold text-primary tabular-nums">
                      {number}
                    </span>
                    <div className="min-w-0 space-y-1.5">
                      <p className="text-xs font-semibold text-subtle">{T.order(number)}</p>
                      <h2 className="text-lg font-extrabold break-words text-foreground">{lesson.title}</h2>
                      <p className="break-words text-sm leading-7 text-muted">{previewText(lesson.description) ?? T.noDescription}</p>
                      <div className="flex flex-wrap items-center gap-2 text-sm text-subtle">
                        <LessonStatusBadge status={lesson.status} />
                        <span className="inline-flex items-center gap-1">
                          <FileText aria-hidden="true" className="size-4" />
                          <Video aria-hidden="true" className="size-4" />
                          {T.attachments(lesson.attachments.pdf, lesson.attachments.video)}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 md:justify-end">
                    <ButtonLink href={teacherLessonEditHref(lesson.id)} size="sm" className="min-h-11">
                      <Settings2 aria-hidden="true" className="size-4" />
                      {T.manage}
                      <span className="sr-only">: {lesson.title}</span>
                    </ButtonLink>
                    <Button size="sm" variant="outline" className="min-h-11" disabled={busy} onClick={() => { setDialogError(null); setAction({ kind: lesson.status === "published" ? "unpublish" : "publish", lesson }); }}>
                      {lesson.status === "published" ? T.unpublish : T.publish}
                      <span className="sr-only">: {lesson.title}</span>
                    </Button>
                    <div className="flex gap-1" role="group" aria-label={T.order(number)}>
                      <Button size="sm" variant="ghost" className="min-h-11 min-w-11 px-2" disabled={busy || first} aria-label={T.moveLabel(lesson.title, "up")} title={T.moveUp} onClick={() => void move(lesson, "up", data.orderVersion)}>
                        <ArrowUp aria-hidden="true" className="size-4" />
                      </Button>
                      <Button size="sm" variant="ghost" className="min-h-11 min-w-11 px-2" disabled={busy || last} aria-label={T.moveLabel(lesson.title, "down")} title={T.moveDown} onClick={() => void move(lesson, "down", data.orderVersion)}>
                        <ArrowDown aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                    <Button size="sm" variant="ghost" className="min-h-11 text-danger" disabled={busy} onClick={() => { setDialogError(null); setAction({ kind: "delete", lesson }); }}>
                      {T.delete}
                      <span className="sr-only">: {lesson.title}</span>
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {data && data.pagination.totalPages > 1 && (
        <nav aria-label={T.pagination} className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <ChevronRight aria-hidden="true" className="size-4" />
            {T.previous}
          </Button>
          <span className="text-sm text-muted">{T.pageOf(page, data.pagination.totalPages)}</span>
          <Button variant="outline" size="sm" className="min-h-11" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
            {T.next}
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Button>
        </nav>
      )}

      <ConfirmDialog
        open={action !== null}
        title={dialog?.title ?? ""}
        description={dialog?.body ?? ""}
        confirmLabel={dialog?.confirm ?? ""}
        busyLabel={dialog?.busy ?? ""}
        confirmVariant={dialog?.variant ?? "primary"}
        busy={busy}
        error={dialogError}
        onConfirm={() => void confirm()}
        onCancel={() => setAction(null)}
      />
    </div>
  );
}

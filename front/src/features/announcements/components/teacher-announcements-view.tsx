"use client";

import { ArrowRight, Edit3, Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Alert, Badge, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { GROUP_ROUTES } from "@/features/groups/groups";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { deleteAnnouncement, listTeacherAnnouncements, publishAnnouncement } from "../api";
import { formatAnnouncementDateTime, isAnnouncementId, teacherAnnouncementEditHref, teacherAnnouncementNewHref } from "../announcements";
import { ANNOUNCEMENT_COPY as C } from "../copy";
import type { TeacherAnnouncement } from "../types";
import { formatErrorMessage } from "./error-message";
import { AnnouncementPager } from "./pager";

export function TeacherAnnouncementsView() {
  const searchParams = useSearchParams();
  const groupId = searchParams.get("id") ?? "";
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { current, reload } = useLoad(isAnnouncementId(groupId), `announcements|${groupId}|${page}`, (signal) =>
    listTeacherAnnouncements(groupId, page, signal),
  );

  /** One confirmed write; a revision conflict reads the list again so the next try uses the stored revision. */
  async function act(item: TeacherAnnouncement, question: string, action: () => Promise<unknown>) {
    if (!window.confirm(question)) return;
    setBusyId(item.id);
    setActionError(null);
    try {
      await action();
      reload();
    } catch (error) {
      if (reportApiError(error)) return;
      setActionError(formatErrorMessage(error));
      if (isApiError(error) && error.status === 409) reload();
    } finally {
      setBusyId(null);
    }
  }

  const back = (
    <Link href={`${GROUP_ROUTES.details}?id=${encodeURIComponent(groupId)}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
      <ArrowRight aria-hidden="true" className="size-4" />
      {C.backToGroup}
    </Link>
  );

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <NotFoundCard title={C.notFoundTitle} body={C.notFoundBody}>
        {back}
      </NotFoundCard>
    );
  }

  return (
    <div className="space-y-6">
      {back}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-foreground">{C.title}</h1>
          <p className="text-sm text-muted">{C.subtitleTeacher}</p>
        </div>
        <ButtonLink href={teacherAnnouncementNewHref(groupId)} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
          <Plus aria-hidden="true" className="size-4" />
          {C.newAnnouncement}
        </ButtonLink>
      </header>

      {actionError && <Alert variant="danger">{actionError}</Alert>}

      {current === null ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" label={C.loading} />
        </div>
      ) : current.kind === "error" ? (
        <LoadError title={C.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
      ) : (
        <>
          {current.data.announcements.length === 0 ? (
            <Card className="p-12 text-center">
              <p className="text-muted">{C.emptyTeacher}</p>
            </Card>
          ) : (
            <ul className="space-y-4">
              {current.data.announcements.map((item) => (
                <li key={item.id}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center gap-3">
                          <Badge variant={item.status === "published" ? "accent" : "info"}>
                            {item.status === "published" ? C.publishedBadge : C.draftBadge}
                          </Badge>
                          <h2 className="text-lg font-bold break-words text-foreground">{item.title}</h2>
                        </div>
                        <p className="text-xs text-subtle">
                          {item.publishedAt
                            ? `${C.publishedAt} ${formatAnnouncementDateTime(item.publishedAt)}`
                            : `${C.createdAt} ${formatAnnouncementDateTime(item.createdAt)}`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {item.status === "draft" && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            disabled={busyId !== null}
                            onClick={() => void act(item, C.publishConfirm, () => publishAnnouncement(item.id, { revision: item.revision }))}
                          >
                            <Send aria-hidden="true" className="size-4" />
                            {C.publishNow}
                            <span className="sr-only">: {item.title}</span>
                          </Button>
                        )}
                        <ButtonLink href={teacherAnnouncementEditHref(item.id)} variant="outline" size="sm" className="min-h-11">
                          <Edit3 aria-hidden="true" className="size-4" />
                          {C.edit}
                          <span className="sr-only">: {item.title}</span>
                        </ButtonLink>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="min-h-11 text-danger hover:bg-danger-soft"
                          disabled={busyId !== null}
                          aria-label={`${C.deleteAction}: ${item.title}`}
                          onClick={() => void act(item, C.deleteConfirm, () => deleteAnnouncement(item.id, { revision: item.revision }))}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                        </Button>
                      </div>
                    </div>

                    <p className="mt-4 text-sm leading-8 break-words whitespace-pre-wrap text-foreground">{item.body}</p>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          <AnnouncementPager page={page} totalPages={current.data.pagination.totalPages} setPage={setPage} />
        </>
      )}
    </div>
  );
}

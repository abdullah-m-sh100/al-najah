"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Card, Spinner } from "@/components/ui";
import { STUDENT_ROUTES } from "@/features/memberships/student-shell";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";

import { listStudentAnnouncements } from "../api";
import { formatAnnouncementDateTime, isAnnouncementId } from "../announcements";
import { ANNOUNCEMENT_COPY as C } from "../copy";
import { AnnouncementPager } from "./pager";

export function StudentAnnouncementsView() {
  const searchParams = useSearchParams();
  const groupId = searchParams.get("id") ?? "";
  const [page, setPage] = useState(1);

  const { current, reload } = useLoad(isAnnouncementId(groupId), `announcements|${groupId}|${page}`, (signal) =>
    listStudentAnnouncements(groupId, page, signal),
  );

  const back = (
    <Link href={STUDENT_ROUTES.dashboard} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
      <ArrowRight aria-hidden="true" className="size-4" />
      {C.backToDashboard}
    </Link>
  );

  // A foreign group, a lost membership or a malformed id look the same: nothing is disclosed.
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
      <header className="space-y-1">
        <h1 className="text-2xl font-black text-foreground">{C.title}</h1>
        <p className="text-sm text-muted">{C.subtitleStudent}</p>
      </header>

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
              <p className="text-muted">{C.emptyStudent}</p>
            </Card>
          ) : (
            <ul className="space-y-4">
              {current.data.announcements.map((item) => (
                <li key={item.id}>
                  <Card>
                    <h2 className="text-lg font-bold break-words text-foreground">{item.title}</h2>
                    <p className="text-xs text-subtle">
                      {C.publishedAt} <time dateTime={item.publishedAt}>{formatAnnouncementDateTime(item.publishedAt)}</time>
                    </p>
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

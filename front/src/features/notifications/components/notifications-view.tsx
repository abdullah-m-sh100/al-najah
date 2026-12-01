"use client";

import { Check, CheckCheck, ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card, Spinner } from "@/components/ui";
import { formatErrorMessage } from "@/features/announcements/components/error-message";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LoadError } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";

import { listNotifications, markAllNotificationsRead, markNotificationRead } from "../api";
import { NOTIFICATION_COPY as C } from "../copy";
import { formatNotificationDateTime, notificationHref, NOTIFICATIONS_CHANGED_EVENT } from "../navigation";
import type { AppNotification, InboxRole } from "../types";

export function NotificationsView() {
  const router = useRouter();
  const { state, reportApiError } = useAuth();
  const user = state.status === "authenticated" ? state.user : null;
  const role: InboxRole | null = user?.role === "teacher" || user?.role === "student" ? user.role : null;

  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // The route guard admits only an approved teacher or student, so `role` is set before this view is shown.
  const { current, reload } = useLoad(role !== null, `notifications|${role}|${page}|${unreadOnly}`, (signal) =>
    listNotifications(role ?? "student", page, unreadOnly, signal),
  );

  const changed = () => {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
    reload();
  };

  async function run(action: () => Promise<unknown>, after: () => void) {
    setBusy(true);
    setActionError(null);
    try {
      await action();
      after();
    } catch (error) {
      if (!reportApiError(error)) setActionError(formatErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const markAll = (who: InboxRole) =>
    run(
      () => markAllNotificationsRead(who),
      () => {
        setPage(1);
        changed();
      },
    );

  const markOne = (who: InboxRole, id: string) => run(() => markNotificationRead(who, id), changed);

  const openTarget = async (who: InboxRole, item: AppNotification) => {
    if (!item.read) {
      try {
        await markNotificationRead(who, item.id);
        window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
      } catch (error) {
        if (reportApiError(error)) return;
      }
    }
    router.push(notificationHref(item, who));
  };

  if (!role) return null;

  const data = current?.kind === "ready" ? current.data : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-black text-foreground">{C.title}</h1>
          <p className="text-sm text-muted">{unreadOnly ? C.unreadOnly : C.allNotifications}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label={C.filterLabel} className="flex gap-2">
            {[false, true].map((value) => (
              <Button
                key={String(value)}
                variant={unreadOnly === value ? "primary" : "outline"}
                size="sm"
                className="min-h-11"
                aria-pressed={unreadOnly === value}
                onClick={() => {
                  setUnreadOnly(value);
                  setPage(1);
                }}
              >
                {value ? C.unreadOnly : C.allNotifications}
              </Button>
            ))}
          </div>
          <Button variant="outline" size="sm" className="min-h-11" disabled={busy || !data} onClick={() => void markAll(role)}>
            <CheckCheck aria-hidden="true" className="size-4" />
            {C.markAllRead}
          </Button>
        </div>
      </header>

      {actionError && <Alert variant="danger">{actionError}</Alert>}

      {current === null ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" label={C.loading} />
        </div>
      ) : current.kind === "error" ? (
        <LoadError title={C.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
      ) : current.data.notifications.length === 0 ? (
        <Card className="p-12 text-center">
          <p className="text-muted">{unreadOnly ? C.emptyUnread : C.emptyAll}</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {current.data.notifications.map((item) => (
            <li key={item.id}>
              <Card className={`p-5 ${item.read ? "" : "border-secondary/40 bg-sky-soft"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="max-w-2xl min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2">
                      {!item.read && (
                        <>
                          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />
                          <span className="sr-only">{C.unreadMark}</span>
                        </>
                      )}
                      <h2 className="text-base font-bold break-words text-foreground">{item.title}</h2>
                    </div>
                    <p className="text-sm leading-7 break-words text-foreground">{item.body}</p>
                    <time dateTime={item.createdAt} className="block pt-1 text-xs text-subtle">{formatNotificationDateTime(item.createdAt)}</time>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!item.read && (
                      <Button variant="ghost" size="sm" className="min-h-11" disabled={busy} onClick={() => void markOne(role, item.id)}>
                        <Check aria-hidden="true" className="size-4" />
                        {C.markRead}
                        <span className="sr-only">: {item.title}</span>
                      </Button>
                    )}
                    <Button variant="outline" size="sm" className="min-h-11" onClick={() => void openTarget(role, item)}>
                      <ExternalLink aria-hidden="true" className="size-4" />
                      {C.openTarget}
                      <span className="sr-only">: {item.title}</span>
                    </Button>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {data && (data.pagination.totalPages > 1 || page > 1) && (
        <nav aria-label={C.pagination} className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <ChevronRight aria-hidden="true" className="size-4" />
            {C.previous}
          </Button>
          <span className="text-sm text-muted">{C.pageOf(data.pagination.page, data.pagination.totalPages)}</span>
          <Button variant="outline" size="sm" className="min-h-11" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
            {C.next}
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Button>
        </nav>
      )}
    </div>
  );
}

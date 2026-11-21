"use client";

import { History } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Alert, Button, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import type { AccountStatus } from "@/features/auth/types";
import { isApiError } from "@/lib/api-client";

import { listStudentAuditEvents } from "../api";
import { classifyStudentFailure, isRepairReason, isRepairedEvent, offersStudentRetry, type StudentFailureKind } from "../students";
import { AUDIT_COPY, STUDENT_COPY, STUDENT_STATUS_LABELS, auditActionLabel } from "../students-copy";
import { formatDateTime } from "../teachers";
import type { AdminAuditEvent, AuditLogResponse } from "../types";
import { adminErrorMessage } from "./error-message";

type Loaded = { key: string } & ({ kind: "ready"; data: AuditLogResponse } | { kind: "error"; failure: StudentFailureKind; message: string });

const statusName = (status: string | undefined): string =>
  status !== undefined && status in STUDENT_STATUS_LABELS ? STUDENT_STATUS_LABELS[status as AccountStatus] : AUDIT_COPY.unknownStatus;

function actorName(event: AdminAuditEvent): string {
  if (event.actor.type === "system") return event.actor.label ?? AUDIT_COPY.systemActor;
  return event.actor.fullName ?? AUDIT_COPY.actorUnavailable;
}

/**
 * «سجل الحساب» (08 §3.2 section 5, P2 §14.1): the audit events of THIS student, newest first, read only, from
 * `GET /admin/audit-log?targetType=student&targetId=…` (admins only; the route itself refuses anyone else). The reason is
 * collapsed by default and is rendered as text (never as HTML). A reason given during a repair of the log is labelled as
 * such and is never presented as the original reason. There is no edit, delete, repair or export control.
 *
 * `version` changes after every status action, so the history is read again together with the student. The parent also
 * mounts it with `key={version}`, so the newest page is shown again after an action.
 */
export function StudentAuditTimeline({ studentId, version }: { studentId: string; version: number }) {
  const { reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${studentId}|${page}|${reloads}|${version}`;
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    listStudentAuditEvents(studentId, page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        const failure = isApiError(error) ? classifyStudentFailure(error) : "generic";
        setLoaded({ key: requestKey, kind: "error", failure, message: adminErrorMessage(error) });
      });
    return () => controller.abort();
  }, [studentId, page, requestKey, reportApiError]);

  const current = loaded?.key === requestKey ? loaded : null;

  return (
    <Card className="space-y-4 rounded-panel shadow-soft" aria-labelledby={headingId}>
      <div className="space-y-1">
        <h2 id={headingId} className="flex items-center gap-2 text-lg font-extrabold text-foreground">
          <History aria-hidden="true" className="size-5 text-primary" />
          {AUDIT_COPY.section}
        </h2>
        <p className="text-sm text-muted">{AUDIT_COPY.hint}</p>
      </div>

      <div aria-live="polite">
        {current === null && (
          <div className="flex justify-center py-8">
            <Spinner label={AUDIT_COPY.loading} />
          </div>
        )}
        {current?.kind === "error" && (
          <Alert variant="danger" title={STUDENT_COPY.errors.loadFailed}>
            <p>{current.message}</p>
            {offersStudentRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={() => setReloads((n) => n + 1)}>
                {STUDENT_COPY.errors.retry}
              </Button>
            )}
          </Alert>
        )}
        {current?.kind === "ready" && current.data.events.length === 0 && <p className="text-muted">{AUDIT_COPY.empty}</p>}
      </div>

      {current?.kind === "ready" && current.data.events.length > 0 && (
        <>
          <ol className="space-y-3" aria-label={AUDIT_COPY.caption}>
            {current.data.events.map((event) => (
              <li key={event.id} className="space-y-2 rounded-control border border-border bg-background/60 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-bold text-foreground">{auditActionLabel(event.action)}</p>
                  <time dateTime={event.at} className="text-sm text-muted">
                    {formatDateTime(event.at)}
                  </time>
                </div>
                <dl className="grid gap-1.5 text-sm sm:grid-cols-2">
                  <div className="flex flex-wrap gap-x-2">
                    <dt className="text-muted">{AUDIT_COPY.actor}:</dt>
                    <dd className="font-semibold">{actorName(event)}</dd>
                  </div>
                  {(event.before || event.after) && (
                    <div className="flex flex-wrap gap-x-2">
                      <dt className="text-muted">{AUDIT_COPY.transition}:</dt>
                      <dd className="font-semibold">
                        {statusName(event.before?.status)} <span aria-hidden="true">{AUDIT_COPY.arrow}</span>
                        <span className="sr-only"> إلى </span> {statusName(event.after?.status)}
                      </dd>
                    </div>
                  )}
                </dl>
                {isRepairedEvent(event) && <p className="text-xs text-muted">{AUDIT_COPY.repairedNote}</p>}
                {typeof event.reason === "string" && event.reason !== "" ? (
                  <details className="rounded-control border border-border bg-surface px-3 py-2">
                    <summary className="min-h-11 cursor-pointer content-center text-sm font-bold text-primary">{AUDIT_COPY.showReason}</summary>
                    <p className="mt-2 text-sm font-semibold text-muted">{isRepairReason(event) ? AUDIT_COPY.repairReasonLabel : AUDIT_COPY.reasonLabel}</p>
                    <p className="mt-1 text-sm leading-7 whitespace-pre-line break-words">{event.reason}</p>
                  </details>
                ) : (
                  <p className="text-xs text-muted">{AUDIT_COPY.noReason}</p>
                )}
              </li>
            ))}
          </ol>
          {current.data.pagination.totalPages > 1 && (
            <nav aria-label={STUDENT_COPY.pagination.label} className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
                {STUDENT_COPY.pagination.previous}
              </Button>
              <p className="text-sm font-semibold text-muted">{STUDENT_COPY.pagination.pageOf(page, current.data.pagination.totalPages)}</p>
              <Button variant="outline" className="min-h-11" disabled={page >= current.data.pagination.totalPages} onClick={() => setPage((n) => n + 1)}>
                {STUDENT_COPY.pagination.next}
              </Button>
            </nav>
          )}
        </>
      )}
    </Card>
  );
}

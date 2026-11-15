"use client";

import { ArrowRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Alert, Button, ButtonLink, Card, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { GRADE_LEVEL_LABELS } from "@/features/auth/copy";
import { fieldErrorsFrom, fieldMessage, getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { approveTeacher, getTeacher, rejectTeacher } from "../api";
import { ADMIN_COPY } from "../copy";
import {
  REASON_MAX_LENGTH,
  backToListHref,
  canDecide,
  checkReason,
  classifyFailure,
  formatDate,
  formatDateTime,
  isTeacherId,
  offersRetry,
  reasonLength,
  reloadsAfter,
  type FailureKind,
} from "../teachers";
import type { AdminTeacherDetails } from "../types";
import { ConfirmDialog } from "./confirm-dialog";
import { adminErrorMessage } from "./error-message";
import { TeacherStatusBadge } from "./status-badge";

type Loaded = { key: string } & (
  | { kind: "ready"; teacher: AdminTeacherDetails }
  | { kind: "error"; failure: FailureKind; message: string }
);

type Notice = { variant: "success" | "danger" | "info"; text: string };

/**
 * `/admin/teachers/details?id=<id>` — one teacher (contract §4.2) and the two decisions (§4.3, §4.4).
 *
 * Nothing is optimistic: after a decision — successful or not — the teacher is loaded again from the server and the
 * page shows what the server says. A decision is sent at most once per confirmation (a ref blocks a second click
 * before React re-renders) and is never retried automatically. Must be rendered inside `<Suspense>`.
 */
export function TeacherDetailsView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const backHref = backToListHref(search.get("from"));
  const { reportApiError } = useAuth();
  const validId = isTeacherId(id);

  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${id}|${reloads}`;

  const [dialog, setDialog] = useState<"approve" | "reject" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    getTeacher(id, controller.signal)
      .then(({ teacher }) => setLoaded({ key: requestKey, kind: "ready", teacher }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        const failure = isApiError(error) ? classifyFailure(error) : "generic";
        setLoaded({ key: requestKey, kind: "error", failure, message: adminErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, requestKey, reportApiError]);

  const reload = useCallback(() => setReloads((n) => n + 1), []);

  // A malformed id never reaches the API: it is simply "not found".
  const current: Loaded | null = validId
    ? loaded?.key === requestKey
      ? loaded
      : null
    : { key: requestKey, kind: "error", failure: "not_found", message: "" };
  // While a reload runs after a decision, keep showing the last teacher (with the actions disabled) instead of a spinner.
  const shown = current ?? (loaded?.kind === "ready" ? loaded : null);
  const refreshing = current === null && shown !== null;

  const openDialog = (which: "approve" | "reject") => {
    setNotice(null);
    setDialogError(null);
    setReasonError(null);
    if (which === "reject") setReason("");
    setDialog(which);
  };

  const closeDialog = () => {
    if (inFlight.current) return;
    setDialog(null);
  };

  const fail = (error: unknown) => {
    if (reportApiError(error)) {
      setDialog(null);
      return;
    }
    const failure = isApiError(error) ? classifyFailure(error) : "generic";
    if (failure === "validation" && isApiError(error)) {
      const issue = fieldErrorsFrom(error).reason;
      setReasonError(issue ?? getErrorMessage(error));
      reasonRef.current?.focus();
      return;
    }
    if (reloadsAfter(failure)) {
      // Decided meanwhile, profile missing, or gone: close, say so, and show what the server holds now.
      setDialog(null);
      setNotice({
        variant: failure === "conflict" ? "info" : "danger",
        text: failure === "conflict" ? ADMIN_COPY.errors.conflict : adminErrorMessage(error),
      });
      reload();
      return;
    }
    // Network, forbidden, rate limit, server error: stay in the dialog; the admin decides whether to try again
    // (nothing is retried automatically).
    setDialogError(adminErrorMessage(error));
  };

  const decide = async () => {
    if (inFlight.current || dialog === null) return;
    let reasonToSend: string | null = null;
    if (dialog === "reject") {
      const check = checkReason(reason);
      if (!check.ok) {
        setReasonError(fieldMessage("reason", check.code));
        reasonRef.current?.focus();
        return;
      }
      reasonToSend = check.reason;
    }
    inFlight.current = true;
    setSubmitting(true);
    setDialogError(null);
    setReasonError(null);
    try {
      if (dialog === "approve") await approveTeacher(id);
      else await rejectTeacher(id, reasonToSend);
      setNotice({ variant: "success", text: dialog === "approve" ? ADMIN_COPY.approve.success : ADMIN_COPY.reject.success });
      setDialog(null);
      reload(); // show the server's record, not a locally guessed one
    } catch (error) {
      fail(error);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <ButtonLink href={backHref} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {ADMIN_COPY.details.back}
      </ButtonLink>

      {/* Success and outcome messages of decisions. */}
      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <Alert variant={notice.variant === "danger" ? "danger" : notice.variant} role="status">
            {notice.text}
          </Alert>
        )}
      </div>

      {shown === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={ADMIN_COPY.details.loading} />
        </div>
      )}

      {shown?.kind === "error" &&
        (shown.failure === "not_found" ? (
          <Card className="space-y-3 rounded-panel shadow-soft">
            <h1 className="text-xl font-extrabold text-foreground">{ADMIN_COPY.details.notFoundTitle}</h1>
            <p className="text-muted">{ADMIN_COPY.details.notFoundBody}</p>
            <ButtonLink href={backHref} variant="outline" size="sm">
              {ADMIN_COPY.details.back}
            </ButtonLink>
          </Card>
        ) : (
          <Alert variant="danger" title={ADMIN_COPY.errors.loadFailed}>
            <p>{shown.message}</p>
            {offersRetry(shown.failure) && (
              <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
                {ADMIN_COPY.common.retry}
              </Button>
            )}
          </Alert>
        ))}

      {shown?.kind === "ready" && (
        <TeacherRecord
          teacher={shown.teacher}
          busy={refreshing || submitting}
          onApprove={() => openDialog("approve")}
          onReject={() => openDialog("reject")}
        />
      )}

      {shown?.kind === "ready" && (
        <>
          <ConfirmDialog
            open={dialog === "approve"}
            title={ADMIN_COPY.approve.title}
            description={ADMIN_COPY.approve.body(shown.teacher.fullName)}
            confirmLabel={ADMIN_COPY.approve.confirm}
            busyLabel={ADMIN_COPY.approve.submitting}
            busy={submitting}
            error={dialogError}
            onConfirm={() => void decide()}
            onCancel={closeDialog}
          >
            <p className="text-sm text-muted">{ADMIN_COPY.notification.note}</p>
          </ConfirmDialog>
          <ConfirmDialog
            open={dialog === "reject"}
            title={ADMIN_COPY.reject.title}
            description={ADMIN_COPY.reject.body(shown.teacher.fullName)}
            confirmLabel={ADMIN_COPY.reject.confirm}
            busyLabel={ADMIN_COPY.reject.submitting}
            confirmVariant="danger"
            busy={submitting}
            error={dialogError}
            onConfirm={() => void decide()}
            onCancel={closeDialog}
          >
            <Textarea
              ref={reasonRef}
              data-autofocus
              name="reason"
              label={ADMIN_COPY.reject.reasonLabel}
              hint={ADMIN_COPY.reject.reasonHint}
              {...(reasonError ? { error: reasonError } : {})}
              counter={ADMIN_COPY.reject.counter(reasonLength(reason), REASON_MAX_LENGTH)}
              value={reason}
              disabled={submitting}
              onChange={(event) => {
                setReason(event.target.value);
                if (reasonError) setReasonError(null);
              }}
              rows={4}
            />
            <p className="text-sm text-muted">{ADMIN_COPY.notification.note}</p>
          </ConfirmDialog>
        </>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-semibold break-words">{children}</dd>
    </div>
  );
}

function TeacherRecord({
  teacher,
  busy,
  onApprove,
  onReject,
}: {
  teacher: AdminTeacherDetails;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const profile = teacher.teacherProfile;
  return (
    <div className="space-y-6" aria-busy={busy || undefined}>
      <header className="flex flex-wrap items-center gap-3">
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none sm:text-[1.75rem]">{teacher.fullName}</h1>
        <TeacherStatusBadge status={teacher.status} />
      </header>

      <Card className="space-y-4 rounded-panel shadow-soft">
        <h2 className="text-lg font-extrabold text-foreground">{ADMIN_COPY.details.accountSection}</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Field label={ADMIN_COPY.details.fullName}>{teacher.fullName}</Field>
          <Field label={ADMIN_COPY.details.email}>
            <span dir="ltr" className="break-all">{teacher.email}</span>
          </Field>
          <Field label={ADMIN_COPY.details.phone}>
            {teacher.phone ? <span dir="ltr">{teacher.phone}</span> : ADMIN_COPY.details.noPhone}
          </Field>
          <Field label={ADMIN_COPY.details.status}>
            <TeacherStatusBadge status={teacher.status} />
          </Field>
          <Field label={ADMIN_COPY.details.emailVerified}>
            {teacher.emailVerified ? ADMIN_COPY.details.verifiedYes : ADMIN_COPY.details.verifiedNo}
          </Field>
          <Field label={ADMIN_COPY.details.registeredAt}>
            <time dateTime={teacher.createdAt}>{formatDate(teacher.createdAt)}</time>
          </Field>
          <Field label={ADMIN_COPY.details.lastLoginAt}>
            {teacher.lastLoginAt ? <time dateTime={teacher.lastLoginAt}>{formatDateTime(teacher.lastLoginAt)}</time> : ADMIN_COPY.details.neverLoggedIn}
          </Field>
          {teacher.statusChangedAt && (
            <Field label={ADMIN_COPY.details.decidedAt}>
              <time dateTime={teacher.statusChangedAt}>{formatDateTime(teacher.statusChangedAt)}</time>
            </Field>
          )}
          {teacher.status === "rejected" && (
            <div className="sm:col-span-2">
              <Field label={ADMIN_COPY.details.reason}>
                <span className="whitespace-pre-line font-normal">{teacher.statusReason ?? ADMIN_COPY.details.noReason}</span>
              </Field>
            </div>
          )}
        </dl>
      </Card>

      {profile ? (
        <Card className="space-y-4 rounded-panel shadow-soft">
          <h2 className="text-lg font-extrabold text-foreground">{ADMIN_COPY.details.profileSection}</h2>
          <dl className="grid gap-4 sm:grid-cols-2">
            <Field label={ADMIN_COPY.details.subjects}>
              <ul className="flex flex-wrap gap-2">
                {profile.subjects.map((subject) => (
                  <li key={subject} className="rounded-full bg-light-blue px-3 py-0.5 text-sm text-primary">
                    {subject}
                  </li>
                ))}
              </ul>
            </Field>
            <Field label={ADMIN_COPY.details.experience}>{ADMIN_COPY.details.years(profile.yearsOfExperience)}</Field>
            <div className="sm:col-span-2">
              <Field label={ADMIN_COPY.details.gradeLevels}>
                <ul className="flex flex-wrap gap-2">
                  {profile.gradeLevels.map((grade) => (
                    <li key={grade} className="rounded-full bg-background px-3 py-0.5 text-sm">
                      {GRADE_LEVEL_LABELS[grade]}
                    </li>
                  ))}
                </ul>
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label={ADMIN_COPY.details.bio}>
                <span className="whitespace-pre-line font-normal leading-8">{profile.bio}</span>
              </Field>
            </div>
          </dl>
        </Card>
      ) : (
        <Alert variant="danger" title={ADMIN_COPY.details.profileMissingTitle}>
          {ADMIN_COPY.details.profileMissingBody}
        </Alert>
      )}

      <Card className="space-y-4 rounded-panel shadow-soft">
        <h2 className="text-lg font-extrabold text-foreground">{ADMIN_COPY.details.decisionSection}</h2>
        {canDecide(teacher) ? (
          <>
            <p className="text-muted">{ADMIN_COPY.details.pendingNote}</p>
            <div className="flex flex-wrap gap-3">
              <Button onClick={onApprove} disabled={busy} className="min-h-11">
                {ADMIN_COPY.approve.button}
              </Button>
              <Button variant="outline" onClick={onReject} disabled={busy} className="min-h-11 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft">
                {ADMIN_COPY.reject.button}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-muted">{teacher.status === "pending_approval" ? ADMIN_COPY.details.profileMissingBody : ADMIN_COPY.details.decidedNote}</p>
        )}
      </Card>
    </div>
  );
}

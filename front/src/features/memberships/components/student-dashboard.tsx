"use client";

import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Card, Input, Spinner } from "@/components/ui";
import { studentGroupContentHref } from "@/features/content/content";
import { CONTENT_COPY } from "@/features/content/copy";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LogoutButton } from "@/features/auth/components/logout-button";
import { fieldMessage, getErrorMessage } from "@/features/auth/messages";
import { checkGroupCode } from "@/features/auth/validation";
import { isApiError } from "@/lib/api-client";

import { joinGroup, leaveGroup, listMyMemberships } from "../api";
import { MEMBERSHIP_COPY } from "../copy";
import {
  canRequestAgain,
  classifyMembershipFailure,
  formatMembershipDate,
  groupByStatus,
  offersReadRetry,
  type MembershipFailureKind,
} from "../memberships";
import type { MembershipStatus, StudentMembership, StudentMembershipsResponse } from "../types";
import { MembershipStatusBadge, membershipErrorMessage } from "./membership-ui";

const S = MEMBERSHIP_COPY.student;
const J = MEMBERSHIP_COPY.join;
const SECTION_ORDER: readonly MembershipStatus[] = ["approved", "pending", "rejected", "removed"];

type Loaded = { key: string } & ({ kind: "ready"; data: StudentMembershipsResponse } | { kind: "error"; failure: MembershipFailureKind; message: string });

/**
 * `/student` — the approved student's own memberships (contract §P.3) with real API data only: no counts, statistics or
 * content that does not exist. Approval is per group; this page grants nothing by itself (the API decides every request).
 */
export function StudentDashboard() {
  const { state, reportApiError } = useAuth();
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "danger"; text: string } | null>(null);
  const [leaving, setLeaving] = useState<StudentMembership | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const requestKey = `${page}|${reloads}`;

  useEffect(() => {
    const controller = new AbortController();
    listMyMemberships(page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyMembershipFailure(error) : "generic", message: membershipErrorMessage(error) });
      });
    return () => controller.abort();
  }, [page, requestKey, reportApiError]);

  const reload = () => setReloads((n) => n + 1);

  async function confirmLeave() {
    if (!leaving || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      await leaveGroup(leaving.id);
      setNotice({ tone: "success", text: S.left });
      setLeaving(null);
      reload();
    } catch (error) {
      if (reportApiError(error)) return setLeaving(null);
      const kind = isApiError(error) ? classifyMembershipFailure(error) : "generic";
      if (kind === "conflict" || kind === "not_found") {
        setNotice({ tone: "info", text: membershipErrorMessage(error) });
        setLeaving(null);
        reload();
      } else {
        setDialogError(kind === "network" || kind === "generic" ? MEMBERSHIP_COPY.teacher.ambiguous : membershipErrorMessage(error));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const current = loaded?.key === requestKey ? loaded : null;
  const name = state.status === "authenticated" ? state.user.fullName : "";

  return (
    <div className="mx-auto w-full max-w-page space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-extrabold text-primary sm:text-3xl">{S.title}</h1>
          {name && <p className="font-semibold break-words">{S.welcome(name)}</p>}
          <p className="max-w-2xl leading-8 text-muted">{S.intro}</p>
        </div>
        <LogoutButton variant="outline" />
      </header>

      <JoinGroupForm
        onJoined={(text) => {
          setNotice({ tone: "success", text });
          setPage(1);
          reload();
        }}
      />

      <div aria-live="polite" role="status">
        {notice && <Alert variant={notice.tone}>{notice.text}</Alert>}
      </div>

      <div className="flex justify-end">
        <Button variant="outline" size="sm" className="min-h-11" onClick={reload}>
          <RefreshCw aria-hidden="true" className="size-4" />
          {S.refresh}
        </Button>
      </div>

      {current === null && (
        <div className="flex justify-center py-12">
          <Spinner size="lg" label={S.loading} />
        </div>
      )}

      {current?.kind === "error" && (
        <Alert variant="danger" title={S.loadFailed}>
          <p>{current.message}</p>
          {offersReadRetry(current.failure) && (
            <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
              {S.retry}
            </Button>
          )}
        </Alert>
      )}

      {current?.kind === "ready" &&
        (current.data.pagination.total === 0 ? (
          <Card>
            <p className="text-muted">{S.empty}</p>
          </Card>
        ) : (
          <>
            {SECTION_ORDER.map((status) => {
              const items = groupByStatus(current.data.memberships)[status];
              if (items.length === 0 && status !== "approved") return null;
              return (
                <section key={status} aria-labelledby={`section-${status}`} className="space-y-3">
                  <h2 id={`section-${status}`} className="text-xl font-bold text-primary">
                    {S.sections[status]}
                  </h2>
                  {items.length === 0 ? (
                    <p className="text-muted">{S.sectionsEmpty[status]}</p>
                  ) : (
                    <ul className="grid gap-4 md:grid-cols-2">
                      {items.map((membership) => (
                        <li key={membership.id}>
                          <MembershipItem
                            membership={membership}
                            disabled={busy}
                            onLeave={() => {
                              setDialogError(null);
                              setLeaving(membership);
                            }}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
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
        ))}

      <ConfirmDialog
        open={leaving !== null}
        title={S.leaveTitle}
        description={leaving ? S.leaveBody(leaving.group.name) : ""}
        confirmLabel={S.leaveConfirm}
        busyLabel={S.leaving}
        confirmVariant="danger"
        busy={busy}
        error={dialogError}
        onConfirm={() => void confirmLeave()}
        onCancel={() => setLeaving(null)}
      />
    </div>
  );
}

function MembershipItem({ membership, disabled, onLeave }: { membership: StudentMembership; disabled: boolean; onLeave: () => void }) {
  return (
    <Card className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-lg font-bold break-words text-primary">{membership.group.name}</h3>
        <MembershipStatusBadge status={membership.status} />
      </div>
      <dl className="grid gap-1 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted">{S.requestedAt}:</dt>
          <dd>
            <time dateTime={membership.requestedAt}>{formatMembershipDate(membership.requestedAt)}</time>
          </dd>
        </div>
        {membership.status !== "pending" && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted">{S.decidedAt}:</dt>
            <dd>
              <time dateTime={membership.statusChangedAt}>{formatMembershipDate(membership.statusChangedAt)}</time>
            </dd>
          </div>
        )}
      </dl>
      {membership.status === "pending" && <p className="text-sm leading-7 text-muted">{S.pendingNote}</p>}
      {membership.status === "approved" && <p className="text-sm leading-7 text-accent-strong">{S.approvedNote}</p>}
      {membership.status === "rejected" && (
        <p className="rounded-control bg-background p-3 text-sm leading-7 whitespace-pre-line break-words">
          <span className="font-semibold">{S.reason}</span> {membership.rejectionReason ?? S.noReason}
        </p>
      )}
      {membership.status === "removed" && (
        <p className="text-sm leading-7 text-muted">{membership.removedBy === "teacher" ? S.removedByTeacher : S.removedByStudent}</p>
      )}
      {membership.reapplyAvailableAt && (
        <p className="text-sm leading-7 text-muted">
          {canRequestAgain(membership) ? S.reapplyNow : S.reapplyAt(formatMembershipDate(membership.reapplyAvailableAt))}
        </p>
      )}
      {membership.status === "approved" && (
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          <ButtonLink href={studentGroupContentHref(membership.group.id)} size="sm" className="min-h-11">
            {CONTENT_COPY.student.openContent}
            <span className="sr-only">: {membership.group.name}</span>
          </ButtonLink>
          <Button variant="outline" size="sm" className="min-h-11" disabled={disabled} onClick={onLeave}>
            {S.leave}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** Join by code: client check of the public format only; one request per submit; never retried automatically. */
function JoinGroupForm({ onJoined }: { onJoined: (text: string) => void }) {
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkGroupCode(code);
    if (!check.ok) {
      setFieldError(fieldMessage("groupCode", check.error));
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      const { outcome, membership } = await joinGroup(check.groupCode);
      const group = membership.group.name;
      setCode("");
      onJoined(
        outcome === "created"
          ? J.created(group)
          : outcome === "reapplied"
            ? J.reapplied(group)
            : membership.status === "approved"
              ? J.existingApproved(group)
              : J.existingPending(group),
      );
    } catch (error) {
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyMembershipFailure(error) : "generic";
      if (kind === "invalid_code" || kind === "validation") {
        setFieldError(getErrorMessage({ code: "INVALID_GROUP_CODE" }));
        requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      } else {
        setBanner(kind === "network" || kind === "generic" ? J.ambiguous : membershipErrorMessage(error));
      }
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Card className="space-y-4 border-secondary/40 bg-light-blue/40">
      <h2 className="text-lg font-bold text-primary">{J.title}</h2>
      <p className="text-sm leading-7 text-muted">{J.hint}</p>
      {banner && <Alert variant="danger">{banner}</Alert>}
      <form ref={formRef} onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <Input
            label={J.label}
            name="groupCode"
            dir="ltr"
            className="text-right font-mono tracking-widest uppercase"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            placeholder={J.placeholder}
            value={code}
            readOnly={submitting}
            onChange={(event) => {
              setCode(event.target.value);
              setFieldError(undefined);
            }}
            error={fieldError}
          />
        </div>
        <Button type="submit" loading={submitting} className="min-h-11 sm:mt-7">
          {submitting ? J.submitting : J.submit}
        </Button>
      </form>
    </Card>
  );
}

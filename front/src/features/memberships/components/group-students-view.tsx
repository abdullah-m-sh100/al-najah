"use client";

import { ArrowRight, ChevronLeft, ChevronRight, CircleOff, Inbox, RefreshCw } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { fieldMessage } from "@/features/auth/messages";
import { getGroup } from "@/features/groups/api";
import { detailsHref, isGroupId } from "@/features/groups/groups";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { approveMembership, listGroupMemberships, rejectMembership, removeMembership } from "../api";
import { MEMBERSHIP_COPY } from "../copy";
import {
  checkRejectionReason,
  classifyMembershipFailure,
  formatMembershipDate,
  isGroupFull,
  MEMBERSHIP_STATUSES,
  needsRefresh,
  offersReadRetry,
  parseStatusTab,
  REJECTION_REASON_MAX,
  type MembershipFailureKind,
} from "../memberships";
import type { MembershipStatus, TeacherMembership, TeacherMembershipsResponse } from "../types";
import { CapacityMeter } from "./capacity-meter";
import { MembershipStatusBadge, membershipErrorMessage } from "./membership-ui";

const T = MEMBERSHIP_COPY.teacher;

type Loaded = { key: string } & ({ kind: "ready"; data: TeacherMembershipsResponse } | { kind: "error"; failure: MembershipFailureKind; message: string });
type GroupState = { kind: "loading" } | { kind: "ready"; name: string } | { kind: "not_found" } | { kind: "error"; message: string };
type Action = { kind: "approve" | "reject" | "remove"; membership: TeacherMembership };

/**
 * `/teacher/groups/students?id=<groupId>` — the membership queue of ONE own group (contract §P.3, OD-S3-04). A foreign
 * or missing group is the same 404 on the server and the same "not found" card here. Every decision is confirmed in a
 * dialog, sent once, never retried automatically; a conflict reloads the list. Must be rendered inside `<Suspense>`.
 */
export function GroupStudentsView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const validId = isGroupId(id);
  const { reportApiError } = useAuth();
  const [tab, setTab] = useState<MembershipStatus>(() => parseStatusTab(search));
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [group, setGroup] = useState<GroupState>({ kind: "loading" });
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info"; text: string } | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);
  const requestKey = `${id}|${tab}|${page}|${reloads}`;

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    getGroup(id, controller.signal)
      .then(({ group: g }) => setGroup({ kind: "ready", name: g.name }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        if (isApiError(error) && error.code === "NOT_FOUND") setGroup({ kind: "not_found" });
        else setGroup({ kind: "error", message: membershipErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, reportApiError]);

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    listGroupMemberships(id, tab, page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyMembershipFailure(error) : "generic", message: membershipErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, tab, page, requestKey, reportApiError]);

  function chooseTab(next: MembershipStatus) {
    setTab(next);
    setPage(1);
    setNotice(null);
    const url = new URL(window.location.href);
    url.searchParams.set("status", next);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  }

  function open(kind: Action["kind"], membership: TeacherMembership) {
    setAction({ kind, membership });
    setDialogError(null);
    setReason("");
    setReasonError(undefined);
  }

  async function confirm() {
    if (!action || inFlight.current) return;
    let rejectReason: string | null = null;
    if (action.kind === "reject") {
      const check = checkRejectionReason(reason);
      if (!check.ok) {
        setReasonError(fieldMessage("reason", check.error));
        return;
      }
      rejectReason = check.reason;
    }
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    const name = action.membership.student.fullName;
    try {
      if (action.kind === "approve") await approveMembership(action.membership.id);
      else if (action.kind === "reject") await rejectMembership(action.membership.id, rejectReason);
      else await removeMembership(action.membership.id);
      setNotice({ tone: "success", text: action.kind === "approve" ? T.approved(name) : action.kind === "reject" ? T.rejected(name) : T.removed(name) });
      setAction(null);
      setReloads((n) => n + 1);
    } catch (error) {
      if (reportApiError(error)) {
        setAction(null);
        return;
      }
      const kind = isApiError(error) ? classifyMembershipFailure(error) : "generic";
      if (needsRefresh(kind)) {
        setNotice({ tone: "info", text: kind === "conflict" ? T.conflict : kind === "capacity" ? T.capacityReached : T.vanished });
        setAction(null);
        setReloads((n) => n + 1);
      } else if (kind === "validation" && action.kind === "reject") {
        setReasonError(fieldMessage("reason", "invalid_format"));
      } else {
        setDialogError(kind === "network" || kind === "generic" ? T.ambiguous : membershipErrorMessage(error));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  if (!validId || group.kind === "not_found") {
    return (
      <div className="mx-auto w-full max-w-3xl">
        <Card className="space-y-3 rounded-panel shadow-soft">
          <h1 className="text-xl font-extrabold text-foreground">{T.notFoundTitle}</h1>
          <p className="text-muted">{T.notFoundBody}</p>
        </Card>
      </div>
    );
  }

  const current = loaded?.key === requestKey ? loaded : null;
  const dialogTexts = action
    ? {
        approve: { title: T.approveTitle, body: T.approveBody(action.membership.student.fullName), confirm: T.approveConfirm, busy: T.approving },
        reject: { title: T.rejectTitle, body: T.rejectBody(action.membership.student.fullName), confirm: T.rejectConfirm, busy: T.rejecting },
        remove: { title: T.removeTitle, body: T.removeBody(action.membership.student.fullName), confirm: T.removeConfirm, busy: T.removing },
      }[action.kind]
    : null;

  return (
    <div className="space-y-6">
      <ButtonLink href={detailsHref(id)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {T.back}
      </ButtonLink>

      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 tabIndex={-1} className="min-w-0 text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">
          {group.kind === "ready" ? T.title(group.name) : MEMBERSHIP_COPY.meta.teacherStudents}
        </h1>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setReloads((n) => n + 1)}>
          <RefreshCw aria-hidden="true" className="size-4" />
          {T.refresh}
        </Button>
      </header>

      {group.kind === "error" && <Alert variant="danger">{group.message}</Alert>}

      <div role="group" aria-label={T.tabsLabel} className="grid grid-cols-2 gap-1 rounded-panel border border-border bg-surface p-1 shadow-soft sm:inline-flex sm:flex-wrap">
        {MEMBERSHIP_STATUSES.map((status) => (
          <Button
            key={status}
            size="sm"
            variant={tab === status ? "primary" : "ghost"}
            aria-pressed={tab === status}
            className={cn("min-h-11 px-4 font-bold sm:px-5", tab === status ? "shadow-soft" : "text-muted hover:bg-background hover:text-foreground")}
            onClick={() => chooseTab(status)}
          >
            {T.tabs[status]}
          </Button>
        ))}
      </div>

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
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
              {T.retry}
            </Button>
          )}
        </Alert>
      )}

      {current?.kind === "ready" && (
        <>
          <section aria-label={T.capacityLabel} className="rounded-panel border border-border bg-surface p-5 shadow-soft">
            <CapacityMeter capacity={current.data.capacity} />
            <p className="mt-3 text-xs leading-6 text-subtle">{T.capacityNote}</p>
          </section>
          <p className="text-sm text-muted">{T.total(current.data.pagination.total)}</p>
          {current.data.memberships.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-panel border border-dashed border-border-strong bg-surface px-6 py-12 text-center">
              <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-full bg-background text-subtle">
                <Inbox className="size-6" />
              </span>
              <p className="font-bold text-foreground">{T.empty[tab]}</p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label={T.tabs[tab]}>
              {current.data.memberships.map((membership) => (
                <li key={membership.id}>
                  <MembershipCard membership={membership} disabled={busy} full={isGroupFull(current.data.capacity)} onAction={open} />
                </li>
              ))}
            </ul>
          )}
          {current.data.pagination.totalPages > 1 && (
            <nav aria-label={T.pagination} className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <ChevronRight aria-hidden="true" className="size-4" />
                {T.previous}
              </Button>
              <span className="text-sm text-muted">{T.pageOf(page, current.data.pagination.totalPages)}</span>
              <Button variant="outline" size="sm" className="min-h-11" disabled={page >= current.data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                {T.next}
                <ChevronLeft aria-hidden="true" className="size-4" />
              </Button>
            </nav>
          )}
        </>
      )}

      <ConfirmDialog
        open={action !== null}
        title={dialogTexts?.title ?? ""}
        description={dialogTexts?.body ?? ""}
        confirmLabel={dialogTexts?.confirm ?? ""}
        busyLabel={dialogTexts?.busy ?? ""}
        confirmVariant={action?.kind === "approve" ? "primary" : "danger"}
        busy={busy}
        error={dialogError}
        onConfirm={() => void confirm()}
        onCancel={() => setAction(null)}
      >
        {action?.kind === "reject" && (
          <Textarea
            label={T.reasonLabel}
            name="reason"
            hint={T.reasonHint}
            counter={T.reasonCounter(Array.from(reason.trim()).length)}
            maxLength={REJECTION_REASON_MAX + 100}
            rows={4}
            value={reason}
            disabled={busy}
            onChange={(event) => {
              setReason(event.target.value);
              setReasonError(undefined);
            }}
            error={reasonError}
          />
        )}
      </ConfirmDialog>
    </div>
  );
}

/**
 * P2 §14.2 / R-44: «غير نشط» with an icon (never colour alone) next to the student's name when the account is not active,
 * named «حساب الطالب غير نشط» for assistive technology. Nothing else: no reason, no date, no hint of a suspension, and no
 * change to the decision buttons. An active student has no tag.
 */
function InactiveAccountTag({ status }: { status: TeacherMembership["student"]["accountStatus"] }) {
  if (status !== "inactive") return null;
  return (
    <span
      role="img"
      aria-label={T.inactiveAccountLabel}
      className="inline-flex min-h-7 items-center gap-1 rounded-full border border-border bg-background px-2.5 text-xs font-bold whitespace-nowrap text-muted"
    >
      <CircleOff aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{T.inactiveAccount}</span>
    </span>
  );
}

function MembershipCard({
  membership,
  disabled,
  full,
  onAction,
}: {
  membership: TeacherMembership;
  disabled: boolean;
  full: boolean;
  onAction: (kind: Action["kind"], m: TeacherMembership) => void;
}) {
  return (
    <Card className="flex h-full flex-col gap-3 rounded-panel p-5 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-lg font-extrabold break-words text-foreground">{membership.student.fullName}</h2>
          <InactiveAccountTag status={membership.student.accountStatus} />
        </div>
        <MembershipStatusBadge status={membership.status} />
      </div>
      <dl className="grid gap-2 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted">{T.email}:</dt>
          <dd>
            <bdi dir="ltr" className="font-semibold">
              {membership.student.maskedEmail}
            </bdi>
          </dd>
        </div>
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted">{T.requestedAt}:</dt>
          <dd>
            <time dateTime={membership.requestedAt}>{formatMembershipDate(membership.requestedAt)}</time>
          </dd>
        </div>
        {membership.status !== "pending" && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted">{T.decidedAt}:</dt>
            <dd>
              <time dateTime={membership.statusChangedAt}>{formatMembershipDate(membership.statusChangedAt)}</time>
            </dd>
          </div>
        )}
      </dl>
      {membership.status === "rejected" && membership.rejectionReason && (
        <p className="rounded-control bg-background p-3 text-sm leading-7 whitespace-pre-line break-words">
          <span className="font-semibold">{T.reason}</span> {membership.rejectionReason}
        </p>
      )}
      {membership.status === "removed" && <p className="text-sm text-muted">{membership.removedBy === "student" ? T.removedByStudent : T.removedByTeacher}</p>}
      <p className="sr-only">{T.emailNote}</p>
      {(membership.status === "pending" || membership.status === "approved") && (
        <div className="mt-auto flex flex-wrap gap-2 border-t border-border pt-4">
          {membership.status === "pending" && (
            <>
              <Button size="sm" className="min-h-11 flex-1" disabled={disabled || full} title={full ? T.full : undefined} onClick={() => onAction("approve", membership)}>
                {T.approve}
              </Button>
              <Button size="sm" variant="outline" className="min-h-11 flex-1 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft" disabled={disabled} onClick={() => onAction("reject", membership)}>
                {T.reject}
              </Button>
            </>
          )}
          {membership.status === "approved" && (
            <Button size="sm" variant="outline" className="min-h-11 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft" disabled={disabled} onClick={() => onAction("remove", membership)}>
              {T.remove}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

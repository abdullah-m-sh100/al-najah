"use client";

import Link from "next/link";
import { ArrowLeft, BookOpen, CheckCircle2, ClipboardCheck, ClipboardList, ChevronLeft, ChevronRight, Clock, FolderPlus, History, Info, KeyRound, Megaphone, MessageCircleQuestion, RefreshCw, XCircle, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Input, Spinner } from "@/components/ui";
import { studentGroupContentHref } from "@/features/content/content";
import { CONTENT_COPY } from "@/features/content/copy";
import { QUIZ_COPY } from "@/features/quizzes/copy";
import { studentGroupQuizzesHref } from "@/features/quizzes/quizzes";
import { studentGroupAssignmentsHref } from "@/features/assignments/assignments";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";
import { studentGroupQaHref } from "@/features/qa/qa";
import { QA_COPY } from "@/features/qa/copy";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { fieldMessage, getErrorMessage } from "@/features/auth/messages";
import { checkGroupCode } from "@/features/auth/validation";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { joinGroup, leaveGroup, listMyMemberships } from "../api";
import { MEMBERSHIP_COPY } from "../copy";
import {
  canRequestAgain,
  classifyMembershipFailure,
  completeCounts,
  formatMembershipDate,
  groupByStatus,
  offersReadRetry,
  type MembershipFailureKind,
} from "../memberships";
import { STUDENT_GROUPS_ANCHOR, STUDENT_HOME_ROUTE, STUDENT_JOIN_ANCHOR } from "../student-shell";
import type { StudentMembership, StudentMembershipsResponse } from "../types";
import { MembershipStatusBadge, membershipErrorMessage } from "./membership-ui";

const S = MEMBERSHIP_COPY.student;
const H = S.home;
const J = MEMBERSHIP_COPY.join;

type Loaded = { key: string } & ({ kind: "ready"; data: StudentMembershipsResponse } | { kind: "error"; failure: MembershipFailureKind; message: string });

const cardBase = "rounded-panel border border-border bg-surface shadow-soft";

/**
 * `/student` — the student's own memberships (contract §P.3), real API data only: no statistics, progress or content
 * that does not exist. Counts appear only when this response holds every membership. Approval is per group; this page
 * grants nothing by itself (the API decides every request, and content needs an approved membership of that group).
 * Inside the student dashboard shell: no header, footer or main landmark of its own.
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
  const ready = current?.kind === "ready" ? current.data : null;
  const grouped = ready ? groupByStatus(ready.memberships) : null;
  const counts = ready ? completeCounts(ready.memberships, ready.pagination) : null;
  const history = grouped ? [...grouped.rejected, ...grouped.removed] : [];

  return (
    <div className="space-y-5 sm:space-y-8">
      {/* Welcome */}
      <section aria-labelledby="student-home-title" className="relative isolate overflow-hidden rounded-panel bg-gradient-brand px-5 py-5 text-white shadow-cta sm:px-8 sm:py-9">
        <div aria-hidden="true" className="absolute -top-20 -inset-e-16 -z-10 size-64 rounded-full bg-accent/30 blur-3xl" />
        <div aria-hidden="true" className="absolute -bottom-24 inset-s-1/3 -z-10 size-56 rounded-full bg-white/10 blur-3xl" />
        {name && <p className="text-sm font-semibold break-words text-white/85">{H.eyebrow(name)}</p>}
        <h1 id="student-home-title" tabIndex={-1} className="mt-0.5 text-2xl font-extrabold text-balance outline-none sm:mt-1 sm:text-3xl">
          {H.title}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-pretty text-white/90 sm:mt-3 sm:text-lg">{H.lead}</p>
        <div className="mt-4 sm:mt-6">
          <Link
            href={`${STUDENT_HOME_ROUTE}#${STUDENT_JOIN_ANCHOR}`}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control bg-white px-5 font-bold whitespace-nowrap text-primary shadow-soft transition-[background-color,translate] hover:-translate-y-px hover:bg-sky-soft sm:w-auto"
          >
            <KeyRound aria-hidden="true" className="size-4" />
            {H.cta}
          </Link>
        </div>
      </section>

      <div aria-live="polite" role="status">
        {notice && <Alert variant={notice.tone}>{notice.text}</Alert>}
      </div>

      {/* Overview: real counts, only when this response holds every membership */}
      {counts && ready && ready.pagination.total > 0 && (
        <section aria-labelledby="student-overview-title" className="space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="student-overview-title" className="text-lg font-extrabold text-foreground">
              {H.overview}
            </h2>
            <p className="hidden text-sm text-subtle sm:block">{H.overviewNote}</p>
          </div>
          <ul className="grid grid-cols-3 gap-2 sm:gap-3">
            <CountCard label={H.counts.approved} value={counts.approved} icon={CheckCircle2} tile="bg-accent-soft text-accent-strong" />
            <CountCard label={H.counts.pending} value={counts.pending} icon={Clock} tile="bg-light-blue text-primary" />
            <CountCard label={H.counts.rejected} value={counts.rejected} icon={XCircle} tile="bg-background text-muted" />
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start">
        <div className="min-w-0 space-y-6 sm:space-y-8">
          {current === null && (
            <div className="flex justify-center py-12">
              <Spinner size="lg" label={S.loading} />
            </div>
          )}

          {current?.kind === "error" && (
            <Alert variant="danger" title={S.loadFailed}>
              <p>{current.message}</p>
              {offersReadRetry(current.failure) && (
                <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={reload}>
                  {S.retry}
                </Button>
              )}
            </Alert>
          )}

          {ready && grouped && (
            <>
              {/* My groups */}
              <section id={STUDENT_GROUPS_ANCHOR} aria-labelledby="student-groups-title" className="scroll-mt-24 space-y-4">
                <div className="flex items-center justify-between gap-3 sm:items-start">
                  <div className="min-w-0">
                    <h2 id="student-groups-title" className="text-xl font-extrabold text-foreground">
                      {H.groupsTitle}
                    </h2>
                    <p className="hidden text-sm text-muted sm:block">{H.groupsLead}</p>
                  </div>
                  <Button variant="ghost" size="sm" className="min-h-11" onClick={reload}>
                    <RefreshCw aria-hidden="true" className="size-4" />
                    {S.refresh}
                  </Button>
                </div>

                {ready.pagination.total === 0 ? (
                  <EmptyState icon={FolderPlus} title={H.emptyTitle} body={H.emptyBody} action={{ href: `${STUDENT_HOME_ROUTE}#${STUDENT_JOIN_ANCHOR}`, label: H.cta }} />
                ) : grouped.approved.length === 0 ? (
                  <EmptyState icon={BookOpen} title={H.noApprovedTitle} body={H.noApprovedBody} />
                ) : (
                  <ul className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                    {grouped.approved.map((membership) => (
                      <li key={membership.id}>
                        <ApprovedCard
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

              {/* Pending */}
              {grouped.pending.length > 0 && (
                <section aria-labelledby="student-pending-title" className="space-y-4">
                  <div>
                    <h2 id="student-pending-title" className="text-xl font-extrabold text-foreground">
                      {S.sections.pending}
                    </h2>
                    <p className="text-sm text-muted">{H.pendingLead}</p>
                  </div>
                  <ul className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                    {grouped.pending.map((membership) => (
                      <li key={membership.id}>
                        <PendingCard membership={membership} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Ended and rejected */}
              {history.length > 0 && (
                <section aria-labelledby="student-history-title" className="space-y-4">
                  <h2 id="student-history-title" className="flex items-center gap-2 text-xl font-extrabold text-foreground">
                    <History aria-hidden="true" className="size-5 text-subtle" />
                    {H.historyTitle}
                  </h2>
                  <ul className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
                    {history.map((membership) => (
                      <li key={membership.id}>
                        <HistoryCard membership={membership} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {ready.pagination.totalPages > 1 && (
                <nav aria-label={S.pagination} className="flex flex-wrap items-center justify-between gap-3">
                  <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    <ChevronRight aria-hidden="true" className="size-4" />
                    {S.previous}
                  </Button>
                  <span className="text-sm text-muted">{S.pageOf(page, ready.pagination.totalPages)}</span>
                  <Button variant="outline" size="sm" className="min-h-11" disabled={page >= ready.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
                    {S.next}
                    <ChevronLeft aria-hidden="true" className="size-4" />
                  </Button>
                </nav>
              )}
            </>
          )}
        </div>

        <JoinGroupCard
          onJoined={(text) => {
            setNotice({ tone: "success", text });
            setPage(1);
            reload();
          }}
        />
      </div>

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

function CountCard({ label, value, icon: Icon, tile }: { label: string; value: number; icon: LucideIcon; tile: string }) {
  return (
    <li className={cn(cardBase, "flex flex-col justify-between gap-1 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4")}>
      <p className="min-w-0">
        <span className="block text-[0.8125rem] leading-5 font-bold text-muted sm:text-sm">{label}</span>
        <span className="mt-1 block text-2xl font-extrabold text-foreground tabular-nums sm:text-3xl">{value}</span>
      </p>
      <span aria-hidden="true" className={cn("hidden size-11 shrink-0 items-center justify-center rounded-control sm:inline-flex", tile)}>
        <Icon className="size-5" />
      </span>
    </li>
  );
}

function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body: string; action?: { href: string; label: string } }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-panel border border-dashed border-border-strong bg-surface px-6 py-10 text-center">
      <span aria-hidden="true" className="inline-flex size-14 items-center justify-center rounded-full bg-light-blue text-primary">
        <Icon className="size-7" />
      </span>
      <h3 className="text-lg font-extrabold text-foreground">{title}</h3>
      <p className="max-w-md text-muted">{body}</p>
      {action && (
        <Link href={action.href} className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-control bg-gradient-brand px-5 font-bold text-white shadow-cta hover:brightness-110">
          <KeyRound aria-hidden="true" className="size-4" />
          {action.label}
        </Link>
      )}
    </div>
  );
}

function CardHeader({ membership, tile }: { membership: StudentMembership; tile: string }) {
  return (
    <div className="flex items-start gap-3">
      <span aria-hidden="true" className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-control", tile)}>
        <BookOpen className="size-5" />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="text-lg font-extrabold break-words text-foreground">{membership.group.name}</h3>
        <MembershipStatusBadge status={membership.status} />
      </div>
    </div>
  );
}

function Dated({ label, iso }: { label: string; iso: string }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-muted">{label}:</dt>
      <dd>
        <time dateTime={iso}>{formatMembershipDate(iso)}</time>
      </dd>
    </div>
  );
}

/** An approved membership: the one obvious action is the group's content; leaving is a quiet secondary action. */
function ApprovedCard({ membership, disabled, onLeave }: { membership: StudentMembership; disabled: boolean; onLeave: () => void }) {
  return (
    <article className={cn(cardBase, "flex h-full flex-col gap-3 p-4 sm:gap-4 sm:p-5")}>
      <CardHeader membership={membership} tile="bg-accent-soft text-accent-strong" />
      <dl className="grid gap-1 text-sm">
        <Dated label={H.joinedOn} iso={membership.statusChangedAt} />
      </dl>
      <p className="text-sm leading-7 text-accent-strong">{S.approvedNote}</p>
      <div className="mt-auto flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap">
        <ButtonLink href={studentGroupContentHref(membership.group.id)} size="sm" className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
          <BookOpen aria-hidden="true" className="size-4" />
          {CONTENT_COPY.student.openContent}
          <span className="sr-only">: {membership.group.name}</span>
        </ButtonLink>
        <ButtonLink href={studentGroupQuizzesHref(membership.group.id)} variant="outline" size="sm" className="min-h-11">
          <ClipboardCheck aria-hidden="true" className="size-4" />
          {QUIZ_COPY.student.openQuizzes}
          <span className="sr-only">: {membership.group.name}</span>
        </ButtonLink>
        <ButtonLink href={studentGroupAssignmentsHref(membership.group.id)} variant="outline" size="sm" className="min-h-11">
          <ClipboardList aria-hidden="true" className="size-4" />
          {ASSIGNMENT_COPY.student.openAssignments}
          <span className="sr-only">: {membership.group.name}</span>
        </ButtonLink>
        <ButtonLink href={studentGroupQaHref(membership.group.id)} variant="outline" size="sm" className="min-h-11">
          <MessageCircleQuestion aria-hidden="true" className="size-4" />
          {QA_COPY.student.openQa}
          <span className="sr-only">: {membership.group.name}</span>
        </ButtonLink>
        <ButtonLink href={`/student/groups/announcements?id=${encodeURIComponent(membership.group.id)}`} variant="outline" size="sm" className="min-h-11">
          <Megaphone aria-hidden="true" className="size-4" />
          الإعلانات
          <span className="sr-only">: {membership.group.name}</span>
        </ButtonLink>
        <Button variant="outline" size="sm" className="min-h-11" disabled={disabled} onClick={onLeave}>
          {S.leave}
          <span className="sr-only">: {membership.group.name}</span>
        </Button>
      </div>
    </article>
  );
}

/** A pending request: no content, no promise of a delay. */
function PendingCard({ membership }: { membership: StudentMembership }) {
  return (
    <article className={cn(cardBase, "flex h-full flex-col gap-3 p-5")}>
      <CardHeader membership={membership} tile="bg-light-blue text-primary" />
      <dl className="grid gap-1 text-sm">
        <Dated label={S.requestedAt} iso={membership.requestedAt} />
      </dl>
      <p className="text-sm leading-7 text-muted">{S.pendingNote}</p>
    </article>
  );
}

/** Rejected, removed by the teacher, or left by the student: the reason and, where the API allows it, the re-request date. */
function HistoryCard({ membership }: { membership: StudentMembership }) {
  return (
    <article className={cn(cardBase, "flex h-full flex-col gap-3 p-5")}>
      <CardHeader membership={membership} tile="bg-background text-muted" />
      <dl className="grid gap-1 text-sm">
        <Dated label={S.requestedAt} iso={membership.requestedAt} />
        <Dated label={S.decidedAt} iso={membership.statusChangedAt} />
      </dl>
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
    </article>
  );
}

/** Join by code: client check of the public format only; one request per submit; never retried automatically. */
function JoinGroupCard({ onJoined }: { onJoined: (text: string) => void }) {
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
    <section id={STUDENT_JOIN_ANCHOR} aria-labelledby="student-join-title" className={cn(cardBase, "scroll-mt-24 space-y-4 p-5 lg:sticky lg:top-24")}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-gradient-brand text-white shadow-cta">
          <KeyRound className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id="student-join-title" className="text-lg font-extrabold text-foreground">
            {J.title}
          </h2>
          <p className="mt-1 text-sm leading-7 text-muted">{J.hint}</p>
        </div>
      </div>
      {banner && <Alert variant="danger">{banner}</Alert>}
      <form ref={formRef} onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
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
        <Button type="submit" loading={submitting} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110">
          {submitting ? J.submitting : J.submit}
          {!submitting && <ArrowLeft aria-hidden="true" className="size-4" />}
        </Button>
      </form>
      <p className="flex items-start gap-2 rounded-control bg-light-blue/60 p-3 text-sm leading-7 text-foreground">
        <Info aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
        {J.approvalNote}
      </p>
    </section>
  );
}

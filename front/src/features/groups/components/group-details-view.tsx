"use client";

import { ArrowLeft, ArrowRight, BookOpen, CalendarDays, ClipboardCheck, ClipboardList, Clock, Copy, KeyRound, Megaphone, MessageCircleQuestion, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { getQueueSummary } from "@/features/memberships/api";
import { CapacityMeter } from "@/features/memberships/components/capacity-meter";
import { MEMBERSHIP_COPY } from "@/features/memberships/copy";
import type { GroupCapacity } from "@/features/memberships/types";
import { studentsHref } from "@/features/memberships/memberships";
import { teacherLessonsHref } from "@/features/content/content";
import { teacherQuizzesHref } from "@/features/quizzes/quizzes";
import { QUIZ_COPY } from "@/features/quizzes/copy";
import { teacherAssignmentsHref } from "@/features/assignments/assignments";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";
import { teacherQaHref } from "@/features/qa/qa";
import { QA_COPY } from "@/features/qa/copy";
import { CONTENT_COPY } from "@/features/content/copy";
import { isApiError } from "@/lib/api-client";

import { getGroup } from "../api";
import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, formatGroupCode, formatGroupDate, GROUP_ROUTES, isGroupId, offersRetry, type GroupFailureKind } from "../groups";
import type { TeacherGroup } from "../types";
import { groupErrorMessage } from "./error-message";

type Loaded = { key: string } & ({ kind: "ready"; group: TeacherGroup } | { kind: "error"; failure: GroupFailureKind; message: string });

/**
 * `/teacher/groups/details?id=<id>` — one OWN group. A missing or foreign group is the same 404 on the server and the
 * same "not found" card here. Must be rendered inside `<Suspense>`.
 */
export function GroupDetailsView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  // `created=1` comes from the create form: announce the success once, then take it out of the address.
  const [justCreated] = useState(() => search.get("created") === "1");
  useEffect(() => {
    if (!justCreated) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("created");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  }, [justCreated]);

  const { reportApiError } = useAuth();
  const validId = isGroupId(id);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${id}|${reloads}`;

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    getGroup(id, controller.signal)
      .then(({ group }) => setLoaded({ key: requestKey, kind: "ready", group }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyGroupFailure(error) : "generic", message: groupErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, requestKey, reportApiError]);

  const current: Loaded | null = validId ? (loaded?.key === requestKey ? loaded : null) : { key: requestKey, kind: "error", failure: "not_found", message: "" };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      {/* The success notice lives with the back link, so the empty live region adds no gap above the title. */}
      <div className="space-y-4">
        <ButtonLink href={GROUP_ROUTES.list} variant="ghost" size="sm" className="min-h-11 -ms-3">
          <ArrowRight aria-hidden="true" className="size-4" />
          {GROUPS_COPY.details.back}
        </ButtonLink>
        <div aria-live="polite">{justCreated && current?.kind === "ready" && <Alert variant="success">{GROUPS_COPY.details.created}</Alert>}</div>
      </div>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={GROUPS_COPY.details.loading} />
        </div>
      )}

      {current?.kind === "error" &&
        (current.failure === "not_found" ? (
          <Card className="space-y-3 rounded-panel shadow-soft">
            <h1 className="text-xl font-extrabold text-foreground">{GROUPS_COPY.details.notFoundTitle}</h1>
            <p className="text-muted">{GROUPS_COPY.details.notFoundBody}</p>
            <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm">
              {GROUPS_COPY.details.back}
            </ButtonLink>
          </Card>
        ) : (
          <Alert variant="danger" title={GROUPS_COPY.errors.loadFailed}>
            <p>{current.message}</p>
            {offersRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
                {GROUPS_COPY.errors.retry}
              </Button>
            )}
          </Alert>
        ))}

      {current?.kind === "ready" && <GroupRecord group={current.group} />}
    </div>
  );
}

function GroupRecord({ group }: { group: TeacherGroup }) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{group.name}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
            <CalendarDays aria-hidden="true" className="size-4" />
            {GROUPS_COPY.details.createdAt}: <time dateTime={group.createdAt}>{formatGroupDate(group.createdAt)}</time>
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <ButtonLink href={teacherLessonsHref(group.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
            <BookOpen aria-hidden="true" className="size-4" />
            {CONTENT_COPY.teacher.openLessons}
          </ButtonLink>
          <ButtonLink href={teacherQuizzesHref(group.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
            <ClipboardCheck aria-hidden="true" className="size-4" />
            {QUIZ_COPY.teacher.openQuizzes}
          </ButtonLink>
          <ButtonLink href={teacherAssignmentsHref(group.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
            <ClipboardList aria-hidden="true" className="size-4" />
            {ASSIGNMENT_COPY.teacher.openAssignments}
          </ButtonLink>
          <ButtonLink href={teacherQaHref(group.id)} variant="outline" className="min-h-11 w-full sm:w-auto">
            <MessageCircleQuestion aria-hidden="true" className="size-4" />
            {QA_COPY.teacher.openQa}
          </ButtonLink>
          <ButtonLink href={`/teacher/groups/announcements?id=${encodeURIComponent(group.id)}`} variant="outline" className="min-h-11 w-full sm:w-auto">
            <Megaphone aria-hidden="true" className="size-4" />
            الإعلانات
          </ButtonLink>
          <ButtonLink href={studentsHref(group.id)} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
            <Users aria-hidden="true" className="size-4" />
            {MEMBERSHIP_COPY.teacher.manage}
          </ButtonLink>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="space-y-6">
          <InvitationCode code={group.code} />
          <section aria-labelledby="group-description-title" className="rounded-panel border border-border bg-surface p-6 shadow-soft">
            <h2 id="group-description-title" className="text-lg font-extrabold text-foreground">
              {GROUPS_COPY.details.description}
            </h2>
            <p className="mt-2 whitespace-pre-line break-words leading-8 text-muted">{group.description ?? GROUPS_COPY.list.noDescription}</p>
          </section>
        </div>
        <StudentsSummary groupId={group.id} groupName={group.name} />
      </div>
    </div>
  );
}

type Summary = { kind: "loading" } | { kind: "ready"; pending: number; capacity: GroupCapacity } | { kind: "error" };

/** One bounded request (page 1, one row of the pending queue): the server's pending count and the group's capacity. */
function StudentsSummary({ groupId, groupName }: { groupId: string; groupName: string }) {
  const { reportApiError } = useAuth();
  const [summary, setSummary] = useState<Summary>({ kind: "loading" });
  const M = MEMBERSHIP_COPY.teacher;

  useEffect(() => {
    const controller = new AbortController();
    getQueueSummary(groupId, "pending", controller.signal)
      .then((data) => setSummary({ kind: "ready", pending: data.pagination.total, capacity: data.capacity }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setSummary({ kind: "error" });
      });
    return () => controller.abort();
  }, [groupId, reportApiError]);

  return (
    <section aria-labelledby="group-students-summary" aria-busy={summary.kind === "loading" || undefined} className="rounded-panel border border-border bg-surface p-5 shadow-soft">
      <h2 id="group-students-summary" className="text-lg font-extrabold text-foreground">
        {M.summaryTitle}
      </h2>
      {summary.kind === "loading" && (
        <div className="mt-4 space-y-3" aria-hidden="true">
          <span className="block h-14 animate-pulse rounded-control bg-background" />
          <span className="block h-10 animate-pulse rounded-control bg-background" />
        </div>
      )}
      {summary.kind === "error" && <p className="mt-3 text-sm text-danger">{M.summaryFailed}</p>}
      {summary.kind === "ready" && (
        <div className="mt-4 space-y-4">
          <Link
            href={studentsHref(groupId)}
            className="flex items-center gap-3 rounded-control border border-border p-3 transition-colors hover:border-secondary/40 hover:bg-sky-soft/60"
          >
            <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent-strong">
              <Clock className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-2xl leading-tight font-extrabold text-foreground tabular-nums">{summary.pending}</span>
              <span className="block text-sm text-muted">{M.pendingSummary}</span>
            </span>
            <ArrowLeft aria-hidden="true" className="size-4 text-subtle" />
            <span className="sr-only">{M.manage}: {groupName}</span>
          </Link>
          <CapacityMeter capacity={summary.capacity} />
          <p className="text-xs leading-6 text-subtle">{M.capacityNote}</p>
        </div>
      )}
    </section>
  );
}

/**
 * The code, large and selectable, in an LTR island. "Copy" uses the Clipboard API; when it is unavailable or refused
 * the code is SELECTED for manual copying and the message says so — never a false "copied".
 */
function InvitationCode({ code }: { code: string }) {
  const formatted = formatGroupCode(code);
  const codeRef = useRef<HTMLElement>(null);
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  const copy = async () => {
    setResult(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(formatted);
      setResult("copied");
    } catch {
      const node = codeRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setResult("failed");
    }
  };

  return (
    <section aria-labelledby="group-code-title" className="space-y-4 rounded-panel border border-secondary/30 bg-gradient-soft p-6 shadow-soft">
      <h2 id="group-code-title" className="flex items-center gap-2 text-lg font-extrabold text-foreground">
        <KeyRound aria-hidden="true" className="size-5 text-primary" />
        {GROUPS_COPY.details.codeTitle}
      </h2>
      <p dir="ltr" className="text-center">
        <code ref={codeRef} className="inline-block max-w-full select-all rounded-control border border-dashed border-secondary/40 bg-surface px-4 py-3 font-mono text-2xl font-extrabold tracking-[0.25em] break-all text-primary shadow-soft min-[380px]:text-3xl sm:text-4xl">
          {formatted}
        </code>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void copy()} className="min-h-11">
          <Copy aria-hidden="true" className="size-4" />
          {GROUPS_COPY.details.copy}
        </Button>
        <p aria-live="polite" role="status" className="text-sm font-semibold">
          {result === "copied" && <span className="text-accent-strong">{GROUPS_COPY.details.copied}</span>}
          {result === "failed" && <span className="text-danger">{GROUPS_COPY.details.copyFailed}</span>}
        </p>
      </div>
      <p className="text-sm leading-7 text-muted">{GROUPS_COPY.details.codeHint}</p>
    </section>
  );
}

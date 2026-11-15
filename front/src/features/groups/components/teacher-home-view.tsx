"use client";

import Link from "next/link";
import { ArrowLeft, Clock, FolderKanban, FolderPlus, Inbox, ListChecks, Plus, UsersRound, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert, Button, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { getQueueSummary } from "@/features/memberships/api";
import { CapacityMeter } from "@/features/memberships/components/capacity-meter";
import { completeSum, studentsHref } from "@/features/memberships/memberships";
import type { GroupCapacity } from "@/features/memberships/types";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { listGroupsSummary } from "../api";
import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, detailsHref, formatGroupDate, GROUP_ROUTES, HOME_GROUP_LIMIT, offersRetry, type GroupFailureKind } from "../groups";
import type { GroupListResponse, TeacherGroup } from "../types";
import { groupErrorMessage } from "./error-message";

const H = GROUPS_COPY.home;

type GroupsState = { kind: "loading" } | { kind: "ready"; data: GroupListResponse } | { kind: "error"; failure: GroupFailureKind; message: string };
/** Per shown group: its pending count and capacity, both straight from the API (`null` while loading or on failure). */
type GroupSummary = { pending: number | null; capacity: GroupCapacity | null; failed: boolean };

/**
 * `/teacher` — welcome, real counts and the newest groups. Data comes from existing endpoints only, in bounded requests:
 * page 1 of the groups (6 rows; `pagination.total` is the real number of groups) and, for each of those groups, page 1
 * of its pending queue with ONE row (its `pagination.total` and `capacity`). Totals across groups are shown only when
 * every group was loaded; otherwise the page says so and shows each group's numbers instead. No polling.
 */
export function TeacherHomeView() {
  const { state, reportApiError } = useAuth();
  const [groups, setGroups] = useState<GroupsState>({ kind: "loading" });
  const [summaries, setSummaries] = useState<Record<string, GroupSummary>>({});
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listGroupsSummary(controller.signal)
      .then((data) => {
        setGroups({ kind: "ready", data });
        data.groups.forEach((group) => {
          getQueueSummary(group.id, "pending", controller.signal)
            .then((queue) =>
              setSummaries((current) => ({ ...current, [group.id]: { pending: queue.pagination.total, capacity: queue.capacity, failed: false } })),
            )
            .catch((error: unknown) => {
              if (controller.signal.aborted || reportApiError(error)) return;
              setSummaries((current) => ({ ...current, [group.id]: { pending: null, capacity: null, failed: true } }));
            });
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setGroups({ kind: "error", failure: isApiError(error) ? classifyGroupFailure(error) : "generic", message: groupErrorMessage(error) });
      });
    return () => controller.abort();
  }, [reloads, reportApiError]);

  const name = state.status === "authenticated" ? state.user.fullName : "";
  const ready = groups.kind === "ready" ? groups.data : null;
  const total = ready?.pagination.total ?? null;
  const shown = ready?.groups ?? [];
  const perGroup = shown.map((g) => summaries[g.id]);
  const pendingSum = total === null ? null : completeSum(perGroup.map((s) => s?.pending ?? null), total);
  const approvedSum = total === null ? null : completeSum(perGroup.map((s) => s?.capacity?.approved ?? null), total);
  const complete = total !== null && shown.length === total;
  const firstPendingGroup = shown.find((g) => (summaries[g.id]?.pending ?? 0) > 0);

  return (
    <div className="space-y-8">
      {/* Welcome */}
      <section aria-labelledby="teacher-home-title" className="relative isolate overflow-hidden rounded-panel bg-gradient-brand px-6 py-7 text-white shadow-cta sm:px-8 sm:py-9">
        <div aria-hidden="true" className="absolute -top-20 -inset-e-16 -z-10 size-64 rounded-full bg-accent/30 blur-3xl" />
        <div aria-hidden="true" className="absolute -bottom-24 inset-s-1/3 -z-10 size-56 rounded-full bg-white/10 blur-3xl" />
        {name && <p className="text-sm font-semibold text-white/85">{H.eyebrow(name)}</p>}
        <h1 id="teacher-home-title" tabIndex={-1} className="mt-1 text-2xl font-extrabold text-balance outline-none sm:text-3xl">
          {H.title}
        </h1>
        <p className="mt-3 max-w-2xl text-pretty text-white/90 sm:text-lg">{H.lead}</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link
            href={GROUP_ROUTES.create}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control bg-white px-5 font-bold whitespace-nowrap text-primary shadow-soft transition-[background-color,translate] hover:-translate-y-px hover:bg-sky-soft"
          >
            <Plus aria-hidden="true" className="size-4" />
            {H.quick.create}
          </Link>
          <Link
            href={GROUP_ROUTES.list}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-white/40 px-5 font-bold whitespace-nowrap text-white transition-colors hover:bg-white/10"
          >
            {H.quick.groups}
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Link>
        </div>
      </section>

      {groups.kind === "error" && (
        <Alert variant="danger" title={H.loadFailed}>
          <p>{groups.message}</p>
          {offersRetry(groups.failure) && (
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => {
                setGroups({ kind: "loading" });
                setSummaries({});
                setReloads((n) => n + 1);
              }}
            >
              {GROUPS_COPY.errors.retry}
            </Button>
          )}
        </Alert>
      )}

      {/* Overview */}
      {groups.kind !== "error" && (
        <section aria-labelledby="teacher-overview-title" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 id="teacher-overview-title" className="text-lg font-extrabold text-foreground">
              {H.overview}
            </h2>
            <p className="text-sm text-subtle">{H.overviewNote}</p>
          </div>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-busy={groups.kind === "loading" || undefined}>
            <StatCard label={H.groupsCount} hint={H.groupsHint} value={total} loading={groups.kind === "loading"} icon={FolderKanban} tile="bg-light-blue text-primary" href={GROUP_ROUTES.list} />
            {(groups.kind === "loading" || complete) && (
              <>
                <StatCard label={H.pendingCount} hint={H.pendingHint} value={pendingSum} loading={groups.kind === "loading" || (complete && pendingSum === null && perGroup.some((s) => s === undefined))} icon={Clock} tile="bg-accent-soft text-accent-strong" highlight />
                <StatCard label={H.approvedCount} hint={H.approvedHint} value={approvedSum} loading={groups.kind === "loading" || (complete && approvedSum === null && perGroup.some((s) => s === undefined))} icon={UsersRound} tile="bg-sky-soft text-secondary-hover" />
              </>
            )}
          </ul>
          {ready && !complete && <p className="text-sm text-muted">{H.partialNote(HOME_GROUP_LIMIT)}</p>}
        </section>
      )}

      {ready && ready.pagination.total === 0 ? (
        <section aria-labelledby="teacher-empty-title" className="flex flex-col items-center gap-3 rounded-panel border border-dashed border-border-strong bg-surface px-6 py-12 text-center">
          <span aria-hidden="true" className="inline-flex size-14 items-center justify-center rounded-full bg-light-blue text-primary">
            <FolderPlus className="size-7" />
          </span>
          <h2 id="teacher-empty-title" className="text-lg font-extrabold text-foreground">
            {H.emptyTitle}
          </h2>
          <p className="max-w-md text-muted">{H.emptyBody}</p>
          <Link href={GROUP_ROUTES.create} className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-control bg-gradient-brand px-5 font-bold text-white shadow-cta hover:brightness-110">
            <Plus aria-hidden="true" className="size-4" />
            {H.quick.create}
          </Link>
        </section>
      ) : (
        groups.kind !== "error" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <section aria-labelledby="teacher-recent-title" className="rounded-panel border border-border bg-surface shadow-soft">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
                <div>
                  <h2 id="teacher-recent-title" className="text-lg font-extrabold text-foreground">
                    {H.recentTitle}
                  </h2>
                  <p className="text-sm text-muted">{H.recentLead}</p>
                </div>
                <Link href={GROUP_ROUTES.list} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-secondary-hover hover:underline">
                  {H.viewAll}
                  <ArrowLeft aria-hidden="true" className="size-4" />
                </Link>
              </div>
              {groups.kind === "loading" ? (
                <div className="flex justify-center py-12">
                  <Spinner size="md" label={H.loading} />
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {shown.map((group) => (
                    <RecentGroup key={group.id} group={group} summary={summaries[group.id]} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="teacher-quick-title" className="h-fit rounded-panel border border-border bg-surface p-5 shadow-soft">
              <h2 id="teacher-quick-title" className="text-lg font-extrabold text-foreground">
                {H.quickTitle}
              </h2>
              <ul className="mt-3 space-y-1.5">
                <QuickLink href={GROUP_ROUTES.create} label={H.quick.create} icon={FolderPlus} />
                <QuickLink href={GROUP_ROUTES.list} label={H.quick.groups} icon={FolderKanban} />
                {/* Requests belong to a group: go to the first group that has some, else to the list to choose one. */}
                <QuickLink href={firstPendingGroup ? studentsHref(firstPendingGroup.id) : GROUP_ROUTES.list} label={H.quick.requests} hint={firstPendingGroup ? firstPendingGroup.name : H.quick.requestsHint} icon={ListChecks} />
              </ul>
            </section>
          </div>
        )
      )}
    </div>
  );
}

function StatCard({
  label,
  hint,
  value,
  loading,
  icon: Icon,
  tile,
  href,
  highlight = false,
}: {
  label: string;
  hint: string;
  value: number | null;
  loading: boolean;
  icon: LucideIcon;
  tile: string;
  href?: string;
  highlight?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-3">
        <span className="font-bold text-foreground">{label}</span>
        <span aria-hidden="true" className={cn("inline-flex size-10 items-center justify-center rounded-control", tile)}>
          <Icon className="size-5" />
        </span>
      </span>
      <span className="mt-3 text-3xl font-extrabold text-foreground tabular-nums">
        {loading ? (
          <>
            <span className="inline-block h-9 w-14 animate-pulse rounded-lg bg-background align-middle" aria-hidden="true" />
            <span className="sr-only">{H.loading}</span>
          </>
        ) : value === null ? (
          <span className="text-base font-semibold text-subtle">{H.unavailable}</span>
        ) : (
          value
        )}
      </span>
      <span className="mt-1 text-sm text-muted">{hint}</span>
    </>
  );
  const shell = cn(
    "flex h-full flex-col rounded-panel border bg-surface p-5 shadow-soft",
    highlight ? "border-secondary/30" : "border-border",
    href && "group transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-0.5 hover:border-border-strong hover:shadow-card-hover",
  );
  return <li>{href ? <Link href={href} className={shell}>{body}</Link> : <div className={shell}>{body}</div>}</li>;
}

function RecentGroup({ group, summary }: { group: TeacherGroup; summary: GroupSummary | undefined }) {
  const pending = summary?.pending ?? null;
  return (
    <li className="grid gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={detailsHref(group.id)} className="block min-w-0 truncate leading-10 font-bold text-foreground hover:text-primary hover:underline">
            {group.name}
          </Link>
          {pending !== null && (
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold", pending > 0 ? "bg-accent-soft text-accent-strong" : "bg-background text-muted")}>
              {pending > 0 ? <Clock aria-hidden="true" className="size-3.5" /> : <Inbox aria-hidden="true" className="size-3.5" />}
              {H.pendingBadge(pending)}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm text-muted">
          <time dateTime={group.createdAt}>{formatGroupDate(group.createdAt)}</time>
        </p>
        {pending !== null && pending > 0 && (
          <Link href={studentsHref(group.id)} className="mt-2 inline-flex min-h-10 items-center gap-1 text-sm font-bold text-secondary-hover hover:underline">
            {H.reviewRequests}
            <span className="sr-only">: {group.name}</span>
            <ArrowLeft aria-hidden="true" className="size-4" />
          </Link>
        )}
      </div>
      <div>
        {summary === undefined ? (
          <span className="block h-8 animate-pulse rounded-lg bg-background" aria-hidden="true" />
        ) : summary.capacity ? (
          <CapacityMeter capacity={summary.capacity} compact />
        ) : (
          <p className="text-sm text-subtle">{H.unavailable}</p>
        )}
      </div>
    </li>
  );
}

function QuickLink({ href, label, hint, icon: Icon }: { href: string; label: string; hint?: string; icon: LucideIcon }) {
  return (
    <li>
      <Link href={href} className="group flex min-h-11 items-center gap-3 rounded-control px-3 py-1.5 font-semibold text-foreground transition-colors hover:bg-background hover:text-primary">
        <Icon aria-hidden="true" className="size-5 shrink-0 text-subtle group-hover:text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block">{label}</span>
          {hint && <span className="block truncate text-xs font-normal text-muted">{hint}</span>}
        </span>
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />
      </Link>
    </li>
  );
}

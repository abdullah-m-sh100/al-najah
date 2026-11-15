"use client";

import Link from "next/link";
import { ArrowLeft, Clock, Inbox, ListChecks, UserCheck, Users, UserX, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert, Button, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { getTeacherSummary } from "../api";
import { ADMIN_COPY } from "../copy";
import { HOME_RECENT_LIMIT, TEACHERS_ROUTE, classifyFailure, detailsHref, filterHref, formatDate, offersRetry, type FailureKind } from "../teachers";
import type { AdminTeacherSummary, TeacherListResponse, TeacherListStatus } from "../types";
import { adminErrorMessage } from "./error-message";

const H = ADMIN_COPY.home;
const STATUSES = ["pending_approval", "approved", "rejected"] as const satisfies readonly TeacherListStatus[];
type Summary = Record<(typeof STATUSES)[number], { ok: true; data: TeacherListResponse } | { ok: false; message: string; failure: FailureKind }>;

const CARD_STYLE: Record<(typeof STATUSES)[number], { icon: LucideIcon; tile: string }> = {
  pending_approval: { icon: Clock, tile: "bg-light-blue text-primary" },
  approved: { icon: UserCheck, tile: "bg-accent-soft text-accent-strong" },
  rejected: { icon: UserX, tile: "bg-danger-soft text-danger" },
};

/**
 * `/admin` — welcome, three verified counts and the newest pending requests. Everything shown comes from the existing
 * teacher list endpoint: three bounded requests (page 1; 5 rows for pending, 1 row for the others) whose
 * `pagination.total` is the server's own count. No invented statistic, no polling.
 */
export function AdminHomeView() {
  const { state, reportApiError } = useAuth();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.allSettled(STATUSES.map((status) => getTeacherSummary(status, status === "pending_approval" ? HOME_RECENT_LIMIT : 1, controller.signal))).then(
      (results) => {
        if (controller.signal.aborted) return;
        let handled = false;
        const next = {} as Summary;
        results.forEach((result, index) => {
          const status = STATUSES[index]!;
          if (result.status === "fulfilled") {
            next[status] = { ok: true, data: result.value };
          } else {
            // A 401 / blocked account is handled once by the provider (redirect), not three times.
            if (!handled && reportApiError(result.reason)) handled = true;
            const failure = isApiError(result.reason) ? classifyFailure(result.reason) : "generic";
            next[status] = { ok: false, message: adminErrorMessage(result.reason), failure };
          }
        });
        if (!handled) setSummary(next);
      },
    );
    return () => controller.abort();
  }, [reloads, reportApiError]);

  const name = state.status === "authenticated" ? state.user.fullName : "";
  const failures = summary ? STATUSES.map((s) => summary[s]).filter((r) => !r.ok) : [];
  const pending = summary?.pending_approval;

  return (
    <div className="space-y-8">
      {/* Welcome */}
      <section aria-labelledby="admin-home-title" className="relative isolate overflow-hidden rounded-panel bg-gradient-brand px-6 py-7 text-white shadow-cta sm:px-8 sm:py-9">
        <div aria-hidden="true" className="absolute -top-20 -inset-e-16 -z-10 size-64 rounded-full bg-accent/30 blur-3xl" />
        <div aria-hidden="true" className="absolute -bottom-24 inset-s-1/3 -z-10 size-56 rounded-full bg-white/10 blur-3xl" />
        {name && <p className="text-sm font-semibold text-white/85">{H.eyebrow(name)}</p>}
        <h1 id="admin-home-title" tabIndex={-1} className="mt-1 text-2xl font-extrabold text-balance outline-none sm:text-3xl">
          {H.title}
        </h1>
        <p className="mt-3 max-w-2xl text-pretty text-white/90 sm:text-lg">{H.lead}</p>
        <Link
          href={TEACHERS_ROUTE}
          className="mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control bg-white px-5 font-bold whitespace-nowrap sm:w-auto text-primary shadow-soft transition-[background-color,translate] hover:-translate-y-px hover:bg-sky-soft focus-visible:outline-white"
        >
          {H.primaryAction}
          {pending?.ok && pending.data.pagination.total > 0 && (
            <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-white">{pending.data.pagination.total}</span>
          )}
          <ArrowLeft aria-hidden="true" className="size-4" />
        </Link>
      </section>

      {/* Overview */}
      <section aria-labelledby="admin-overview-title" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="admin-overview-title" className="text-lg font-extrabold text-foreground">
            {H.overview}
          </h2>
          <p className="text-sm text-subtle">{H.overviewNote}</p>
        </div>

        {failures.length > 0 && (
          <Alert variant="danger" title={H.countsFailed}>
            <p>{failures[0]!.ok ? "" : failures[0]!.message}</p>
            {failures.some((f) => !f.ok && offersRetry(f.failure)) && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => {
                  setSummary(null);
                  setReloads((n) => n + 1);
                }}
              >
                {ADMIN_COPY.common.retry}
              </Button>
            )}
          </Alert>
        )}

        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3" aria-busy={summary === null || undefined}>
          {STATUSES.map((status) => {
            const { icon: Icon, tile } = CARD_STYLE[status];
            const result = summary?.[status];
            const value = result === undefined ? null : result.ok ? result.data.pagination.total : undefined;
            return (
              <li key={status}>
                <Link
                  href={filterHref(status)}
                  className={cn(
                    "group flex h-full flex-col rounded-panel border bg-surface p-5 shadow-soft transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-0.5 hover:shadow-card-hover",
                    status === "pending_approval" ? "border-secondary/30" : "border-border hover:border-border-strong",
                  )}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="font-bold text-foreground">{H.counts[status]}</span>
                    <span aria-hidden="true" className={cn("inline-flex size-10 items-center justify-center rounded-control", tile)}>
                      <Icon className="size-5" />
                    </span>
                  </span>
                  <span className="mt-3 text-3xl font-extrabold text-foreground tabular-nums">
                    {value === null ? (
                      <span className="inline-block h-9 w-14 animate-pulse rounded-lg bg-background align-middle" aria-hidden="true" />
                    ) : value === undefined ? (
                      <span className="text-base font-semibold text-subtle">{H.countUnavailable}</span>
                    ) : (
                      value
                    )}
                    {value === null && <span className="sr-only">{H.loadingCounts}</span>}
                  </span>
                  <span className="mt-1 text-sm text-muted">{H.countHint[status]}</span>
                  <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-secondary-hover">
                    {H.viewList}
                    <ArrowLeft aria-hidden="true" className="size-4 transition-transform group-hover:-translate-x-0.5" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {/* Newest pending requests */}
        <section aria-labelledby="admin-recent-title" className="rounded-panel border border-border bg-surface shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
            <div>
              <h2 id="admin-recent-title" className="text-lg font-extrabold text-foreground">
                {H.recentTitle}
              </h2>
              <p className="text-sm text-muted">{H.recentLead}</p>
            </div>
            <Link href={TEACHERS_ROUTE} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-secondary-hover hover:underline">
              {H.viewAll}
              <ArrowLeft aria-hidden="true" className="size-4" />
            </Link>
          </div>
          <RecentRequests result={pending} />
        </section>

        {/* Quick actions */}
        <section aria-labelledby="admin-quick-title" className="h-fit rounded-panel border border-border bg-surface p-5 shadow-soft">
          <h2 id="admin-quick-title" className="text-lg font-extrabold text-foreground">
            {H.quickTitle}
          </h2>
          <ul className="mt-3 space-y-1.5">
            {(
              [
                { href: filterHref("pending_approval"), label: H.quick.pending, icon: ListChecks },
                { href: filterHref("approved"), label: H.quick.approved, icon: UserCheck },
                { href: filterHref("all"), label: H.quick.all, icon: Users },
              ] as const
            ).map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link href={href} className="group flex min-h-11 items-center gap-3 rounded-control px-3 font-semibold text-foreground transition-colors hover:bg-background hover:text-primary">
                  <Icon aria-hidden="true" className="size-5 text-subtle group-hover:text-primary" />
                  <span className="flex-1">{label}</span>
                  <ArrowLeft aria-hidden="true" className="size-4 text-subtle opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function RecentRequests({ result }: { result: Summary["pending_approval"] | undefined }) {
  if (result === undefined) {
    return (
      <div className="flex justify-center py-12">
        <Spinner size="md" label={H.recentLoading} />
      </div>
    );
  }
  if (!result.ok) return <p className="px-5 py-8 text-center text-muted">{H.countUnavailable}</p>;

  const teachers: AdminTeacherSummary[] = result.data.teachers;
  if (teachers.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
        <span aria-hidden="true" className="inline-flex size-12 items-center justify-center rounded-full bg-background text-subtle">
          <Inbox className="size-6" />
        </span>
        <p className="font-bold text-foreground">{H.recentEmpty}</p>
        <p className="text-sm text-muted">{H.recentEmptyHint}</p>
      </div>
    );
  }

  const from = { filter: "pending_approval" as const, page: 1 };
  return (
    <ul className="divide-y divide-border">
      {teachers.map((teacher) => (
        <li key={teacher.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:flex-nowrap">
          <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-light-blue font-bold text-primary">
            {Array.from(teacher.fullName.trim())[0] ?? "؟"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-foreground">{teacher.fullName}</p>
            <p className="truncate text-sm text-muted">
              {teacher.teacherProfile ? teacher.teacherProfile.subjects.join("، ") : H.noSubjects}
              <span aria-hidden="true"> · </span>
              <time dateTime={teacher.createdAt}>{H.registeredOn(formatDate(teacher.createdAt))}</time>
            </p>
          </div>
          <Link
            href={detailsHref(teacher.id, from)}
            className="inline-flex min-h-11 shrink-0 items-center rounded-control border border-primary/20 px-4 text-sm font-bold text-primary transition-colors hover:border-primary hover:bg-light-blue"
          >
            {H.review}
            <span className="sr-only">: {teacher.fullName}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

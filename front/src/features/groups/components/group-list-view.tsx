"use client";

import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, FolderPlus, KeyRound, Plus, UsersRound } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { MEMBERSHIP_COPY } from "@/features/memberships/copy";
import { studentsHref } from "@/features/memberships/memberships";
import { isApiError } from "@/lib/api-client";

import { listGroups } from "../api";
import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, detailsHref, formatGroupCode, formatGroupDate, GROUP_ROUTES, listHref, offersRetry, parsePage, type GroupFailureKind } from "../groups";
import type { GroupListResponse } from "../types";
import { groupErrorMessage } from "./error-message";

const MEMBERSHIP_MANAGE = MEMBERSHIP_COPY.teacher.manage;

type Loaded = { key: string } & ({ kind: "ready"; data: GroupListResponse } | { kind: "error"; failure: GroupFailureKind; message: string });

/**
 * `/teacher/groups` — the teacher's own groups (contract §I). One bounded request per page (20), real server
 * pagination, the page in the URL. Must be rendered inside `<Suspense>` (it reads the query string).
 */
export function GroupListView() {
  const page = parsePage(useSearchParams());
  const { reportApiError } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${page}|${reloads}`;

  useEffect(() => {
    const controller = new AbortController();
    listGroups(page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyGroupFailure(error) : "generic", message: groupErrorMessage(error) });
      });
    return () => controller.abort();
  }, [page, requestKey, reportApiError]);

  const current = loaded?.key === requestKey ? loaded : null;

  return (
    <div className="space-y-6">
      {/* The dashboard header shows «مجموعاتي»; the page keeps its single h1 for assistive technology only. */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="sr-only">{GROUPS_COPY.list.title}</h1>
          <p className="text-muted sm:text-lg">{GROUPS_COPY.list.subtitle}</p>
        </div>
        <ButtonLink href={GROUP_ROUTES.create} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
          <Plus aria-hidden="true" className="size-5" />
          {GROUPS_COPY.list.create}
        </ButtonLink>
      </div>

      <p aria-live="polite" className="sr-only">
        {current?.kind === "ready" ? GROUPS_COPY.list.summary(current.data.pagination.total) : ""}
      </p>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={GROUPS_COPY.list.loading} />
        </div>
      )}

      {current?.kind === "error" && (
        <Alert variant="danger" title={GROUPS_COPY.errors.loadFailed}>
          <p>{current.message}</p>
          {offersRetry(current.failure) && (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
              {GROUPS_COPY.errors.retry}
            </Button>
          )}
        </Alert>
      )}

      {current?.kind === "ready" && <Results data={current.data} page={page} />}
    </div>
  );
}

function Results({ data, page }: { data: GroupListResponse; page: number }) {
  const { groups, pagination } = data;

  if (groups.length === 0) {
    const beyond = pagination.total > 0 && page > pagination.totalPages;
    return (
      <Card className="flex flex-col items-center gap-3 rounded-panel border-dashed border-border-strong py-12 text-center shadow-none">
        {!beyond && (
          <span aria-hidden="true" className="inline-flex size-14 items-center justify-center rounded-full bg-light-blue text-primary">
            <FolderPlus className="size-7" />
          </span>
        )}
        <p className="text-lg font-extrabold text-foreground">{beyond ? GROUPS_COPY.list.beyondLastPage : GROUPS_COPY.list.empty}</p>
        {beyond ? (
          <ButtonLink href={listHref(1)} variant="outline" size="sm">
            {GROUPS_COPY.list.firstPage}
          </ButtonLink>
        ) : (
          <>
            <p className="text-muted">{GROUPS_COPY.list.emptyHint}</p>
            <ButtonLink href={GROUP_ROUTES.create} className="min-h-11 bg-gradient-brand shadow-cta hover:brightness-110">
              <Plus aria-hidden="true" className="size-5" />
              {GROUPS_COPY.list.create}
            </ButtonLink>
          </>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <p aria-hidden="true" className="text-sm text-muted">
        {GROUPS_COPY.list.summary(pagination.total)}
      </p>
      <ul aria-label={GROUPS_COPY.list.listLabel} className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {groups.map((group) => (
          <li key={group.id}>
            <article className="group flex h-full flex-col rounded-panel border border-border bg-surface p-5 shadow-soft transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-0.5 hover:border-secondary/30 hover:shadow-card-hover">
              <div className="flex items-start gap-3">
                <span aria-hidden="true" className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-gradient-soft text-primary ring-1 ring-secondary/15">
                  <UsersRound className="size-5" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-lg leading-snug font-extrabold break-words text-foreground">
                    <Link href={detailsHref(group.id)} className="inline-flex min-h-10 items-center hover:text-primary hover:underline">
                      {group.name}
                    </Link>
                  </h2>
                  <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted">
                    <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
                    <span className="sr-only">{GROUPS_COPY.list.createdAt}: </span>
                    <time dateTime={group.createdAt}>{formatGroupDate(group.createdAt)}</time>
                  </p>
                </div>
              </div>
              <p className="mt-4 line-clamp-2 whitespace-pre-line break-words text-muted">{group.description ?? GROUPS_COPY.list.noDescription}</p>
              <dl className="mt-4 flex items-center justify-between gap-3 rounded-control border border-dashed border-secondary/30 bg-sky-soft/60 px-3 py-2">
                <dt className="flex items-center gap-1.5 text-sm font-semibold text-muted">
                  <KeyRound aria-hidden="true" className="size-4" />
                  {GROUPS_COPY.list.code}
                </dt>
                <dd dir="ltr" className="font-mono text-base font-bold tracking-[0.18em] text-primary">
                  {formatGroupCode(group.code)}
                </dd>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2 pt-5">
                <ButtonLink href={detailsHref(group.id)} size="sm" className="min-h-11 flex-1 whitespace-nowrap">
                  {GROUPS_COPY.list.details}
                  <span className="sr-only">: {group.name}</span>
                  <ArrowLeft aria-hidden="true" className="size-4" />
                </ButtonLink>
                <ButtonLink href={studentsHref(group.id)} variant="outline" size="sm" className="min-h-11 flex-1 whitespace-nowrap">
                  {MEMBERSHIP_MANAGE}
                  <span className="sr-only">: {group.name}</span>
                </ButtonLink>
              </div>
            </article>
          </li>
        ))}
      </ul>
      {pagination.totalPages > 1 && <Pager page={page} totalPages={pagination.totalPages} />}
    </div>
  );
}

function Pager({ page, totalPages }: { page: number; totalPages: number }) {
  const previous = page > 1;
  const next = page < totalPages;
  return (
    <nav aria-label={GROUPS_COPY.pagination.label} className="flex flex-wrap items-center justify-between gap-3">
      {previous ? (
        <ButtonLink href={listHref(page - 1)} variant="outline" className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {GROUPS_COPY.pagination.previous}
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {GROUPS_COPY.pagination.previous}
        </Button>
      )}
      <p className="text-sm font-semibold text-muted">{GROUPS_COPY.pagination.pageOf(page, totalPages)}</p>
      {next ? (
        <ButtonLink href={listHref(page + 1)} variant="outline" className="min-h-11">
          {GROUPS_COPY.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          {GROUPS_COPY.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </Button>
      )}
    </nav>
  );
}

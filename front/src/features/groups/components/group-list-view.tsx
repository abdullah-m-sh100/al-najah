"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { listGroups } from "../api";
import { GROUPS_COPY } from "../copy";
import { classifyGroupFailure, detailsHref, formatGroupCode, formatGroupDate, GROUP_ROUTES, listHref, offersRetry, parsePage, type GroupFailureKind } from "../groups";
import type { GroupListResponse } from "../types";
import { groupErrorMessage } from "./error-message";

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
    <div className="mx-auto w-full max-w-page space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-extrabold text-primary sm:text-3xl">{GROUPS_COPY.list.title}</h1>
          <p className="text-muted">{GROUPS_COPY.list.subtitle}</p>
        </div>
        <ButtonLink href={GROUP_ROUTES.create} className="min-h-11">
          <Plus aria-hidden="true" className="size-5" />
          {GROUPS_COPY.list.create}
        </ButtonLink>
      </header>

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
      <Card className="space-y-3 text-center">
        <p className="text-lg font-semibold text-primary">{beyond ? GROUPS_COPY.list.beyondLastPage : GROUPS_COPY.list.empty}</p>
        {beyond ? (
          <ButtonLink href={listHref(1)} variant="outline" size="sm">
            {GROUPS_COPY.list.firstPage}
          </ButtonLink>
        ) : (
          <>
            <p className="text-muted">{GROUPS_COPY.list.emptyHint}</p>
            <ButtonLink href={GROUP_ROUTES.create} size="sm" className="min-h-11">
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
      <ul aria-label={GROUPS_COPY.list.listLabel} className="grid gap-4 md:grid-cols-2">
        {groups.map((group) => (
          <li key={group.id}>
            <Card className="flex h-full flex-col gap-3 p-5">
              <h2 className="text-lg font-bold break-words text-primary">{group.name}</h2>
              <p className="line-clamp-3 whitespace-pre-line break-words text-muted">{group.description ?? GROUPS_COPY.list.noDescription}</p>
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-muted">{GROUPS_COPY.list.code}</dt>
                  <dd dir="ltr" className="text-end font-mono text-base font-bold tracking-widest text-primary sm:text-start">
                    {formatGroupCode(group.code)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{GROUPS_COPY.list.createdAt}</dt>
                  <dd>
                    <time dateTime={group.createdAt}>{formatGroupDate(group.createdAt)}</time>
                  </dd>
                </div>
              </dl>
              <ButtonLink href={detailsHref(group.id)} variant="outline" size="sm" className="mt-auto min-h-11 self-start">
                {GROUPS_COPY.list.details}
                <span className="sr-only">: {group.name}</span>
              </ButtonLink>
            </Card>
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

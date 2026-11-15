"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { listTeachers } from "../api";
import { ADMIN_COPY, FILTER_LABELS } from "../copy";
import {
  TEACHER_FILTERS,
  classifyFailure,
  detailsHref,
  filterHref,
  formatDate,
  offersRetry,
  pageHref,
  parseListParams,
  type FailureKind,
  type ListQuery,
} from "../teachers";
import type { AdminTeacherSummary, TeacherListResponse } from "../types";
import { adminErrorMessage } from "./error-message";
import { TeacherStatusBadge } from "./status-badge";

type Loaded = { key: string } & ({ kind: "ready"; data: TeacherListResponse } | { kind: "error"; message: string; failure: FailureKind });

/**
 * `/admin/teachers` — the teacher list (contract §4.1). Filter and page live in the URL (`?status=&page=`), so they
 * survive a refresh and the back button; every view is one bounded request (20 rows) answered by the server.
 * Must be rendered inside `<Suspense>` (it reads the query string).
 */
export function TeacherListView() {
  const query = parseListParams(useSearchParams());
  const { reportApiError } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${query.filter}|${query.page}|${reloads}`;
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    listTeachers({ filter: query.filter, page: query.page }, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return; // 401 / blocked account: the provider redirects
        const failure = isApiError(error) ? classifyFailure(error) : "generic";
        const message = adminErrorMessage(error);
        setLoaded({ key: requestKey, kind: "error", message, failure });
      });
    return () => controller.abort();
  }, [query.filter, query.page, requestKey, reportApiError]);

  const current = loaded?.key === requestKey ? loaded : null;

  return (
    <div className="space-y-6">
      {/* The admin header already shows «إدارة المعلمين» as the visible page title, so the page's single h1 is kept
          for assistive technology and in-page focus only, not repeated on screen. */}
      <div>
        <h1 id={headingId} tabIndex={-1} className="sr-only">
          {ADMIN_COPY.list.title}
        </h1>
        <p className="text-muted sm:text-lg">{ADMIN_COPY.list.subtitle}</p>
      </div>

      <FilterBar active={query.filter} />

      {/* Announces the outcome of every load (polite: it never interrupts). */}
      <p aria-live="polite" className="sr-only">
        {current?.kind === "ready" ? ADMIN_COPY.list.summary(current.data.pagination.total) : ""}
      </p>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={ADMIN_COPY.list.loading} />
        </div>
      )}

      {current?.kind === "error" && (
        <Alert variant="danger" title={ADMIN_COPY.errors.loadFailed}>
          <p>{current.message}</p>
          {offersRetry(current.failure) && (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
              {ADMIN_COPY.common.retry}
            </Button>
          )}
        </Alert>
      )}

      {current?.kind === "ready" && <Results data={current.data} query={query} />}
    </div>
  );
}

function FilterBar({ active }: { active: ListQuery["filter"] }) {
  return (
    <nav aria-label={ADMIN_COPY.list.filterLabel}>
      <ul className="grid grid-cols-2 gap-1 rounded-panel border border-border bg-surface p-1 shadow-soft sm:inline-flex sm:max-w-full sm:flex-wrap">
        {TEACHER_FILTERS.map((filter) => {
          const current = filter === active;
          return (
            <li key={filter}>
              <Link
                href={filterHref(filter)}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center justify-center rounded-control px-4 text-sm font-bold transition-colors sm:px-5",
                  current
                    ? "bg-primary text-white shadow-soft"
                    : "text-muted hover:bg-background hover:text-foreground",
                )}
              >
                {FILTER_LABELS[filter]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Results({ data, query }: { data: TeacherListResponse; query: ListQuery }) {
  const { teachers, pagination } = data;

  if (teachers.length === 0) {
    const beyond = pagination.total > 0 && query.page > pagination.totalPages;
    return (
      <Card className="space-y-3 rounded-panel py-10 text-center shadow-soft">
        <p className="text-lg font-bold text-foreground">
          {beyond ? ADMIN_COPY.list.beyondLastPage : ADMIN_COPY.list.empty[query.filter]}
        </p>
        {beyond && (
          <ButtonLink href={pageHref({ filter: query.filter, page: 1 })} variant="outline" size="sm">
            {ADMIN_COPY.list.firstPage}
          </ButtonLink>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Visual copy only: the same sentence is announced once by the aria-live region above. */}
      <p aria-hidden="true" className="text-sm text-muted">{ADMIN_COPY.list.summary(pagination.total)}</p>
      <TeachersTable teachers={teachers} query={query} />
      <TeachersCards teachers={teachers} query={query} />
      {pagination.totalPages > 1 && <Pager query={query} totalPages={pagination.totalPages} />}
    </div>
  );
}

function ActionLink({ teacher, query }: { teacher: AdminTeacherSummary; query: ListQuery }) {
  const pending = teacher.status === "pending_approval";
  return (
    <ButtonLink href={detailsHref(teacher.id, query)} variant={pending ? "primary" : "outline"} size="sm" className="min-h-11 whitespace-nowrap">
      {pending ? ADMIN_COPY.list.review : ADMIN_COPY.list.details}
      <span className="sr-only">: {teacher.fullName}</span>
    </ButtonLink>
  );
}

/** Medium screens and up: a real table. */
function TeachersTable({ teachers, query }: { teachers: AdminTeacherSummary[]; query: ListQuery }) {
  const captionId = useId();
  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="hidden overflow-x-auto rounded-panel border border-border bg-surface shadow-soft md:block"
    >
      <table className="w-full min-w-[44rem] border-collapse text-start">
        <caption id={captionId} className="sr-only">
          {ADMIN_COPY.list.tableCaption(FILTER_LABELS[query.filter])}
        </caption>
        <thead className="bg-background/80 text-sm text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{ADMIN_COPY.list.name}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{ADMIN_COPY.list.email}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{ADMIN_COPY.list.status}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{ADMIN_COPY.list.registeredAt}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{ADMIN_COPY.list.actions}</th>
          </tr>
        </thead>
        <tbody>
          {teachers.map((teacher) => (
            <tr key={teacher.id} className="border-t border-border align-middle transition-colors hover:bg-sky-soft/60">
              <th scope="row" className="px-4 py-3.5 text-start font-bold text-foreground">
                <span className="block">{teacher.fullName}</span>
                {teacher.teacherProfile === null && <span className="text-sm font-normal text-danger">{ADMIN_COPY.list.profileMissing}</span>}
              </th>
              <td className="px-4 py-3">
                <span dir="ltr" className="break-all">{teacher.email}</span>
              </td>
              <td className="px-4 py-3">
                <TeacherStatusBadge status={teacher.status} />
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                <time dateTime={teacher.createdAt}>{formatDate(teacher.createdAt)}</time>
              </td>
              <td className="px-4 py-3">
                <ActionLink teacher={teacher} query={query} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Narrow screens: the same information as cards (nothing is dropped). Hidden from the a11y tree on wide screens. */
function TeachersCards({ teachers, query }: { teachers: AdminTeacherSummary[]; query: ListQuery }) {
  return (
    <ul className="space-y-3 md:hidden" aria-label={ADMIN_COPY.list.tableCaption(FILTER_LABELS[query.filter])}>
      {teachers.map((teacher) => (
        <li key={teacher.id}>
          <Card className="space-y-3 rounded-panel p-4 shadow-soft">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 font-bold text-foreground">{teacher.fullName}</p>
              <TeacherStatusBadge status={teacher.status} />
            </div>
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-muted">{ADMIN_COPY.list.email}</dt>
                <dd dir="ltr" className="break-all text-end">{teacher.email}</dd>
              </div>
              <div>
                <dt className="text-muted">{ADMIN_COPY.list.registeredAt}</dt>
                <dd>
                  <time dateTime={teacher.createdAt}>{formatDate(teacher.createdAt)}</time>
                </dd>
              </div>
            </dl>
            {teacher.teacherProfile === null && <p className="text-sm text-danger">{ADMIN_COPY.list.profileMissing}</p>}
            <ActionLink teacher={teacher} query={query} />
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Pager({ query, totalPages }: { query: ListQuery; totalPages: number }) {
  const hasPrevious = query.page > 1;
  const hasNext = query.page < totalPages;
  return (
    <nav aria-label={ADMIN_COPY.pagination.label} className="flex flex-wrap items-center justify-between gap-3">
      {hasPrevious ? (
        <ButtonLink href={pageHref({ filter: query.filter, page: query.page - 1 })} variant="outline" className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {ADMIN_COPY.pagination.previous}
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {ADMIN_COPY.pagination.previous}
        </Button>
      )}
      <p className="text-sm font-semibold text-muted">
        {ADMIN_COPY.pagination.pageOf(query.page, totalPages)}
      </p>
      {hasNext ? (
        <ButtonLink href={pageHref({ filter: query.filter, page: query.page + 1 })} variant="outline" className="min-h-11">
          {ADMIN_COPY.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          {ADMIN_COPY.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </Button>
      )}
    </nav>
  );
}

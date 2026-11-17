"use client";

import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { listStudents } from "../api";
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_MAX_LENGTH,
  STUDENT_FILTERS,
  classifyStudentFailure,
  cleanSearchText,
  filterHref,
  isEmailSearch,
  isSendableSearch,
  nonZeroMemberships,
  offersStudentRetry,
  parseStudentListParams,
  studentDetailsHref,
  studentListHref,
  studentListKey,
  type StudentFailureKind,
  type StudentListQuery,
} from "../students";
import { STUDENT_COPY, STUDENT_FILTER_LABELS, membershipSummaryText } from "../students-copy";
import { formatDate } from "../teachers";
import type { AdminStudentSummary, StudentListResponse } from "../types";
import { adminErrorMessage } from "./error-message";
import { StudentStatusBadge } from "./status-badge";

type Loaded = { key: string } & (
  | { kind: "ready"; data: StudentListResponse }
  | { kind: "error"; message: string; failure: StudentFailureKind }
);

/** What the person typed, and which address-bar search it was typed on top of (see `shownDraft`). */
type Edit = { value: string; basedOn: string };

const C = STUDENT_COPY;

/**
 * `/admin/students` — the student directory (contract 04 §L, 08 §3.1). Filter, search and page live in the URL
 * (`?status=&q=&page=`), so they survive a refresh and the back button; every view is one bounded request (20 rows)
 * answered by the SERVER — nothing is filtered in the browser. The search box sends `q` 350 ms after the last keystroke
 * (two characters at least) or at once on Enter. A stale answer is never shown: a result is displayed only when its key
 * matches the request currently wanted. Must be rendered inside `<Suspense>` (it reads the query string).
 */
export function StudentListView() {
  const query = parseStudentListParams(useSearchParams());
  const router = useRouter();
  const { reportApiError } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [tooShort, setTooShort] = useState(false);
  const requestKey = `${studentListKey(query)}|${reloads}`;
  const headingId = useId();
  const searchId = useId();
  const hintId = useId();

  // The typed text is shown while it is still "on top of" the address bar's search (waiting for the debounce, or just
  // sent); a different search in the address bar (back button, a link) replaces it. Derived while rendering: no effect
  // has to copy state, and a trailing space the person has just typed is never taken away.
  const editIsCurrent = edit !== null && (query.q === edit.basedOn || query.q === cleanSearchText(edit.value));
  const draft = editIsCurrent ? edit.value : query.q;
  const typed = cleanSearchText(draft);

  const { filter, q, page } = query;
  useEffect(() => {
    const controller = new AbortController();
    listStudents({ filter, q, page }, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return; // 401 / blocked account: the provider redirects
        const failure = isApiError(error) ? classifyStudentFailure(error) : "generic";
        setLoaded({ key: requestKey, kind: "error", message: adminErrorMessage(error), failure });
      });
    return () => controller.abort();
  }, [filter, q, page, requestKey, reportApiError]);

  // Debounced search: only a sendable text that differs from the address bar is pushed (the page returns to 1).
  useEffect(() => {
    if (!editIsCurrent || edit === null) return;
    const q = cleanSearchText(edit.value);
    if (q === query.q || !isSendableSearch(q)) return;
    const timer = window.setTimeout(() => router.replace(studentListHref({ filter: query.filter, q, page: 1 }), { scroll: false }), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [edit, editIsCurrent, query.filter, query.q, router]);

  const current = loaded?.key === requestKey ? loaded : null;

  const onChange = (value: string) => {
    setTooShort(false);
    setEdit({ value, basedOn: query.q });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isSendableSearch(typed)) {
      setTooShort(true);
      return;
    }
    setTooShort(false);
    if (typed !== query.q) router.replace(studentListHref({ filter: query.filter, q: typed, page: 1 }), { scroll: false });
  };

  const clear = () => {
    setTooShort(false);
    setEdit({ value: "", basedOn: query.q });
    if (query.q !== "") router.replace(studentListHref({ filter: query.filter, q: "", page: 1 }), { scroll: false });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 id={headingId} tabIndex={-1} className="sr-only">
          {C.list.title}
        </h1>
        <p className="text-muted sm:text-lg">{C.list.subtitle}</p>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <FilterBar active={query.filter} q={query.q} />

        <form role="search" aria-label={C.search.label} onSubmit={submit} className="w-full lg:max-w-md" noValidate>
          <label htmlFor={searchId} className="mb-1.5 block text-sm font-semibold">
            {C.search.label}
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 inset-s-3 my-auto size-5 text-muted" />
              <input
                id={searchId}
                type="search"
                name="q"
                value={draft}
                maxLength={SEARCH_MAX_LENGTH}
                autoComplete="off"
                placeholder={C.search.placeholder}
                aria-describedby={hintId}
                aria-invalid={tooShort || undefined}
                onChange={(event) => onChange(event.target.value)}
                className={cn(
                  "h-11 w-full rounded-control border bg-surface ps-10 pe-10 text-base text-foreground placeholder:text-muted/70",
                  "transition-colors focus-visible:border-secondary focus-visible:outline-2",
                  tooShort ? "border-danger" : "border-border hover:border-secondary/60",
                  // The native clear control of `type=search` is replaced by the visible button below.
                  "[&::-webkit-search-cancel-button]:hidden",
                )}
              />
              {draft !== "" && (
                <button
                  type="button"
                  onClick={clear}
                  aria-label={C.search.clear}
                  className="absolute inset-y-0 inset-e-0 my-auto inline-flex size-11 cursor-pointer items-center justify-center rounded-control text-muted hover:bg-background hover:text-foreground focus-visible:outline-2"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              )}
            </div>
            <Button type="submit" variant="outline" className="min-h-11 shrink-0">
              {C.search.submit}
            </Button>
          </div>
          <p id={hintId} className={cn("mt-1.5 text-sm", tooShort ? "text-danger" : "text-muted")}>
            {tooShort ? C.search.tooShort : C.search.hint}
          </p>
        </form>
      </div>

      {/* Announces the outcome of every load (polite: it never interrupts). */}
      <p role="status" aria-live="polite" className="sr-only">
        {current?.kind === "ready" ? (query.q !== "" ? C.search.resultsFor(current.data.pagination.total) : C.list.summary(current.data.pagination.total)) : ""}
      </p>

      {current === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={C.list.loading} />
        </div>
      )}

      {current?.kind === "error" &&
        (current.failure === "unavailable" && query.q !== "" && !isEmailSearch(query.q) ? (
          <Alert variant="info" title={C.search.unavailableTitle}>
            <p>{C.search.unavailableBody}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ButtonLink href={studentListHref({ filter: query.filter, q: "", page: 1 })} variant="outline" size="sm" className="min-h-11">
                {C.list.showAll}
              </ButtonLink>
              <Button variant="outline" size="sm" className="min-h-11" onClick={() => setReloads((n) => n + 1)}>
                {C.errors.retry}
              </Button>
            </div>
          </Alert>
        ) : (
          <Alert variant="danger" title={C.errors.loadFailed}>
            <p>{current.message}</p>
            {offersStudentRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={() => setReloads((n) => n + 1)}>
                {C.errors.retry}
              </Button>
            )}
          </Alert>
        ))}

      {current?.kind === "ready" && <Results data={current.data} query={query} />}
    </div>
  );
}

function FilterBar({ active, q }: { active: StudentListQuery["filter"]; q: string }) {
  return (
    <nav aria-label={C.list.filterLabel}>
      <ul className="inline-flex max-w-full flex-wrap gap-1 rounded-panel border border-border bg-surface p-1 shadow-soft">
        {STUDENT_FILTERS.map((filter) => {
          const current = filter === active;
          return (
            <li key={filter}>
              <Link
                href={filterHref(filter, q)}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center justify-center rounded-control px-4 text-sm font-bold transition-colors sm:px-5",
                  current ? "bg-primary text-white shadow-soft" : "text-muted hover:bg-background hover:text-foreground",
                )}
              >
                {STUDENT_FILTER_LABELS[filter]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Results({ data, query }: { data: StudentListResponse; query: StudentListQuery }) {
  const { students, pagination } = data;

  if (students.length === 0) {
    const beyond = pagination.total > 0 && query.page > pagination.totalPages;
    const searching = query.q !== "";
    return (
      <Card className="space-y-3 rounded-panel py-10 text-center shadow-soft">
        <p className="text-lg font-bold text-foreground">
          {beyond ? C.list.beyondLastPage : searching ? C.list.noResults : C.list.emptyFiltered[query.filter]}
        </p>
        {!beyond && searching && <p className="text-muted">{C.list.noResultsHint}</p>}
        {!beyond && !searching && query.filter === "all" && <p className="text-muted">{C.list.emptyHint}</p>}
        <div className="flex flex-wrap justify-center gap-2">
          {beyond && (
            <ButtonLink href={studentListHref({ ...query, page: 1 })} variant="outline" size="sm" className="min-h-11">
              {C.list.firstPage}
            </ButtonLink>
          )}
          {!beyond && searching && (
            <ButtonLink href={studentListHref({ ...query, q: "", page: 1 })} variant="outline" size="sm" className="min-h-11">
              {C.list.clearSearch}
            </ButtonLink>
          )}
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Visual copy only: the same sentence is announced once by the status region above. */}
      <p aria-hidden="true" className="text-sm text-muted">
        {query.q !== "" ? C.search.resultsFor(pagination.total) : C.list.summary(pagination.total)}
      </p>
      <StudentsTable students={students} query={query} />
      <StudentsCards students={students} query={query} />
      {pagination.totalPages > 1 && <Pager query={query} totalPages={pagination.totalPages} />}
    </div>
  );
}

function DetailsLink({ student, query }: { student: AdminStudentSummary; query: StudentListQuery }) {
  return (
    <ButtonLink href={studentDetailsHref(student.id, query)} variant="outline" size="sm" className="min-h-11 whitespace-nowrap">
      {C.list.details}
      <span className="sr-only">: {student.fullName}</span>
    </ButtonLink>
  );
}

/**
 * The two teacher counts of a row, labelled so they cannot be confused: teachers with an APPROVED membership, and every
 * teacher the student is linked to through a membership of any status. Both come from the API; neither is derived here.
 */
function TeacherCounts({ student }: { student: AdminStudentSummary }) {
  return (
    <div className="space-y-0.5">
      <p>
        <span className="text-muted">{C.list.currentTeachers}: </span>
        <strong className="tabular-nums">{student.currentTeachersCount}</strong>
      </p>
      <p>
        <span className="text-muted">{C.list.linkedTeachers}: </span>
        <strong className="tabular-nums">{student.teachersCount}</strong>
      </p>
    </div>
  );
}

/** Medium screens and up: a real table. One row per student. */
function StudentsTable({ students, query }: { students: AdminStudentSummary[]; query: StudentListQuery }) {
  const captionId = useId();
  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="relative hidden overflow-x-auto rounded-panel border border-border bg-surface shadow-soft md:block"
    >
      <table className="w-full min-w-[64rem] border-collapse text-start">
        <caption id={captionId} className="sr-only">
          {C.list.tableCaption(STUDENT_FILTER_LABELS[query.filter])}
        </caption>
        <thead className="bg-background/80 text-sm text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.name}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.phone}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.status}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.registeredAt}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.memberships}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.teachers}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.list.actions}</th>
          </tr>
        </thead>
        <tbody>
          {students.map((student) => (
            <tr key={student.id} className="border-t border-border align-middle transition-colors hover:bg-sky-soft/60">
              <th scope="row" className="min-w-56 px-4 py-3.5 text-start font-bold text-foreground">
                <span className="block">{student.fullName}</span>
                <span dir="ltr" className="block text-start text-sm font-normal text-muted [overflow-wrap:anywhere]">{student.email}</span>
              </th>
              <td className="px-4 py-3 whitespace-nowrap">
                {student.phone ? <span dir="ltr">{student.phone}</span> : <span className="text-muted">{C.list.noPhone}</span>}
              </td>
              <td className="px-4 py-3">
                <StudentStatusBadge status={student.status} />
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                <time dateTime={student.createdAt}>{formatDate(student.createdAt)}</time>
              </td>
              <td className="px-4 py-3 text-sm">{membershipSummaryText(nonZeroMemberships(student.membershipsByStatus))}</td>
              <td className="min-w-52 px-4 py-3 text-sm">
                <TeacherCounts student={student} />
              </td>
              <td className="px-4 py-3">
                <DetailsLink student={student} query={query} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Narrow screens: the same information as cards (nothing is dropped). Hidden from the a11y tree on wide screens. */
function StudentsCards({ students, query }: { students: AdminStudentSummary[]; query: StudentListQuery }) {
  return (
    <ul className="space-y-3 md:hidden" aria-label={C.list.tableCaption(STUDENT_FILTER_LABELS[query.filter])}>
      {students.map((student) => (
        <li key={student.id}>
          <Card className="space-y-3 rounded-panel p-4 shadow-soft">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 font-bold text-foreground">{student.fullName}</p>
              <StudentStatusBadge status={student.status} />
            </div>
            <dl className="grid gap-2 text-sm">
              <div>
                <dt className="text-muted">{C.list.name}</dt>
                <dd dir="ltr" className="break-all text-end">{student.email}</dd>
              </div>
              <div>
                <dt className="text-muted">{C.list.phone}</dt>
                <dd>{student.phone ? <span dir="ltr">{student.phone}</span> : C.list.noPhone}</dd>
              </div>
              <div>
                <dt className="text-muted">{C.list.registeredAt}</dt>
                <dd>
                  <time dateTime={student.createdAt}>{formatDate(student.createdAt)}</time>
                </dd>
              </div>
              <div>
                <dt className="text-muted">{C.list.memberships}</dt>
                <dd>{membershipSummaryText(nonZeroMemberships(student.membershipsByStatus))}</dd>
              </div>
              <div>
                <dt className="text-muted">{C.list.teachers}</dt>
                <dd>
                  <TeacherCounts student={student} />
                </dd>
              </div>
            </dl>
            <DetailsLink student={student} query={query} />
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Pager({ query, totalPages }: { query: StudentListQuery; totalPages: number }) {
  const hasPrevious = query.page > 1;
  const hasNext = query.page < totalPages;
  return (
    <nav aria-label={C.pagination.label} className="flex flex-wrap items-center justify-between gap-3">
      {hasPrevious ? (
        <ButtonLink href={studentListHref({ ...query, page: query.page - 1 })} variant="outline" className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {C.pagination.previous}
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          <ChevronRight aria-hidden="true" className="size-5" />
          {C.pagination.previous}
        </Button>
      )}
      <p className="text-sm font-semibold text-muted">{C.pagination.pageOf(query.page, totalPages)}</p>
      {hasNext ? (
        <ButtonLink href={studentListHref({ ...query, page: query.page + 1 })} variant="outline" className="min-h-11">
          {C.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </ButtonLink>
      ) : (
        <Button variant="outline" disabled className="min-h-11">
          {C.pagination.next}
          <ChevronLeft aria-hidden="true" className="size-5" />
        </Button>
      )}
    </nav>
  );
}

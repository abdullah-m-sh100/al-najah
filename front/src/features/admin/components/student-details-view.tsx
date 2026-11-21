"use client";

import { ArrowRight, Lock } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type ReactNode } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";
import { cn } from "@/lib/utils";

import { getStudent, listStudentMemberships } from "../api";
import {
  MEMBERSHIP_FILTERS,
  backToStudentsHref,
  classifyStudentFailure,
  isStudentId,
  nonZeroMemberships,
  offersStudentRetry,
  totalMemberships,
  type MembershipFilter,
  type StudentFailureKind,
} from "../students";
import { MEMBERSHIP_FILTER_LABELS, STUDENT_COPY, STUDENT_STATUS_COPY, membershipSummaryText } from "../students-copy";
import { formatDate, formatDateTime } from "../teachers";
import type { AdminStudentDetails, AdminStudentMembership, StudentMembershipsResponse } from "../types";
import { adminErrorMessage } from "./error-message";
import { MembershipStatusBadge, StudentStatusBadge } from "./status-badge";
import { StudentAuditTimeline } from "./student-audit-timeline";
import { StudentStatusAction, type StatusNotice } from "./student-status-dialogs";

const C = STUDENT_COPY.details;

type Loaded = { key: string } & (
  | { kind: "ready"; student: AdminStudentDetails }
  | { kind: "error"; failure: StudentFailureKind; message: string }
);

type LoadedMemberships = { key: string } & (
  | { kind: "ready"; data: StudentMembershipsResponse }
  | { kind: "error"; failure: StudentFailureKind; message: string }
);

/**
 * `/admin/students/details?id=<id>` — one student (contract 04 §M, 08 §3.2): identity, the teachers, subjects and groups
 * they are linked to, every membership with its status, and (Sprint 4.5 P2) the two status actions in the header and the
 * account history. Nothing is optimistic: after an action the student and the history are read again from the server.
 * Deletion stays deferred (the «delete account» section is a disabled notice that sends nothing). A stale answer is never
 * shown: each answer carries the key of the request that produced it. Must be rendered inside `<Suspense>`.
 */
export function StudentDetailsView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const backHref = backToStudentsHref(search.get("from"));
  const { reportApiError } = useAuth();
  const validId = isStudentId(id);

  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${id}|${reloads}`;

  useEffect(() => {
    if (!validId) return;
    const controller = new AbortController();
    getStudent(id, controller.signal)
      .then(({ student }) => setLoaded({ key: requestKey, kind: "ready", student }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        const failure = isApiError(error) ? classifyStudentFailure(error) : "generic";
        setLoaded({ key: requestKey, kind: "error", failure, message: adminErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, validId, requestKey, reportApiError]);

  // A malformed id never reaches the API: it is simply "not found".
  const current: Loaded | null = validId
    ? loaded?.key === requestKey
      ? loaded
      : null
    : { key: requestKey, kind: "error", failure: "not_found", message: "" };
  // While the student is read again after an action, keep showing the last record (actions disabled) instead of a spinner.
  const shown = current ?? (validId && loaded?.kind === "ready" && loaded.student.id === id ? loaded : null);
  const refreshing = current === null && shown !== null;

  const [notice, setNotice] = useState<StatusNotice | null>(null);
  const [version, setVersion] = useState(0);
  const settled = (next: StatusNotice, reload: boolean) => {
    setNotice(next);
    if (reload) {
      setReloads((n) => n + 1);
      setVersion((n) => n + 1);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <ButtonLink href={backHref} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {C.back}
      </ButtonLink>

      {/* The outcome of a status action, announced politely. */}
      <div aria-live="polite" aria-atomic="true">
        {notice && (
          <Alert variant={notice.variant} role="status">
            {notice.text}
          </Alert>
        )}
      </div>

      {shown === null && (
        <div className="flex justify-center py-16">
          <Spinner size="lg" label={C.loading} />
        </div>
      )}

      {shown?.kind === "error" &&
        (shown.failure === "not_found" ? (
          <Card className="space-y-3 rounded-panel shadow-soft">
            <h1 className="text-xl font-extrabold text-foreground">{C.notFoundTitle}</h1>
            <p className="text-muted">{C.notFoundBody}</p>
            <ButtonLink href={backHref} variant="outline" size="sm" className="min-h-11">
              {C.back}
            </ButtonLink>
          </Card>
        ) : (
          <Alert variant="danger" title={STUDENT_COPY.errors.loadFailed}>
            <p>{shown.message}</p>
            {offersStudentRetry(shown.failure) && (
              <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={() => setReloads((n) => n + 1)}>
                {STUDENT_COPY.errors.retry}
              </Button>
            )}
          </Alert>
        ))}

      {shown?.kind === "ready" && <StudentRecord student={shown.student} busy={refreshing} version={version} onSettled={settled} />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-semibold break-words">{children}</dd>
    </div>
  );
}

function StudentRecord({
  student,
  busy,
  version,
  onSettled,
}: {
  student: AdminStudentDetails;
  busy: boolean;
  version: number;
  onSettled: (notice: StatusNotice, reload: boolean) => void;
}) {
  const { relations, profile } = student;
  const summary = nonZeroMemberships(student.membershipsByStatus);
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none sm:text-[1.75rem]">{student.fullName}</h1>
        <StudentStatusBadge status={student.status} />
        <div className="ms-auto flex flex-wrap gap-3" role="group" aria-label={STUDENT_STATUS_COPY.actionsLabel}>
          <StudentStatusAction student={student} disabled={busy} onSettled={onSettled} />
        </div>
      </header>

      <Card className="space-y-4 rounded-panel shadow-soft">
        <h2 className="text-lg font-extrabold text-foreground">{C.identitySection}</h2>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Field label={C.fullName}>{student.fullName}</Field>
          <Field label={C.email}>
            <span dir="ltr" className="break-all">{student.email}</span>
          </Field>
          <Field label={C.phone}>{student.phone ? <span dir="ltr">{student.phone}</span> : C.noPhone}</Field>
          <Field label={C.status}>
            <StudentStatusBadge status={student.status} />
          </Field>
          <Field label={C.registeredAt}>
            <time dateTime={student.createdAt}>{formatDate(student.createdAt)}</time>
          </Field>
          {student.statusChangedAt && (
            <Field label={C.statusChangedAt}>
              <time dateTime={student.statusChangedAt}>{formatDateTime(student.statusChangedAt)}</time>
            </Field>
          )}
          {profile ? (
            <>
              <Field label={C.ageCategory}>{profile.ageCategory === "adult" ? C.ageAdult : profile.ageCategory}</Field>
              <Field label={C.ageAssurance}>{profile.ageAssurance === "self_declared" ? C.ageSelfDeclared : profile.ageAssurance}</Field>
              <Field label={C.ageDeclaredAt}>
                <time dateTime={profile.ageDeclaredAt}>{formatDate(profile.ageDeclaredAt)}</time>
              </Field>
            </>
          ) : (
            <p className="text-sm text-muted sm:col-span-2">{C.profileMissing}</p>
          )}
        </dl>
      </Card>

      <Card className="space-y-5 rounded-panel shadow-soft">
        <h2 className="text-lg font-extrabold text-foreground">{C.relationsSection}</h2>

        {relations.relationsTruncated && (
          <Alert variant="info" title={C.truncatedTitle}>
            {C.truncatedBody}
          </Alert>
        )}

        <div className="space-y-1">
          <p className="text-sm text-muted">{C.membershipCounts}</p>
          <p className="font-semibold">
            {membershipSummaryText(summary)}
            {totalMemberships(student.membershipsByStatus) > 0 && <span className="sr-only"> ({totalMemberships(student.membershipsByStatus)})</span>}
          </p>
        </div>

        <div className="space-y-2">
          <h3 className="font-bold text-foreground">{C.teachers}</h3>
          <dl aria-label={C.teacherCountsLabel} className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-control border border-border bg-background/60 px-4 py-3">
              <dt className="text-sm text-muted">{STUDENT_COPY.list.currentTeachers}</dt>
              <dd className="text-2xl font-extrabold tabular-nums">{student.currentTeachersCount}</dd>
            </div>
            <div className="rounded-control border border-border bg-background/60 px-4 py-3">
              <dt className="text-sm text-muted">{STUDENT_COPY.list.linkedTeachers}</dt>
              <dd className="text-2xl font-extrabold tabular-nums">{student.teachersCount}</dd>
              <dd className="text-xs text-muted">{STUDENT_COPY.list.linkedTeachersHint}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted">{C.teachersHint}</p>
          {relations.teachers.length === 0 ? (
            <p className="text-muted">{C.noTeachers}</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {relations.teachers.map((teacher) => (
                <li key={teacher.id} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-background/60 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-bold">{teacher.fullName ?? C.teacherUnavailable}</p>
                    <p className="text-sm text-muted">{C.groupsOfTeacher(teacher.groupsCount)}</p>
                  </div>
                  {teacher.fullName !== null && (
                    <Link
                      href={`/admin/teachers/details?id=${encodeURIComponent(teacher.id)}`}
                      className="inline-flex min-h-11 items-center rounded-control px-2 text-sm font-bold text-primary underline underline-offset-4 hover:text-secondary"
                    >
                      {C.viewTeacher}
                      <span className="sr-only">: {teacher.fullName}</span>
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="font-bold text-foreground">{C.subjects}</h3>
          {relations.subjects.length === 0 ? (
            <p className="text-muted">{C.noSubjects}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {relations.subjects.map((subject) => (
                <li key={subject.id} className="rounded-full bg-light-blue px-3 py-0.5 text-sm text-primary">
                  {subject.name}
                </li>
              ))}
            </ul>
          )}
          {relations.unclassifiedGroupsCount > 0 && (
            <p className="text-sm">
              <span className="font-semibold">{C.unclassifiedGroups}: </span>
              {relations.unclassifiedGroupsCount}
              <span className="block text-muted">{C.unclassifiedHint}</span>
            </p>
          )}
        </div>
      </Card>

      <MembershipsSection studentId={student.id} total={totalMemberships(student.membershipsByStatus)} />

      <StudentAuditTimeline key={version} studentId={student.id} version={version} />

      <Card className="space-y-3 rounded-panel shadow-soft" aria-labelledby="student-delete-heading">
        <h2 id="student-delete-heading" className="text-lg font-extrabold text-foreground">{C.deleteSection}</h2>
        <p className="text-muted">{C.deleteNote}</p>
        {/* Deferred by decision (D12): disabled, sends nothing, offers no dialog. */}
        <Button variant="outline" disabled aria-disabled="true" className="min-h-11 border-danger/30 text-danger">
          <Lock aria-hidden="true" className="size-4" />
          {C.deleteButton}
        </Button>
        <p className="text-sm font-semibold text-muted">{C.deleteDisabled}</p>
      </Card>
    </div>
  );
}

function MembershipsSection({ studentId, total }: { studentId: string; total: number }) {
  const { reportApiError } = useAuth();
  const [filter, setFilter] = useState<MembershipFilter>("all");
  const [page, setPage] = useState(1);
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<LoadedMemberships | null>(null);
  const requestKey = `${studentId}|${filter}|${page}|${reloads}`;
  const headingId = useId();

  useEffect(() => {
    const controller = new AbortController();
    listStudentMemberships(studentId, filter, page, controller.signal)
      .then((data) => setLoaded({ key: requestKey, kind: "ready", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (reportApiError(error)) return;
        const failure = isApiError(error) ? classifyStudentFailure(error) : "generic";
        setLoaded({ key: requestKey, kind: "error", failure, message: adminErrorMessage(error) });
      });
    return () => controller.abort();
  }, [studentId, filter, page, requestKey, reportApiError]);

  const current = loaded?.key === requestKey ? loaded : null;

  return (
    <Card className="space-y-4 rounded-panel shadow-soft" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-extrabold text-foreground">{C.membershipsSection}</h2>

      {total === 0 ? (
        <p className="text-muted">{C.noMembershipsAtAll}</p>
      ) : (
        <>
          <div role="group" aria-label={C.membershipsFilterLabel} className="flex flex-wrap gap-1 rounded-panel border border-border bg-background/60 p-1">
            {MEMBERSHIP_FILTERS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === filter}
                onClick={() => {
                  setFilter(option);
                  setPage(1);
                }}
                className={cn(
                  "min-h-11 cursor-pointer rounded-control px-4 text-sm font-bold transition-colors focus-visible:outline-2",
                  option === filter ? "bg-primary text-white shadow-soft" : "text-muted hover:bg-surface hover:text-foreground",
                )}
              >
                {MEMBERSHIP_FILTER_LABELS[option]}
              </button>
            ))}
          </div>

          <div aria-live="polite">
            {current === null && (
              <div className="flex justify-center py-8">
                <Spinner label={C.membershipsLoading} />
              </div>
            )}
            {current?.kind === "error" && (
              <Alert variant="danger" title={STUDENT_COPY.errors.loadFailed}>
                <p>{current.message}</p>
                {offersStudentRetry(current.failure) && (
                  <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={() => setReloads((n) => n + 1)}>
                    {STUDENT_COPY.errors.retry}
                  </Button>
                )}
              </Alert>
            )}
            {current?.kind === "ready" && current.data.memberships.length === 0 && <p className="text-muted">{C.noMembershipsFilter}</p>}
          </div>

          {current?.kind === "ready" && current.data.memberships.length > 0 && (
            <>
              <MembershipsTable rows={current.data.memberships} />
              <MembershipsCards rows={current.data.memberships} />
              {current.data.pagination.totalPages > 1 && (
                <nav aria-label={STUDENT_COPY.pagination.label} className="flex flex-wrap items-center justify-between gap-3">
                  <Button variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
                    {STUDENT_COPY.pagination.previous}
                  </Button>
                  <p className="text-sm font-semibold text-muted">{STUDENT_COPY.pagination.pageOf(page, current.data.pagination.totalPages)}</p>
                  <Button variant="outline" className="min-h-11" disabled={page >= current.data.pagination.totalPages} onClick={() => setPage((n) => n + 1)}>
                    {STUDENT_COPY.pagination.next}
                  </Button>
                </nav>
              )}
            </>
          )}
        </>
      )}
    </Card>
  );
}

function removedNote(row: AdminStudentMembership): string | null {
  if (row.membership.status !== "removed") return null;
  return row.membership.removedBy === "teacher" ? C.removedByTeacher : row.membership.removedBy === "student" ? C.removedByStudent : null;
}

function SubjectCell({ row }: { row: AdminStudentMembership }) {
  return row.subject ? <>{row.subject.name}</> : <span className="text-muted">{C.unclassified}</span>;
}

function TeacherCell({ row }: { row: AdminStudentMembership }) {
  return row.teacher.fullName === null ? <span className="text-muted">{C.teacherUnavailable}</span> : <>{row.teacher.fullName}</>;
}

function MembershipsTable({ rows }: { rows: AdminStudentMembership[] }) {
  const captionId = useId();
  return (
    <div
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      className="relative hidden overflow-x-auto rounded-panel border border-border bg-surface md:block"
    >
      <table className="w-full min-w-[44rem] border-collapse text-start">
        <caption id={captionId} className="sr-only">{C.membershipsCaption}</caption>
        <thead className="bg-background/80 text-sm text-muted">
          <tr>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.group}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.teacher}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.subject}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.membershipStatus}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.requestedAt}</th>
            <th scope="col" className="px-4 py-3 text-start font-semibold">{C.changedAt}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.membership.id} className="border-t border-border align-middle">
              <th scope="row" className="px-4 py-3 text-start font-bold">{row.group.name ?? <span className="font-normal text-muted">{C.groupUnavailable}</span>}</th>
              <td className="px-4 py-3"><TeacherCell row={row} /></td>
              <td className="px-4 py-3"><SubjectCell row={row} /></td>
              <td className="px-4 py-3">
                <MembershipStatusBadge status={row.membership.status} />
                {removedNote(row) && <span className="mt-1 block text-xs text-muted">{removedNote(row)}</span>}
              </td>
              <td className="px-4 py-3 whitespace-nowrap"><time dateTime={row.membership.requestedAt}>{formatDate(row.membership.requestedAt)}</time></td>
              <td className="px-4 py-3 whitespace-nowrap"><time dateTime={row.membership.statusChangedAt}>{formatDate(row.membership.statusChangedAt)}</time></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MembershipsCards({ rows }: { rows: AdminStudentMembership[] }) {
  return (
    <ul className="space-y-3 md:hidden" aria-label={C.membershipsCaption}>
      {rows.map((row) => (
        <li key={row.membership.id} className="space-y-2 rounded-control border border-border bg-background/60 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <p className="min-w-0 font-bold">{row.group.name ?? <span className="font-normal text-muted">{C.groupUnavailable}</span>}</p>
            <MembershipStatusBadge status={row.membership.status} />
          </div>
          <dl className="grid gap-1.5 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">{C.teacher}</dt><dd><TeacherCell row={row} /></dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">{C.subject}</dt><dd><SubjectCell row={row} /></dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">{C.requestedAt}</dt><dd><time dateTime={row.membership.requestedAt}>{formatDate(row.membership.requestedAt)}</time></dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">{C.changedAt}</dt><dd><time dateTime={row.membership.statusChangedAt}>{formatDate(row.membership.statusChangedAt)}</time></dd></div>
          </dl>
          {removedNote(row) && <p className="text-xs text-muted">{removedNote(row)}</p>}
        </li>
      ))}
    </ul>
  );
}

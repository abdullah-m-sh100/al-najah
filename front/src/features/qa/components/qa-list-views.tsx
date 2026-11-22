"use client";

import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Lock, MessageCircleQuestion } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Badge, Button, ButtonLink, Input, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { GROUP_ROUTES } from "@/features/groups/groups";
import { listGroupMemberships } from "@/features/memberships/api";
import { LoadError, NotFoundCard, quizErrorMessage } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { listStudentThreads, listTeacherThreads, startStudentThread, startTeacherThread } from "../api";
import { QA_COPY } from "../copy";
import { bodyLength, checkNewThread, classifyQaFailure, formatQaDateTime, isQaId, QA_LIMITS, studentQaThreadHref, teacherQaThreadHref, type QaFieldCode } from "../qa";
import type { QaThreadSummary, StudentChoice, ThreadListResponse } from "../types";

const C = QA_COPY.common;
const F = QA_COPY.form;

type Notice = { tone: "success" | "info" | "danger"; text: string };

/** One row per thread: a deleted one is a tombstone (no title, no count). */
function ThreadList({ threads, hrefOf, label, nameOf }: { threads: QaThreadSummary[]; hrefOf: (id: string) => string; label: string; nameOf: (t: QaThreadSummary) => string }) {
  return (
    <ul aria-label={label} className="space-y-3">
      {threads.map((t) => (
        <li key={t.id}>
          <Link href={hrefOf(t.id)} aria-label={nameOf(t)} className="group flex flex-col gap-2 rounded-panel border border-border bg-surface p-4 shadow-soft transition-colors hover:border-secondary/40 hover:bg-sky-soft/50 sm:p-5">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-lg font-extrabold break-words text-foreground">
                <MessageCircleQuestion aria-hidden="true" className="size-5 shrink-0 text-primary" />
                {t.deleted ? C.deletedThread : t.title}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {t.deleted ? <Badge variant="danger" className="whitespace-nowrap">{C.deletedThreadBy[t.deletedBy === t.createdBy ? "author" : "moderator"]}</Badge> : <Badge variant="info" className="whitespace-nowrap">{C.startedBy[t.createdBy]}</Badge>}
              </span>
            </span>
            {t.student && <span className="text-sm text-muted">{t.student.fullName}</span>}
            <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-subtle">
              <span>
                {!t.deleted && `${C.messages(t.postCount)} · `}
                {C.lastActivity}: <time dateTime={t.lastPostAt}>{formatQaDateTime(t.lastPostAt)}</time>
              </span>
              <span className="inline-flex items-center gap-1 font-semibold text-primary">
                {QA_COPY.student.open}
                <ArrowLeft aria-hidden="true" className="size-4" />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Pager({ data, page, setPage }: { data: ThreadListResponse; page: number; setPage: (updater: (p: number) => number) => void }) {
  if (data.pagination.totalPages <= 1) return null;
  return (
    <nav aria-label={C.pagination} className="flex flex-wrap items-center justify-between gap-3">
      <Button variant="outline" size="sm" className="min-h-11" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
        <ChevronRight aria-hidden="true" className="size-4" />
        {C.previous}
      </Button>
      <span className="text-sm text-muted">{C.pageOf(page, data.pagination.totalPages)}</span>
      <Button variant="outline" size="sm" className="min-h-11" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
        {C.next}
        <ChevronLeft aria-hidden="true" className="size-4" />
      </Button>
    </nav>
  );
}

type FormErrors = Partial<Record<"title" | "body" | "student", string>>;

/**
 * The "new thread" form (a student's question or a teacher's thread for one student). One request per submit, never retried
 * automatically: a retry could duplicate the message, so an unknown outcome is told and the list is read again by the user.
 */
function NewThreadForm({
  heading,
  hint,
  submitLabel,
  submittingLabel,
  chooser,
  onSend,
}: {
  heading: string;
  hint: string;
  submitLabel: string;
  submittingLabel: string;
  chooser?: { students: StudentChoice[]; state: "loading" | "ready" | "failed"; hasMore: boolean; onMore: () => void };
  onSend: (title: string, body: string, membershipId: string | null) => Promise<void>;
}) {
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [errors, setErrors] = useState<FormErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkNewThread(title, body);
    const next: FormErrors = {};
    if (!check.ok) {
      if (check.errors.title) next.title = F.errors.title[check.errors.title as QaFieldCode];
      if (check.errors.body) next.body = F.errors.body[check.errors.body as QaFieldCode];
    }
    if (chooser && membershipId === "") next.student = QA_COPY.teacher.studentRequired;
    if (Object.keys(next).length > 0 || !check.ok) {
      setErrors(next);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    inFlight.current = true;
    setSending(true);
    try {
      await onSend(check.title, check.body, chooser ? membershipId : null);
      setTitle("");
      setBody("");
      setMembershipId("");
    } catch (error) {
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyQaFailure(error) : "generic";
      setBanner(kind === "network" || kind === "generic" ? F.ambiguous : kind === "rate_limited" ? F.rateLimited : kind === "workspace" ? F.workspace : quizErrorMessage(error));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4 rounded-panel border border-border bg-surface p-5 shadow-soft" aria-labelledby="new-thread">
      <div>
        <h2 id="new-thread" className="flex items-center gap-2 text-lg font-extrabold text-foreground">
          <Lock aria-hidden="true" className="size-4 text-primary" />
          {heading}
        </h2>
        <p className="mt-1 text-sm leading-7 text-muted">{hint}</p>
      </div>
      <div aria-live="polite">{banner && <Alert variant="danger">{banner}</Alert>}</div>
      {chooser && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="qa-student" className="text-sm font-semibold">
            {QA_COPY.teacher.student}
          </label>
          <select
            id="qa-student"
            name="membershipId"
            value={membershipId}
            disabled={sending || chooser.state !== "ready"}
            aria-invalid={errors.student ? true : undefined}
            aria-describedby={errors.student ? "qa-student-error" : undefined}
            onChange={(e) => {
              setMembershipId(e.target.value);
              setErrors((c) => ({ ...c, student: undefined }));
            }}
            className={`h-11 w-full rounded-control border bg-surface px-3 text-base text-foreground focus-visible:outline-2 ${errors.student ? "border-danger" : "border-border"}`}
          >
            <option value="">{chooser.state === "loading" ? QA_COPY.teacher.studentsLoading : chooser.state === "failed" ? QA_COPY.teacher.studentsFailed : chooser.students.length === 0 ? QA_COPY.teacher.noStudents : QA_COPY.teacher.chooseStudent}</option>
            {chooser.students.map((s) => (
              <option key={s.membershipId} value={s.membershipId}>
                {s.fullName}
              </option>
            ))}
          </select>
          {errors.student && (
            <p id="qa-student-error" className="text-sm text-danger">
              {errors.student}
            </p>
          )}
          {chooser.hasMore && (
            <Button variant="ghost" size="sm" className="min-h-11 self-start" onClick={chooser.onMore}>
              {QA_COPY.teacher.moreStudents}
            </Button>
          )}
        </div>
      )}
      <Input label={F.title} name="title" placeholder={F.titlePlaceholder} hint={F.titleHint} value={title} maxLength={QA_LIMITS.title.max + 40} readOnly={sending} onChange={(e) => {
          setTitle(e.target.value);
          setErrors((c) => ({ ...c, title: undefined }));
        }} {...(errors.title ? { error: errors.title } : {})} />
      <Textarea
        label={F.body}
        name="body"
        rows={5}
        placeholder={F.bodyPlaceholder}
        hint={F.bodyHint}
        counter={F.counter(bodyLength(body), QA_LIMITS.body.max)}
        value={body}
        readOnly={sending}
        onChange={(e) => {
          setBody(e.target.value);
          setErrors((c) => ({ ...c, body: undefined }));
        }}
        {...(errors.body ? { error: errors.body } : {})}
      />
      <Button type="submit" loading={sending} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
        {sending ? submittingLabel : submitLabel}
      </Button>
    </form>
  );
}

/** `/student/groups/qa?id=<groupId>` — «اسأل المعلم»: the student's OWN threads and the new-question form. */
export function StudentQaView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isQaId(groupId);
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<Notice | null>(null);
  const { current, reload } = useLoad(valid, `${groupId}|${page}`, (signal) => listStudentThreads(groupId, page, signal));
  const S = QA_COPY.student;

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <NotFoundCard title={S.notFoundTitle} body={S.notFoundBody}>
        <ButtonLink href="/student" variant="outline" size="sm" className="min-h-11">
          {S.back}
        </ButtonLink>
      </NotFoundCard>
    );
  }
  const data = current?.kind === "ready" ? current.data : null;

  return (
    <div className="space-y-6">
      <ButtonLink href="/student" variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {S.back}
      </ButtonLink>
      <header className="rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none sm:text-[1.75rem]">{S.title}</h1>
        {data && <p className="mt-2 leading-8 text-muted">{S.subtitle(data.group.name)}</p>}
        <p className="mt-1 text-sm text-subtle">{QA_COPY.privacy.student}</p>
      </header>
      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>

      {valid && (
        <NewThreadForm
          heading={S.newTitle}
          hint={QA_COPY.privacy.student}
          submitLabel={F.send}
          submittingLabel={F.sending}
          onSend={async (title, body) => {
            await startStudentThread(groupId, title, body);
            setNotice({ tone: "success", text: F.sent });
            setPage(1);
            reload();
          }}
        />
      )}

      {current === null && (
        <div className="flex justify-center py-12">
          <Spinner size="lg" label={S.loading} />
        </div>
      )}
      {current?.kind === "error" && <LoadError title={S.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />}
      {data && data.pagination.total === 0 && (
        <section className="rounded-panel border border-dashed border-border bg-surface p-6 text-center">
          <p className="font-bold text-foreground">{S.empty}</p>
          <p className="mt-1 text-muted">{S.emptyHint}</p>
        </section>
      )}
      {data && data.threads.length > 0 && <ThreadList threads={data.threads} hrefOf={studentQaThreadHref} label={S.listLabel} nameOf={(t) => S.openLabel(t.deleted ? C.deletedThread : (t.title ?? ""))} />}
      {data && <Pager data={data} page={page} setPage={setPage} />}
    </div>
  );
}

/** The approved students of a group, one page at a time, as `{ membershipId, fullName }` (teacher DTOs carry no user id). */
function useApprovedStudents(groupId: string, enabled: boolean) {
  const [students, setStudents] = useState<StudentChoice[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    listGroupMemberships(groupId, "approved", page, controller.signal)
      .then((res) => {
        setStudents((current) => [...current, ...res.memberships.map((m) => ({ membershipId: m.id, fullName: m.student.fullName }))]);
        setTotalPages(res.pagination.totalPages);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !(error instanceof DOMException)) setState("failed");
      });
    return () => controller.abort();
  }, [groupId, enabled, page]);
  return { students, state, hasMore: page < totalPages, more: () => setPage((p) => p + 1) };
}

/** `/teacher/groups/qa?id=<groupId>` — «أسئلة الطلاب»: the inbox of ONE own group and the thread-for-a-student form. */
export function TeacherQaView() {
  const groupId = useSearchParams().get("id") ?? "";
  const valid = isQaId(groupId);
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<Notice | null>(null);
  const { current, reload } = useLoad(valid, `${groupId}|${page}`, (signal) => listTeacherThreads(groupId, page, signal));
  const picker = useApprovedStudents(groupId, valid);
  const T = QA_COPY.teacher;

  if (current?.kind === "error" && current.failure === "not_found") {
    return (
      <NotFoundCard title={T.notFoundTitle} body={T.notFoundBody}>
        <ButtonLink href={GROUP_ROUTES.list} variant="outline" size="sm" className="min-h-11">
          {T.backToGroup}
        </ButtonLink>
      </NotFoundCard>
    );
  }
  const data = current?.kind === "ready" ? current.data : null;

  return (
    <div className="space-y-6">
      <ButtonLink href={`${GROUP_ROUTES.details}?id=${encodeURIComponent(groupId)}`} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {T.backToGroup}
      </ButtonLink>
      <header className="rounded-panel border border-border bg-gradient-soft p-6 shadow-soft">
        <h1 tabIndex={-1} className="text-2xl font-extrabold text-foreground outline-none sm:text-[1.75rem]">{T.title}</h1>
        {data && <p className="mt-2 leading-8 text-muted">{T.subtitle(data.group.name)}</p>}
        <p className="mt-1 text-sm text-subtle">{QA_COPY.privacy.teacher}</p>
      </header>
      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>

      {valid && (
        <NewThreadForm
          heading={T.newTitle}
          hint={T.newHint}
          submitLabel={F.start}
          submittingLabel={F.starting}
          chooser={{ students: picker.students, state: picker.state, hasMore: picker.hasMore, onMore: picker.more }}
          onSend={async (title, body, membershipId) => {
            await startTeacherThread(groupId, membershipId ?? "", title, body);
            setNotice({ tone: "success", text: F.started });
            setPage(1);
            reload();
          }}
        />
      )}

      {current === null && (
        <div className="flex justify-center py-12">
          <Spinner size="lg" label={T.loading} />
        </div>
      )}
      {current?.kind === "error" && <LoadError title={T.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />}
      {data && data.pagination.total === 0 && (
        <section className="rounded-panel border border-dashed border-border bg-surface p-6 text-center">
          <p className="font-bold text-foreground">{T.empty}</p>
          <p className="mt-1 text-muted">{T.emptyHint}</p>
        </section>
      )}
      {data && data.threads.length > 0 && <ThreadList threads={data.threads} hrefOf={teacherQaThreadHref} label={T.listLabel} nameOf={(t) => T.openLabel(t.student?.fullName ?? "", t.deleted ? C.deletedThread : (t.title ?? ""))} />}
      {data && <Pager data={data} page={page} setPage={setPage} />}
    </div>
  );
}

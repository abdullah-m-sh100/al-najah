"use client";

import { ArrowRight, Lock } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { Alert, ButtonLink, Spinner } from "@/components/ui";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";

import { getStudentThread, getTeacherThread, studentDeletePost, studentDeleteThread, studentEditPost, studentReply, teacherDeletePost, teacherDeleteThread, teacherEditPost, teacherReply } from "../api";
import { QA_COPY } from "../copy";
import { formatQaDateTime, isQaId, studentGroupQaHref, teacherQaHref } from "../qa";
import type { ThreadViewResponse } from "../types";
import { ThreadPanel, type Notice, type ThreadApi } from "./thread-panel";

const C = QA_COPY.common;
const T = QA_COPY.thread;

const STUDENT_API: ThreadApi = { reply: studentReply, edit: studentEditPost, deletePost: studentDeletePost, deleteThread: studentDeleteThread };
const TEACHER_API: ThreadApi = { reply: teacherReply, edit: teacherEditPost, deletePost: teacherDeletePost, deleteThread: teacherDeleteThread };

/** The head of a thread page: the title (or the tombstone), who started it, and the privacy statement. */
function ThreadHeader({ data, side }: { data: ThreadViewResponse; side: "student" | "teacher" }) {
  const { thread } = data;
  return (
    <header className="space-y-2 rounded-panel border border-border bg-gradient-soft p-5 shadow-soft sm:p-6">
      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-subtle">
        <Lock aria-hidden="true" className="size-4" />
        {data.group.name}
        {thread.student && <span>· {thread.student.fullName}</span>}
      </p>
      <h1 tabIndex={-1} className="text-xl font-extrabold break-words text-foreground outline-none sm:text-2xl">
        {thread.deleted ? C.deletedThread : thread.title}
      </h1>
      <p className="text-sm text-muted">
        {C.startedBy[thread.createdBy]} · {C.messages(thread.postCount)} · {C.lastActivity}: <time dateTime={thread.lastPostAt}>{formatQaDateTime(thread.lastPostAt)}</time>
      </p>
      <p className="text-sm text-subtle">{QA_COPY.privacy[side]}</p>
    </header>
  );
}

/** One thread page for one side. The id is in the query; a thread that is not the viewer's is the server's 404. */
function ThreadView({ side }: { side: "student" | "teacher" }) {
  const id = useSearchParams().get("id") ?? "";
  const valid = isQaId(id);
  const [page, setPage] = useState(1);
  // The notice lives here: every change reads the thread again, which rebuilds the panel below and would erase one kept in it.
  const [notice, setNotice] = useState<Notice | null>(null);
  const { current, reload } = useLoad(valid, `${id}|${page}`, (signal) => (side === "student" ? getStudentThread(id, page, signal) : getTeacherThread(id, page, signal)));

  if (current === null) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={T.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={C.notFoundTitle} body={C.notFoundBody}>
        <ButtonLink href={side === "student" ? "/student" : "/teacher/groups"} variant="outline" size="sm" className="min-h-11">
          {side === "student" ? QA_COPY.student.back : QA_COPY.teacher.backToGroup}
        </ButtonLink>
      </NotFoundCard>
    ) : (
      <LoadError title={T.loadFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }
  const data = current.data;
  const back = side === "student" ? studentGroupQaHref(data.group.id) : teacherQaHref(data.group.id);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <ButtonLink href={back} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {T.backToList}
      </ButtonLink>
      <ThreadHeader data={data} side={side} />
      <div aria-live="polite" role="status">{notice && <Alert variant={notice.tone}>{notice.text}</Alert>}</div>
      <ThreadPanel side={side} data={data} api={side === "student" ? STUDENT_API : TEACHER_API} onNotice={setNotice} onReload={reload} />
      {data.pagination.totalPages > 1 && (
        <nav aria-label={C.pagination} className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-primary/30 px-4 font-semibold text-primary disabled:opacity-60" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {C.previous}
          </button>
          <span className="text-sm text-muted">{C.pageOf(page, data.pagination.totalPages)}</span>
          <button type="button" className="inline-flex min-h-11 cursor-pointer items-center rounded-control border border-primary/30 px-4 font-semibold text-primary disabled:opacity-60" disabled={page >= data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>
            {C.next}
          </button>
        </nav>
      )}
    </div>
  );
}

/** `/student/qa/thread?id=<threadId>` — the student's own private thread. Must be inside `<Suspense>`. */
export const StudentQaThreadView = () => <ThreadView side="student" />;

/** `/teacher/groups/qa/thread?id=<threadId>` — a thread of one of the teacher's own groups. Must be inside `<Suspense>`. */
export const TeacherQaThreadView = () => <ThreadView side="teacher" />;

"use client";

import { ArrowLeft, ArrowRight, Download, ExternalLink, FileText } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { Alert, Button, ButtonLink, Card, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { fileUrl, getStudentLesson } from "../api";
import { classifyContentFailure, formatBytes, isContentId, offersReadRetry, studentGroupContentHref, studentLessonHref, type ContentFailureKind } from "../content";
import { CONTENT_COPY } from "../copy";
import type { StudentLesson } from "../types";
import { contentErrorMessage, VideoEmbed } from "./content-ui";

const S = CONTENT_COPY.student;
const A = CONTENT_COPY.attachments;
type Loaded = { key: string } & ({ kind: "ready"; lesson: StudentLesson } | { kind: "error"; failure: ContentFailureKind; message: string });

/**
 * `/student/lessons/view?id=<lessonId>` — one published lesson of an approved group: description, videos (server-built
 * embeds), PDFs (opened or downloaded through the authorised endpoint, re-checked by the server on every request), and
 * previous / next published lesson. No progress, scores or certificates (not in Sprint 4).
 */
export function StudentLessonView() {
  const id = useSearchParams().get("id") ?? "";
  const valid = isContentId(id);
  const { reportApiError } = useAuth();
  const [reloads, setReloads] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const requestKey = `${id}|${reloads}`;

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    getStudentLesson(id, controller.signal)
      .then(({ lesson }) => setLoaded({ key: requestKey, kind: "ready", lesson }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setLoaded({ key: requestKey, kind: "error", failure: isApiError(error) ? classifyContentFailure(error) : "generic", message: contentErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, valid, requestKey, reportApiError]);

  const current = valid ? (loaded?.key === requestKey ? loaded : null) : ({ key: "", kind: "error", failure: "not_found", message: "" } as Loaded);

  if (current === null) {
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" label={S.lessonLoading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        {current.failure === "not_found" ? (
          <Card className="space-y-3">
            <h1 tabIndex={-1} className="text-xl font-bold text-foreground outline-none">{S.lessonNotFoundTitle}</h1>
            <p className="leading-8 text-muted">{S.lessonNotFoundBody}</p>
            <ButtonLink href="/student" variant="outline" size="sm" className="min-h-11">
              {S.back}
            </ButtonLink>
          </Card>
        ) : (
          <Alert variant="danger" title={S.loadFailed}>
            <p>{current.message}</p>
            {offersReadRetry(current.failure) && (
              <Button variant="outline" size="sm" className="mt-3" onClick={() => setReloads((n) => n + 1)}>
                {S.retry}
              </Button>
            )}
          </Alert>
        )}
      </div>
    );
  }

  const { lesson } = current;
  const videos = lesson.attachments.filter((a) => a.kind === "video_link" && a.video);
  const pdfs = lesson.attachments.filter((a) => a.kind === "pdf" && a.pdf);
  return (
    <article className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <ButtonLink href={studentGroupContentHref(lesson.group.id)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {S.backToGroup}
      </ButtonLink>
      <header className="space-y-2">
        <p className="text-sm font-semibold break-words text-subtle">{lesson.group.name}</p>
        <h1 tabIndex={-1} className="text-2xl leading-snug font-extrabold break-words text-foreground outline-none sm:text-3xl">{lesson.title}</h1>
        {lesson.description && <p className="max-w-prose whitespace-pre-line break-words text-lg leading-9 text-muted">{lesson.description}</p>}
      </header>

      {lesson.attachments.length === 0 && (
        <Card>
          <p className="text-muted">{S.noAttachments}</p>
        </Card>
      )}

      {videos.length > 0 && (
        <section aria-labelledby="lesson-videos" className="space-y-4">
          <h2 id="lesson-videos" className="text-xl font-extrabold text-foreground">{S.videos}</h2>
          {videos.map((v) => (
            <figure key={v.id} className="space-y-2">
              <VideoEmbed src={v.video?.embedUrl ?? ""} title={v.title} />
              <figcaption className="font-semibold break-words text-foreground">{v.title}</figcaption>
            </figure>
          ))}
        </section>
      )}

      {pdfs.length > 0 && (
        <section aria-labelledby="lesson-files" className="space-y-3">
          <h2 id="lesson-files" className="text-xl font-extrabold text-foreground">{S.files}</h2>
          <ul className="space-y-3">
            {pdfs.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 rounded-panel border border-border bg-surface p-4 shadow-soft sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span aria-hidden="true" className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-sky-soft text-primary">
                    <FileText className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold break-words text-foreground">{p.title}</p>
                    <p className="text-sm text-subtle">{p.pdf ? formatBytes(p.pdf.sizeBytes) : ""}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={fileUrl("student", p.id, false)} target="_blank" rel="noopener noreferrer" aria-label={A.openLabel(p.title)} className="inline-flex min-h-11 items-center gap-2 rounded-control bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover">
                    <ExternalLink aria-hidden="true" className="size-4" />
                    {A.open}
                  </a>
                  <a href={fileUrl("student", p.id, true)} aria-label={A.downloadLabel(p.title)} className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-4 text-sm font-semibold text-primary hover:bg-sky-soft">
                    <Download aria-hidden="true" className="size-4" />
                    {A.download}
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <nav aria-label={S.lessonNav} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
        {lesson.navigation.previousId ? (
          <ButtonLink href={studentLessonHref(lesson.navigation.previousId)} variant="outline" size="sm" className="min-h-11">
            <ArrowRight aria-hidden="true" className="size-4" />
            {S.previousLesson}
          </ButtonLink>
        ) : (
          <span />
        )}
        {lesson.navigation.nextId && (
          <ButtonLink href={studentLessonHref(lesson.navigation.nextId)} variant="outline" size="sm" className="min-h-11">
            {S.nextLesson}
            <ArrowLeft aria-hidden="true" className="size-4" />
          </ButtonLink>
        )}
      </nav>
    </article>
  );
}

"use client";

import { ArrowRight, Download, ExternalLink, FileText, Trash2, Upload, Video } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { Alert, Button, ButtonLink, Card, Input, Spinner, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { isApiError } from "@/lib/api-client";

import { addVideo, deleteAttachment, deleteLesson, fileUrl, getTeacherLesson, publishLesson, unpublishLesson, updateLesson, uploadPdf } from "../api";
import {
  checkAttachmentTitle,
  checkLessonForm,
  checkPdfFile,
  classifyContentFailure,
  conflictRevision,
  CONTENT_LIMITS,
  descriptionLength,
  formatBytes,
  hasPdfSignature,
  isContentId,
  offersReadRetry,
  progressPercent,
  teacherLessonsHref,
  videoProviderOf,
  type ContentFailureKind,
  type ContentFieldCode,
} from "../content";
import { CONTENT_COPY } from "../copy";
import type { Attachment, TeacherLesson } from "../types";
import { contentErrorMessage, LessonStatusBadge, VideoEmbed } from "./content-ui";

const E = CONTENT_COPY.editor;
const F = CONTENT_COPY.form;
const A = CONTENT_COPY.attachments;

type Loaded = { kind: "loading" } | { kind: "ready"; lesson: TeacherLesson; group: { id: string; name: string } } | { kind: "error"; failure: ContentFailureKind; message: string };
type Notice = { tone: "success" | "info" | "danger"; text: string } | null;

/**
 * `/teacher/groups/lessons/edit?id=<lessonId>` — one own lesson: details (revision-checked), publication, attachments.
 * A stale save never overwrites silently: the typed text stays in the fields and the teacher chooses. Must be rendered
 * inside `<Suspense>`.
 */
export function LessonEditorView() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const valid = isContentId(id);
  const [justCreated] = useState(() => search.get("created") === "1");
  const { reportApiError } = useAuth();
  const [state, setState] = useState<Loaded>({ kind: "loading" });
  const [reloads, setReloads] = useState(0);
  const [notice, setNotice] = useState<Notice>(justCreated ? { tone: "success", text: E.created } : null);

  useEffect(() => {
    if (!justCreated) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("created");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}`);
  }, [justCreated]);

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    getTeacherLesson(id, controller.signal)
      .then((data) => setState({ kind: "ready", lesson: data.lesson, group: data.group }))
      .catch((error: unknown) => {
        if (controller.signal.aborted || reportApiError(error)) return;
        setState({ kind: "error", failure: isApiError(error) ? classifyContentFailure(error) : "generic", message: contentErrorMessage(error) });
      });
    return () => controller.abort();
  }, [id, valid, reloads, reportApiError]);

  const reload = () => setReloads((n) => n + 1);
  const replaceLesson = (lesson: TeacherLesson) => setState((s) => (s.kind === "ready" ? { ...s, lesson } : s));

  if (!valid || (state.kind === "error" && state.failure === "not_found")) {
    return (
      <Card className="mx-auto max-w-3xl space-y-3">
        <h1 tabIndex={-1} className="text-xl font-bold text-foreground outline-none">{E.notFoundTitle}</h1>
        <p className="text-muted">{E.notFoundBody}</p>
      </Card>
    );
  }
  if (state.kind === "loading") {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" label={E.loading} />
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <Alert variant="danger" title={E.notFoundTitle}>
        <p>{state.message}</p>
        {offersReadRetry(state.failure) && (
          <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
            {CONTENT_COPY.teacher.retry}
          </Button>
        )}
      </Alert>
    );
  }

  const { lesson, group } = state;
  return (
    <div className="space-y-6">
      <ButtonLink href={teacherLessonsHref(group.id)} variant="ghost" size="sm" className="min-h-11 -ms-3">
        <ArrowRight aria-hidden="true" className="size-4" />
        {E.backToLessons}
      </ButtonLink>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-subtle break-words">{group.name}</p>
          <h1 tabIndex={-1} className="text-2xl font-extrabold break-words text-foreground outline-none sm:text-[1.75rem]">{lesson.title}</h1>
        </div>
        <LessonStatusBadge status={lesson.status} />
      </header>
      <div aria-live="polite" role="status">
        {notice && notice.text && <Alert variant={notice.tone}>{notice.text}</Alert>}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="space-y-6">
          <DetailsForm key={`${lesson.id}|${reloads}`} lesson={lesson} onSaved={(l) => { replaceLesson(l); setNotice({ tone: "success", text: F.saved }); }} onReload={reload} />
          <Attachments lesson={lesson} onChanged={(text) => { setNotice({ tone: "success", text }); reload(); }} onError={(text) => setNotice({ tone: "danger", text })} />
        </div>
        <StatusPanel lesson={lesson} onChanged={(l, text) => { replaceLesson(l); setNotice({ tone: "success", text }); }} onStale={() => { setNotice({ tone: "info", text: CONTENT_COPY.teacher.stale }); reload(); }} groupId={group.id} />
      </div>
    </div>
  );
}

function DetailsForm({ lesson, onSaved, onReload }: { lesson: TeacherLesson; onSaved: (l: TeacherLesson) => void; onReload: () => void }) {
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [title, setTitle] = useState(lesson.title);
  const [description, setDescription] = useState(lesson.description ?? "");
  const [revision, setRevision] = useState(lesson.revision);
  const [errors, setErrors] = useState<Partial<Record<"title" | "description", ContentFieldCode>>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = title !== lesson.title || description !== (lesson.description ?? "");

  async function save(event?: FormEvent, overrideRevision?: number) {
    event?.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const check = checkLessonForm(title, description);
    if (!check.ok) {
      setErrors(check.errors);
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    inFlight.current = true;
    setSaving(true);
    try {
      const { lesson: saved } = await updateLesson(lesson.id, { revision: overrideRevision ?? revision, ...check.body });
      setConflict(null);
      setRevision(saved.revision);
      onSaved(saved);
    } catch (error) {
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyContentFailure(error) : "generic";
      if (kind === "revision_conflict") setConflict(isApiError(error) ? conflictRevision(error) : null);
      else setBanner(kind === "network" || kind === "generic" ? F.ambiguous : contentErrorMessage(error));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="lesson-details-title" className="space-y-5 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-6">
      <h2 id="lesson-details-title" className="text-lg font-extrabold text-foreground">{E.detailsTitle}</h2>
      {conflict !== null && (
        <Alert variant="info" title={E.conflictTitle}>
          <p>{E.conflictBody}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" className="min-h-11" disabled={saving} onClick={() => void save(undefined, conflict)}>
              {E.conflictKeepMine}
            </Button>
            <Button size="sm" variant="outline" className="min-h-11" disabled={saving} onClick={onReload}>
              {E.conflictLoadLatest}
            </Button>
          </div>
        </Alert>
      )}
      {banner && <Alert variant="danger">{banner}</Alert>}
      <form ref={formRef} onSubmit={(e) => void save(e)} noValidate className="space-y-5">
        <Input label={F.title} name="title" hint={F.titleHint} value={title} readOnly={saving} onChange={(e) => { setTitle(e.target.value); setErrors((c) => ({ ...c, title: undefined })); }} error={errors.title ? F.errors.title[errors.title] : undefined} />
        <Textarea
          label={F.description}
          name="description"
          rows={6}
          counter={F.counter(descriptionLength(description), CONTENT_LIMITS.lessonDescription.max)}
          value={description}
          readOnly={saving}
          onChange={(e) => { setDescription(e.target.value); setErrors((c) => ({ ...c, description: undefined })); }}
          error={errors.description ? F.errors.description[errors.description] : undefined}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={saving} disabled={!dirty && conflict === null} className="min-h-11">
            {saving ? F.saving : F.save}
          </Button>
          {dirty && <span className="text-sm text-subtle">{E.unsaved}</span>}
        </div>
      </form>
    </section>
  );
}

function StatusPanel({ lesson, groupId, onChanged, onStale }: { lesson: TeacherLesson; groupId: string; onChanged: (l: TeacherLesson, text: string) => void; onStale: () => void }) {
  const T = CONTENT_COPY.teacher;
  const { reportApiError } = useAuth();
  const [action, setAction] = useState<"publish" | "unpublish" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function confirm() {
    if (!action || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      if (action === "delete") {
        await deleteLesson(lesson.id, lesson.revision);
        window.location.assign(teacherLessonsHref(groupId));
        return;
      }
      const { lesson: next } = action === "publish" ? await publishLesson(lesson.id, lesson.revision) : await unpublishLesson(lesson.id, lesson.revision);
      setAction(null);
      onChanged(next, action === "publish" ? T.published(lesson.title) : T.unpublished(lesson.title));
    } catch (e) {
      if (reportApiError(e)) return setAction(null);
      const kind = isApiError(e) ? classifyContentFailure(e) : "generic";
      if (kind === "revision_conflict" || kind === "status_conflict") {
        setAction(null);
        onStale();
      } else setError(contentErrorMessage(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const texts = action === "publish"
    ? { title: T.publishTitle, body: T.publishBody(lesson.title), confirm: T.publishConfirm, busy: T.publishing }
    : action === "unpublish"
      ? { title: T.unpublishTitle, body: T.unpublishBody(lesson.title), confirm: T.unpublishConfirm, busy: T.unpublishing }
      : { title: T.deleteTitle, body: T.deleteBody(lesson.title), confirm: T.deleteConfirm, busy: T.deleting };

  return (
    <section aria-labelledby="lesson-status-title" className="space-y-4 rounded-panel border border-border bg-surface p-5 shadow-soft">
      <h2 id="lesson-status-title" className="text-lg font-extrabold text-foreground">{E.statusTitle}</h2>
      <p className="text-sm leading-7 text-muted">{lesson.status === "published" ? E.statusPublished : E.statusDraft}</p>
      <Button className={lesson.status === "published" ? "min-h-11 w-full" : "min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110"} variant={lesson.status === "published" ? "outline" : "primary"} disabled={busy} onClick={() => { setError(null); setAction(lesson.status === "published" ? "unpublish" : "publish"); }}>
        {lesson.status === "published" ? T.unpublish : T.publish}
      </Button>
      <Button variant="ghost" className="min-h-11 w-full text-danger" disabled={busy} onClick={() => { setError(null); setAction("delete"); }}>
        <Trash2 aria-hidden="true" className="size-4" />
        {T.delete}
      </Button>
      <ConfirmDialog open={action !== null} title={texts.title} description={texts.body} confirmLabel={texts.confirm} busyLabel={texts.busy} confirmVariant={action === "publish" ? "primary" : "danger"} busy={busy} error={error} onConfirm={() => void confirm()} onCancel={() => setAction(null)} />
    </section>
  );
}

function Attachments({ lesson, onChanged, onError }: { lesson: TeacherLesson; onChanged: (text: string) => void; onError: (text: string) => void }) {
  const { reportApiError } = useAuth();
  const [removing, setRemoving] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const full = lesson.attachments.length >= CONTENT_LIMITS.attachmentsPerLesson;

  async function confirmRemove() {
    if (!removing || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await deleteAttachment(removing.id);
      setRemoving(null);
      onChanged(A.removed);
    } catch (e) {
      if (reportApiError(e)) return setRemoving(null);
      if (isApiError(e) && classifyContentFailure(e) === "not_found") {
        setRemoving(null);
        onChanged(CONTENT_COPY.teacher.stale);
      } else setError(contentErrorMessage(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="lesson-attachments-title" className="space-y-5 rounded-panel border border-border bg-surface p-5 shadow-soft sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lesson-attachments-title" className="text-lg font-extrabold text-foreground">{A.title}</h2>
        <span className="text-sm text-subtle tabular-nums">{A.count(lesson.attachments.length, CONTENT_LIMITS.attachmentsPerLesson)}</span>
      </div>
      {lesson.attachments.length === 0 ? (
        <p className="text-muted">{A.empty}</p>
      ) : (
        <ul className="space-y-4">
          {lesson.attachments.map((a) => (
            <li key={a.id} className="space-y-3 rounded-control border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {a.kind === "pdf" ? <FileText aria-hidden="true" className="size-5 shrink-0 text-primary" /> : <Video aria-hidden="true" className="size-5 shrink-0 text-primary" />}
                  <div className="min-w-0">
                    <p className="font-bold break-words text-foreground">{a.title}</p>
                    <p className="text-sm text-subtle">
                      {a.kind === "pdf" && a.pdf ? (
                        <>
                          {A.pdf} · <bdi dir="ltr">{a.pdf.fileName}</bdi> · {formatBytes(a.pdf.sizeBytes)}
                        </>
                      ) : (
                        <>
                          {A.video} · {a.video ? A.providers[a.video.provider] : ""}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="ghost" className="min-h-11 text-danger" disabled={busy} onClick={() => { setError(null); setRemoving(a); }}>
                  <Trash2 aria-hidden="true" className="size-4" />
                  {A.remove}
                  <span className="sr-only">: {a.title}</span>
                </Button>
              </div>
              {a.kind === "pdf" && (
                <div className="flex flex-wrap gap-2">
                  <a href={fileUrl("teacher", a.id, false)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-4 text-sm font-semibold text-primary hover:bg-sky-soft" aria-label={A.openLabel(a.title)}>
                    <ExternalLink aria-hidden="true" className="size-4" />
                    {A.open}
                  </a>
                  <a href={fileUrl("teacher", a.id, true)} className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-4 text-sm font-semibold text-primary hover:bg-sky-soft" aria-label={A.downloadLabel(a.title)}>
                    <Download aria-hidden="true" className="size-4" />
                    {A.download}
                  </a>
                </div>
              )}
              {a.kind === "video_link" && a.video && <VideoEmbed src={a.video.embedUrl} title={a.title} />}
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <Alert variant="info">{A.limit}</Alert>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <VideoForm lessonId={lesson.id} onAdded={() => onChanged(A.videoAdded)} onError={onError} />
          <PdfForm lessonId={lesson.id} onUploaded={() => onChanged(A.uploaded)} />
        </div>
      )}
      <ConfirmDialog open={removing !== null} title={A.removeTitle} description={removing ? A.removeBody(removing.title) : ""} confirmLabel={A.removeConfirm} busyLabel={A.removing} confirmVariant="danger" busy={busy} error={error} onConfirm={() => void confirmRemove()} onCancel={() => setRemoving(null)} />
    </section>
  );
}

function VideoForm({ lessonId, onAdded, onError }: { lessonId: string; onAdded: () => void; onError: (text: string) => void }) {
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [errors, setErrors] = useState<{ title?: string; url?: string }>({});
  const [busy, setBusy] = useState(false);
  const provider = url.trim() ? videoProviderOf(url) : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const titleError = checkAttachmentTitle(title);
    const next = { ...(titleError ? { title: A.attachmentTitleErrors[titleError] } : {}), ...(provider ? {} : { url: A.videoUnsupported }) };
    setErrors(next);
    if (next.title || next.url) {
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      await addVideo(lessonId, { title: title.trim(), url: url.trim() });
      setTitle("");
      setUrl("");
      onAdded();
    } catch (error) {
      if (reportApiError(error)) return;
      if (isApiError(error) && classifyContentFailure(error) === "video_invalid") setErrors({ url: A.videoUnsupported });
      else onError(contentErrorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-3 rounded-control bg-background/60 p-4" aria-labelledby="video-form-title">
      <h3 id="video-form-title" className="flex items-center gap-2 font-bold text-foreground">
        <Video aria-hidden="true" className="size-4" />
        {A.videoTitle}
      </h3>
      <p className="text-sm leading-6 text-muted">{A.videoHint}</p>
      <Input label={A.attachmentTitle} name="videoTitle" placeholder={A.attachmentTitlePlaceholder} value={title} readOnly={busy} onChange={(e) => { setTitle(e.target.value); setErrors((c) => ({ ...c, title: undefined })); }} error={errors.title} />
      <Input
        label={A.videoUrl}
        name="videoUrl"
        type="url"
        dir="ltr"
        className="text-right"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        placeholder={A.videoUrlPlaceholder}
        value={url}
        readOnly={busy}
        onChange={(e) => { setUrl(e.target.value); setErrors((c) => ({ ...c, url: undefined })); }}
        error={errors.url}
        hint={provider ? A.videoDetected(A.providers[provider]) : undefined}
      />
      <p className="text-xs leading-6 text-subtle">{A.videoPrivacy}</p>
      <Button type="submit" size="sm" loading={busy} className="min-h-11">
        {busy ? A.addingVideo : A.addVideo}
      </Button>
    </form>
  );
}

function PdfForm({ lessonId, onUploaded }: { lessonId: string; onUploaded: () => void }) {
  const { reportApiError } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<{ title?: string; file?: string }>({});
  const [progress, setProgress] = useState<number | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  async function choose(selected: File | null) {
    setBanner(null);
    setErrors((c) => ({ ...c, file: undefined }));
    if (!selected) return setFile(null);
    const check = checkPdfFile(selected);
    if (check !== "ok") {
      setFile(null);
      setErrors((c) => ({ ...c, file: A.pdfErrors[check] }));
      return;
    }
    const head = new Uint8Array(await selected.slice(0, 5).arrayBuffer());
    if (!hasPdfSignature(head)) {
      setFile(null);
      setErrors((c) => ({ ...c, file: A.pdfErrors.not_pdf }));
      return;
    }
    setFile(selected);
    if (title.trim() === "") setTitle(selected.name.replace(/\.pdf$/i, "").slice(0, 120));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    setBanner(null);
    const titleError = checkAttachmentTitle(title);
    const next = { ...(titleError ? { title: A.attachmentTitleErrors[titleError] } : {}), ...(file ? {} : { file: A.pdfErrors.required }) };
    setErrors(next);
    if (next.title || next.file || !file) return;
    inFlight.current = true;
    setProgress(0);
    try {
      await uploadPdf(lessonId, title.trim(), file, (loaded, total) => setProgress(progressPercent(loaded, total))).promise;
      setFile(null);
      setTitle("");
      if (inputRef.current) inputRef.current.value = "";
      onUploaded();
    } catch (error) {
      if (reportApiError(error)) return;
      const kind = isApiError(error) ? classifyContentFailure(error) : "generic";
      setBanner(kind === "network" ? A.uploadAmbiguous : contentErrorMessage(error));
    } finally {
      inFlight.current = false;
      setProgress(null);
    }
  }

  const uploading = progress !== null;
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3 rounded-control bg-background/60 p-4" aria-labelledby="pdf-form-title" aria-busy={uploading || undefined}>
      <h3 id="pdf-form-title" className="flex items-center gap-2 font-bold text-foreground">
        <FileText aria-hidden="true" className="size-4" />
        {A.pdfTitle}
      </h3>
      <p className="text-sm leading-6 text-muted">{A.pdfHint}</p>
      {banner && <Alert variant="danger">{banner}</Alert>}
      <div className="space-y-1.5">
        <label htmlFor="pdf-file" className="text-sm font-semibold">
          {A.pdfChoose}
        </label>
        <input
          ref={inputRef}
          id="pdf-file"
          name="pdfFile"
          type="file"
          accept="application/pdf,.pdf"
          disabled={uploading}
          aria-invalid={errors.file ? true : undefined}
          aria-describedby="pdf-file-description"
          onChange={(e) => void choose(e.target.files?.[0] ?? null)}
          className="block w-full rounded-control border border-border bg-surface p-2 text-sm file:me-3 file:min-h-9 file:rounded-control file:border-0 file:bg-sky-soft file:px-3 file:font-semibold file:text-primary"
        />
        <p id="pdf-file-description" className={errors.file ? "text-sm text-danger" : "text-sm text-muted"}>
          {errors.file ?? (file ? A.pdfSelected(file.name, formatBytes(file.size)) : A.pdfHint)}
        </p>
      </div>
      <Input label={A.attachmentTitle} name="pdfTitle" placeholder={A.attachmentTitlePlaceholder} value={title} readOnly={uploading} onChange={(e) => { setTitle(e.target.value); setErrors((c) => ({ ...c, title: undefined })); }} error={errors.title} />
      {uploading && (
        <div className="space-y-1" role="status" aria-live="polite">
          <div className="h-2 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress}%` }} />
          </div>
          <p className="text-sm font-semibold text-foreground tabular-nums">{A.uploading(progress ?? 0)}</p>
        </div>
      )}
      <Button type="submit" size="sm" loading={uploading} disabled={uploading} className="min-h-11">
        <Upload aria-hidden="true" className="size-4" />
        {uploading ? A.uploading(progress ?? 0) : A.upload}
      </Button>
    </form>
  );
}

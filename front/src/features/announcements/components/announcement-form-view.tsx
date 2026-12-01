"use client";

import { ArrowRight, Save, Send } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, Badge, Button, Card, Input, Spinner, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import { LoadError, NotFoundCard } from "@/features/quizzes/components/quiz-ui";
import { useLoad } from "@/features/quizzes/components/use-load";
import { isApiError } from "@/lib/api-client";

import { createAnnouncementDraft, getTeacherAnnouncement, publishAnnouncement, updateAnnouncement } from "../api";
import { ANNOUNCEMENT_LIMITS, bodyLength, checkAnnouncement, isAnnouncementId, teacherAnnouncementsHref, titleLength } from "../announcements";
import { ANNOUNCEMENT_COPY as C } from "../copy";
import type { TeacherAnnouncement } from "../types";
import { formatErrorMessage } from "./error-message";

interface AnnouncementFormViewProps {
  groupId: string;
  announcement?: TeacherAnnouncement;
  /** Edit only: reads the stored version again after a revision conflict. */
  onReload?: () => void;
}

type FieldErrors = { title?: string; body?: string };

export function AnnouncementFormView({ groupId, announcement, onReload }: AnnouncementFormViewProps) {
  const router = useRouter();
  const { reportApiError } = useAuth();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [title, setTitle] = useState(announcement?.title ?? "");
  const [body, setBody] = useState(announcement?.body ?? "");
  // The stored record this form writes to. A new draft is remembered once created, so a failed publish can be retried
  // without creating a second draft.
  const [stored, setStored] = useState(announcement ? { id: announcement.id, revision: announcement.revision } : null);
  const status = announcement?.status ?? "draft";
  const [busy, setBusy] = useState<"save" | "publish" | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const listHref = teacherAnnouncementsHref(groupId);

  async function submit(publish: boolean) {
    if (inFlight.current) return;
    const check = checkAnnouncement(title, body);
    if (!check.ok) {
      setErrors({
        ...(check.errors.title ? { title: C.errors.title[check.errors.title] } : {}),
        ...(check.errors.body ? { body: C.errors.body[check.errors.body] } : {}),
      });
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    if (publish && !window.confirm(C.publishConfirm)) return;
    setErrors({});
    setBanner(null);
    setConflict(false);
    inFlight.current = true;
    setBusy(publish ? "publish" : "save");
    let saved = false;
    try {
      const content = { title: check.title, body: check.body };
      const res = stored
        ? await updateAnnouncement(stored.id, { revision: stored.revision, ...content })
        : await createAnnouncementDraft(groupId, content);
      const next = { id: res.announcement.id, revision: res.announcement.revision };
      setStored(next);
      saved = true;
      if (publish) await publishAnnouncement(next.id, { revision: next.revision });
      router.push(listHref);
    } catch (error) {
      if (reportApiError(error)) return;
      setConflict(isApiError(error) && error.code === "ANNOUNCEMENT_REVISION_CONFLICT");
      setBanner(publish && saved ? `${formatErrorMessage(error)} ${C.savedDraftNotPublished}` : formatErrorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={listHref} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
          <ArrowRight aria-hidden="true" className="size-4" />
          {C.backToAnnouncements}
        </Link>
        <Badge variant={status === "published" ? "accent" : "info"}>{status === "published" ? C.publishedBadge : C.draftBadge}</Badge>
      </div>

      <header className="space-y-1">
        <h1 className="text-2xl font-black text-foreground">{announcement ? C.editAnnouncement : C.newAnnouncement}</h1>
        <p className="text-sm text-muted">{C.subtitleTeacher}</p>
      </header>

      {banner && (
        <Alert variant="danger">
          <p>{banner}</p>
          {conflict && onReload && (
            <Button variant="outline" size="sm" className="mt-3 min-h-11" onClick={onReload}>
              {C.reloadLatest}
            </Button>
          )}
        </Alert>
      )}

      <Card>
        <form
          ref={formRef}
          noValidate
          className="space-y-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(false);
          }}
        >
          <Input
            label={C.titleLabel}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={C.titlePlaceholder}
            disabled={busy !== null}
            error={errors.title}
            hint={C.charCount(titleLength(title), ANNOUNCEMENT_LIMITS.title.max)}
          />
          <Textarea
            label={C.bodyLabel}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={C.bodyPlaceholder}
            rows={8}
            disabled={busy !== null}
            error={errors.body}
            counter={C.charCount(bodyLength(body), ANNOUNCEMENT_LIMITS.body.max)}
          />

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            <Button type="submit" variant="outline" loading={busy === "save"} disabled={busy !== null}>
              <Save aria-hidden="true" className="size-4" />
              {busy === "save" ? C.saving : status === "published" ? C.saveChanges : C.saveDraft}
            </Button>
            {status !== "published" && (
              <Button loading={busy === "publish"} disabled={busy !== null} onClick={() => void submit(true)} className="bg-gradient-brand shadow-cta hover:brightness-110">
                <Send aria-hidden="true" className="size-4" />
                {busy === "publish" ? C.publishing : C.publishNow}
              </Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}

export function TeacherAnnouncementNewView() {
  const searchParams = useSearchParams();
  const groupId = searchParams.get("id") ?? "";
  if (!isAnnouncementId(groupId)) return <NotFoundCard title={C.notFoundTitle} body={C.notFoundBody} />;
  return <AnnouncementFormView groupId={groupId} />;
}

export function TeacherAnnouncementEditView() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") ?? "";
  const { current, reload } = useLoad(isAnnouncementId(id), `announcement|${id}`, (signal) => getTeacherAnnouncement(id, signal));

  if (current === null) {
    return (
      <div className="flex justify-center py-12">
        <Spinner size="lg" label={C.loading} />
      </div>
    );
  }
  if (current.kind === "error") {
    return current.failure === "not_found" ? (
      <NotFoundCard title={C.notFoundTitle} body={C.notFoundBody} />
    ) : (
      <LoadError title={C.loadOneFailed} message={current.message} failure={current.failure} onRetry={reload} />
    );
  }

  const announcement = current.data.announcement;
  // The key remounts the form with the stored text and revision after a reload.
  return <AnnouncementFormView key={`${announcement.id}|${announcement.revision}`} groupId={announcement.groupId} announcement={announcement} onReload={reload} />;
}

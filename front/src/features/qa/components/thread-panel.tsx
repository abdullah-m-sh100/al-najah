"use client";

import { Pencil, Send, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { Alert, Badge, Button, Textarea } from "@/components/ui";
import { ConfirmDialog } from "@/features/admin/components/confirm-dialog";
import { useAuth } from "@/features/auth/components/auth-provider";
import { quizErrorMessage } from "@/features/quizzes/components/quiz-ui";
import { isApiError } from "@/lib/api-client";

import { QA_COPY } from "../copy";
import { bodyLength, canDeletePost, canDeleteThread, canEditPost, canReply, checkPostBody, classifyQaFailure, deletionBy, formatQaDateTime, QA_LIMITS, type QaSide } from "../qa";
import type { QaPost, ThreadViewResponse } from "../types";

const C = QA_COPY.thread;

export type Notice = { tone: "success" | "info" | "danger"; text: string };

/** The write calls of one side (student or teacher): the panel is the same, only who may do what differs. */
export interface ThreadApi {
  reply: (threadId: string, body: string) => Promise<{ post: QaPost }>;
  edit: (postId: string, revision: number, body: string) => Promise<{ post: QaPost }>;
  deletePost: (postId: string) => Promise<{ post: QaPost }>;
  deleteThread: (threadId: string) => Promise<unknown>;
}

/**
 * One private conversation: the posts (a deleted one is a tombstone without text), the author's own edit and delete, the
 * teacher's moderation, the reply form and the thread deletion. Every write is sent once and never retried automatically
 * (a retry could duplicate a message); the result is told to the parent, which keeps the notice across the reload that
 * follows every change. Destructive actions are confirmed in a dialog.
 */
export function ThreadPanel({
  side,
  data,
  api,
  onNotice,
  onReload,
}: {
  side: QaSide;
  data: ThreadViewResponse;
  api: ThreadApi;
  onNotice: (notice: Notice | null) => void;
  onReload: () => void;
}) {
  const { reportApiError } = useAuth();
  const inFlight = useRef(false);
  const { thread, posts } = data;
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: "post"; post: QaPost } | { kind: "thread" } | null>(null);

  /** Runs one write; the outcome is the same everywhere: tell it, and read the thread again when it may have changed. */
  async function run(action: () => Promise<unknown>, success: string, after?: () => void): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    onNotice(null);
    try {
      await action();
      onNotice({ tone: "success", text: success });
      after?.();
      onReload();
      return true;
    } catch (error) {
      if (reportApiError(error)) return false;
      const kind = isApiError(error) ? classifyQaFailure(error) : "generic";
      if (kind === "post_conflict") {
        onNotice({ tone: "info", text: C.conflict });
        onReload();
      } else if (kind === "not_found") {
        onNotice({ tone: "info", text: C.notFound });
        onReload();
      } else onNotice({ tone: "danger", text: kind === "network" || kind === "generic" ? C.ambiguous : quizErrorMessage(error) });
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const check = checkPostBody(reply);
    if (!check.ok) return setReplyError(C.errors[check.code]);
    setReplyError(null);
    await run(() => api.reply(thread.id, check.body), C.replySent, () => setReply(""));
  }

  async function saveEdit(post: QaPost) {
    if (inFlight.current) return;
    const check = checkPostBody(editText);
    if (!check.ok) return setEditError(C.errors[check.code]);
    setEditError(null);
    await run(() => api.edit(post.id, post.revision, check.body), C.editSaved, () => setEditing(null));
  }

  async function confirmDelete() {
    if (!confirm || inFlight.current) return;
    const target = confirm;
    setConfirm(null); // the dialog closes at once; the outcome is told by the notice, and the thread is read again
    if (target.kind === "post") await run(() => api.deletePost(target.post.id), C.postDeleted);
    else await run(() => api.deleteThread(thread.id), C.threadDeleted);
  }

  const dialog = confirm?.kind === "thread" ? { title: C.deleteThreadTitle, body: C.deleteThreadBody, label: C.deleteThreadConfirm } : { title: C.deletePostTitle, body: C.deletePostBody, label: C.deletePostConfirm };

  return (
    <div className="space-y-5">
      {thread.deleted ? (
        <Alert variant="info">{C.threadGone}</Alert>
      ) : (
        canDeleteThread(side, thread) && (
          <div className="flex justify-end">
            <Button variant="outline" size="sm" className="min-h-11 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft" disabled={busy} onClick={() => setConfirm({ kind: "thread" })}>
              <Trash2 aria-hidden="true" className="size-4" />
              {C.deleteThread}
            </Button>
          </div>
        )
      )}

      <ol aria-label={C.postsLabel} className="space-y-3">
        {posts.map((post, index) => {
          const mine = post.mine;
          const label = mine ? C.you : QA_COPY.roles[post.authorRole];
          return (
            <li key={post.id} className={`rounded-panel border p-4 shadow-soft sm:p-5 ${mine ? "border-secondary/40 bg-light-blue/60" : "border-border bg-surface"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <p className="flex flex-wrap items-center gap-2 font-bold text-foreground">
                  {label}
                  {post.isOpening && <Badge variant="info" className="whitespace-nowrap">{C.openingBadge}</Badge>}
                  {post.edited && <Badge variant="info" className="whitespace-nowrap">{C.edited}</Badge>}
                </p>
                <time dateTime={post.createdAt} className="text-subtle">
                  {formatQaDateTime(post.createdAt)}
                </time>
              </div>

              {post.deleted ? (
                <p className="mt-3 rounded-control border border-dashed border-border bg-background p-3 text-sm text-muted">{C.tombstone[deletionBy(post)]}</p>
              ) : editing === post.id ? (
                <div className="mt-3 space-y-3">
                  <Textarea
                    label={C.editLabel(index + 1)}
                    name="edit"
                    rows={4}
                    counter={QA_COPY.form.counter(bodyLength(editText), QA_LIMITS.body.max)}
                    value={editText}
                    readOnly={busy}
                    onChange={(e) => {
                      setEditText(e.target.value);
                      setEditError(null);
                    }}
                    {...(editError ? { error: editError } : {})}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" className="min-h-11" loading={busy} onClick={() => void saveEdit(post)}>
                      {busy ? C.editSaving : C.editSave}
                    </Button>
                    <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => setEditing(null)}>
                      {C.editCancel}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-3 leading-8 break-words whitespace-pre-wrap text-foreground">{post.body}</p>
                  {(canEditPost(post) || canDeletePost(side, post)) && !thread.deleted && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {canEditPost(post) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          disabled={busy}
                          aria-label={C.editLabel(index + 1)}
                          onClick={() => {
                            setEditText(post.body ?? "");
                            setEditError(null);
                            setEditing(post.id);
                          }}
                        >
                          <Pencil aria-hidden="true" className="size-4" />
                          {C.edit}
                        </Button>
                      )}
                      {canDeletePost(side, post) && !post.isOpening && (
                        <Button variant="outline" size="sm" className="min-h-11 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft" disabled={busy} aria-label={C.deleteLabel(index + 1)} onClick={() => setConfirm({ kind: "post", post })}>
                          <Trash2 aria-hidden="true" className="size-4" />
                          {C.delete}
                        </Button>
                      )}
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ol>

      {canReply(thread) && (
        <form onSubmit={(e) => void sendReply(e)} noValidate className="space-y-3 rounded-panel border border-border bg-surface p-4 shadow-soft sm:p-5" aria-label={C.reply}>
          <Textarea
            label={C.reply}
            name="reply"
            rows={4}
            placeholder={C.replyPlaceholder}
            counter={QA_COPY.form.counter(bodyLength(reply), QA_LIMITS.body.max)}
            value={reply}
            readOnly={busy}
            onChange={(e) => {
              setReply(e.target.value);
              setReplyError(null);
            }}
            {...(replyError ? { error: replyError } : {})}
          />
          <Button type="submit" loading={busy} className="min-h-11 w-full bg-gradient-brand shadow-cta hover:brightness-110 sm:w-auto">
            {!busy && <Send aria-hidden="true" className="size-4" />}
            {busy ? C.replySending : C.replySend}
          </Button>
        </form>
      )}

      <ConfirmDialog open={confirm !== null} title={dialog.title} description={dialog.body} confirmLabel={dialog.label} busyLabel={C.deleting} confirmVariant="danger" busy={busy} error={null} onConfirm={() => void confirmDelete()} onCancel={() => !busy && setConfirm(null)} />
    </div>
  );
}

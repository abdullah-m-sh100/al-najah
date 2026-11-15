"use client";

import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";

import { Alert, Button, type ButtonVariant } from "@/components/ui";

import { ADMIN_COPY } from "../copy";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel: string;
  confirmVariant?: ButtonVariant;
  /** A request is running: every control is disabled and Escape does nothing (nothing is half-cancelled). */
  busy: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/**
 * A modal confirmation built on the native `<dialog>` (`showModal`): the browser traps focus, makes the page behind it
 * inert and closes it on Escape. Focus starts on the element marked `data-autofocus` (by default "إلغاء", so Enter
 * does not confirm by accident) and returns to the button that opened it.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busyLabel,
  confirmVariant = "primary",
  busy,
  error,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      // Back to the button that opened the dialog. After a decision that button is disabled (reload) and then removed,
      // so focus goes to the page heading instead of being lost on <body>.
      const back = opener.current;
      if (back && back.isConnected && !(back as HTMLButtonElement).disabled) {
        back.focus();
      } else {
        // The first RENDERED h1: a page kept hidden by the router after a navigation must not receive focus.
        const heading = [...document.querySelectorAll<HTMLElement>("main h1")].find((h) => h.checkVisibility());
        if (heading) {
          heading.tabIndex = -1;
          heading.focus();
        }
      }
    }
  }, [open]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) onConfirm();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        // Escape: the browser would close the dialog itself; the parent decides, and nothing happens while busy.
        event.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-panel border border-border bg-surface p-0 text-foreground shadow-elevated backdrop:bg-slate-900/45 backdrop:backdrop-blur-[2px]"
    >
      <form onSubmit={submit} className="space-y-4 p-6 sm:p-7" aria-busy={busy || undefined}>
        <h2 id={titleId} className="text-xl font-extrabold text-foreground">
          {title}
        </h2>
        <p id={descriptionId} className="leading-8 text-muted">
          {description}
        </p>
        {children}
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3 pt-2">
          <Button variant="outline" onClick={onCancel} disabled={busy} data-autofocus>
            {ADMIN_COPY.dialog.cancel}
          </Button>
          <Button type="submit" variant={confirmVariant} loading={busy}>
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

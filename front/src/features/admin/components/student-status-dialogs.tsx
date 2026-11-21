"use client";

import { PauseCircle, PlayCircle } from "lucide-react";
import { useRef, useState } from "react";

import { Button, Textarea } from "@/components/ui";
import { useAuth } from "@/features/auth/components/auth-provider";
import type { AccountStatus } from "@/features/auth/types";
import { isApiError } from "@/lib/api-client";

import { reactivateStudent, suspendStudent } from "../api";
import {
  STATUS_REASON_MAX_LENGTH,
  checkReactivationNote,
  checkSuspensionReason,
  classifyStatusActionFailure,
  reloadsAfterStatusAction,
  statusActionFor,
  statusReasonLength,
  type StatusReasonCheck,
} from "../students";
import { STUDENT_STATUS_COPY } from "../students-copy";
import { ConfirmDialog } from "./confirm-dialog";
import { adminErrorMessage } from "./error-message";

const C = STUDENT_STATUS_COPY;

export type StatusNotice = { variant: "success" | "info" | "danger"; text: string };

type ReasonCode = Extract<StatusReasonCheck, { ok: false }>["code"];

/** A server field code mapped onto the three messages of this dialog (the text never comes from the server). */
const reasonCodeOf = (code: string | undefined): ReasonCode =>
  code === "required" || code === "too_short" ? "required" : code === "too_long" ? "too_long" : "invalid_format";

/**
 * The header action of the student details page (P2 §14.1, 08 §3.2): «إيقاف الحساب» for an active student, «إعادة التفعيل»
 * for a suspended one, nothing for any other status. One confirmation dialog per action; the request is sent at most once per
 * confirmation (a ref blocks a second click before React re-renders) and is NEVER retried automatically. Nothing is
 * optimistic: after a success, a conflict or an uncertain outcome the parent reads the student again from the server.
 */
export function StudentStatusAction({
  student,
  disabled,
  onSettled,
}: {
  student: { id: string; fullName: string; status: AccountStatus };
  disabled: boolean;
  /** Called after every outcome that changes what the page must show; `reload` asks the parent to read the student again. */
  onSettled: (notice: StatusNotice, reload: boolean) => void;
}) {
  const { reportApiError } = useAuth();
  const action = statusActionFor(student.status);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  if (action === null) return null;
  const copy = action === "suspend" ? C.suspend : C.reactivate;

  const openDialog = () => {
    setText("");
    setFieldError(null);
    setDialogError(null);
    setOpen(true);
  };
  const close = () => {
    if (inFlight.current) return;
    setOpen(false);
  };

  const submit = async () => {
    if (inFlight.current) return;
    const check = action === "suspend" ? checkSuspensionReason(text) : checkReactivationNote(text);
    if (!check.ok) {
      setFieldError(C.reasonErrors[check.code]);
      fieldRef.current?.focus();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      if (action === "suspend") {
        const result = await suspendStudent(student.id, check.reason as string);
        const sessions = result.sessionsRevoked === null ? C.suspend.sessionsUnknown : C.suspend.sessionsRevoked(result.sessionsRevoked);
        setOpen(false);
        onSettled({ variant: "success", text: `${C.suspend.success(student.fullName)} ${sessions}` }, true);
      } else {
        await reactivateStudent(student.id, check.reason);
        setOpen(false);
        onSettled({ variant: "success", text: C.reactivate.success(student.fullName) }, true);
      }
    } catch (error) {
      if (reportApiError(error)) {
        setOpen(false);
        return;
      }
      const kind = isApiError(error) ? classifyStatusActionFailure(error) : "ambiguous";
      if (kind === "validation" && isApiError(error)) {
        const issue = Array.isArray(error.details) ? error.details.find((d) => d.path === "reason") : undefined;
        setFieldError(C.reasonErrors[reasonCodeOf(issue?.code)]);
        fieldRef.current?.focus();
      } else if (reloadsAfterStatusAction(kind)) {
        setOpen(false);
        onSettled(
          {
            variant: kind === "conflict" ? "info" : "danger",
            text: kind === "conflict" ? C.errors.conflict : kind === "not_found" ? C.errors.notFound : C.errors.ambiguous,
          },
          true,
        );
      } else if (kind === "unavailable") {
        // Nothing changed (the gate answers before any change): stay in the dialog, the admin may try later.
        setDialogError(C.errors.unavailable);
      } else {
        setDialogError(adminErrorMessage(error));
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const Icon = action === "suspend" ? PauseCircle : PlayCircle;
  return (
    <>
      <Button
        variant={action === "suspend" ? "outline" : "primary"}
        onClick={openDialog}
        disabled={disabled || busy}
        className={action === "suspend" ? "min-h-11 border-danger/40 text-danger hover:border-danger hover:bg-danger-soft" : "min-h-11"}
      >
        <Icon aria-hidden="true" className="size-4" />
        {copy.button}
      </Button>
      <ConfirmDialog
        open={open}
        title={copy.title}
        description={copy.body}
        confirmLabel={copy.confirm}
        busyLabel={copy.submitting}
        confirmVariant={action === "suspend" ? "danger" : "primary"}
        busy={busy}
        error={dialogError}
        onConfirm={() => void submit()}
        onCancel={close}
      >
        <p className="text-sm font-semibold text-foreground">{copy.subject(student.fullName)}</p>
        <Textarea
          ref={fieldRef}
          name="reason"
          label={action === "suspend" ? C.suspend.reasonLabel : C.reactivate.noteLabel}
          hint={action === "suspend" ? C.suspend.reasonHint : C.reactivate.noteHint}
          {...(fieldError ? { error: fieldError } : {})}
          counter={C.counter(statusReasonLength(text), STATUS_REASON_MAX_LENGTH)}
          value={text}
          disabled={busy}
          // Not the native `required`: the browser would block the submit with its own (non-Arabic-controlled) bubble and the
          // app's message would never show. The rule is announced and checked by the app instead.
          aria-required={action === "suspend"}
          onChange={(event) => {
            setText(event.target.value);
            if (fieldError) setFieldError(null);
          }}
          rows={4}
        />
      </ConfirmDialog>
    </>
  );
}

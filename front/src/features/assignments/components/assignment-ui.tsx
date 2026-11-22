"use client";

import { Eye, EyeOff, FileText, Type } from "lucide-react";

import { Badge } from "@/components/ui";

import { ASSIGNMENT_COPY } from "../copy";
import { formatAssignmentDateTime } from "../assignments";
import type { AssignmentStatus, SubmissionMode } from "../types";

/** Draft / published, always named in text (colour and icon are never the only signal). */
export function AssignmentStatusBadge({ status }: { status: AssignmentStatus }) {
  const published = status === "published";
  const Icon = published ? Eye : EyeOff;
  return (
    <Badge variant={published ? "accent" : "info"} className="whitespace-nowrap" title={ASSIGNMENT_COPY.statusHint[status]}>
      <Icon aria-hidden="true" className="size-4" />
      {ASSIGNMENT_COPY.status[status]}
    </Badge>
  );
}

export function ModeBadge({ mode }: { mode: SubmissionMode }) {
  const Icon = mode === "text" ? Type : FileText;
  return (
    <Badge variant="info" className="whitespace-nowrap" title={ASSIGNMENT_COPY.modeHint[mode]}>
      <Icon aria-hidden="true" className="size-4" />
      {ASSIGNMENT_COPY.mode[mode]}
    </Badge>
  );
}

/** "آخر موعد للتسليم: …" or the no-deadline text. */
export const dueLine = (dueAt: string | null): string => (dueAt ? ASSIGNMENT_COPY.common.due(formatAssignmentDateTime(dueAt)) : ASSIGNMENT_COPY.common.noDue);

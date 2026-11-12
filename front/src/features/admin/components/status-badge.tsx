import { CheckCircle2, Clock, MailWarning, PauseCircle, XCircle } from "lucide-react";

import { Badge, type BadgeVariant } from "@/components/ui";
import type { AccountStatus } from "@/features/auth/types";

import { TEACHER_STATUS_LABELS } from "../copy";

const STYLE: Record<AccountStatus, { variant: BadgeVariant; Icon: typeof Clock }> = {
  pending_verification: { variant: "info", Icon: MailWarning },
  pending_approval: { variant: "info", Icon: Clock },
  approved: { variant: "accent", Icon: CheckCircle2 },
  rejected: { variant: "danger", Icon: XCircle },
  suspended: { variant: "primary", Icon: PauseCircle },
};

/** A teacher's status. The text always names it: colour and icon are never the only signal. */
export function TeacherStatusBadge({ status }: { status: AccountStatus }) {
  const { variant, Icon } = STYLE[status];
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      <Icon aria-hidden="true" className="size-4" />
      {TEACHER_STATUS_LABELS[status]}
    </Badge>
  );
}

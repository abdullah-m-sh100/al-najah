import { CheckCircle2, Clock, MailWarning, PauseCircle, XCircle } from "lucide-react";

import { Badge, type BadgeVariant } from "@/components/ui";
import type { AccountStatus } from "@/features/auth/types";

import { TEACHER_STATUS_LABELS } from "../copy";
import { MEMBERSHIP_STATUS_LABELS, STUDENT_STATUS_LABELS } from "../students-copy";
import type { StudentMembershipStatus } from "../types";

const STYLE: Record<AccountStatus, { variant: BadgeVariant; Icon: typeof Clock }> = {
  pending_verification: { variant: "info", Icon: MailWarning },
  pending_approval: { variant: "info", Icon: Clock },
  approved: { variant: "accent", Icon: CheckCircle2 },
  rejected: { variant: "danger", Icon: XCircle },
  suspended: { variant: "primary", Icon: PauseCircle },
};

const MEMBERSHIP_STYLE: Record<StudentMembershipStatus, { variant: BadgeVariant; Icon: typeof Clock }> = {
  pending: { variant: "info", Icon: Clock },
  approved: { variant: "accent", Icon: CheckCircle2 },
  rejected: { variant: "danger", Icon: XCircle },
  removed: { variant: "primary", Icon: PauseCircle },
};

/** A student's account status (Sprint 4.5): «نشط» / «موقوف». Text and icon always accompany the colour. */
export function StudentStatusBadge({ status }: { status: AccountStatus }) {
  const { variant, Icon } = STYLE[status];
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      <Icon aria-hidden="true" className="size-4" />
      {STUDENT_STATUS_LABELS[status]}
    </Badge>
  );
}

/** A membership's status in a group. */
export function MembershipStatusBadge({ status }: { status: StudentMembershipStatus }) {
  const style = MEMBERSHIP_STYLE[status];
  return (
    <Badge variant={style.variant} className="whitespace-nowrap">
      <style.Icon aria-hidden="true" className="size-4" />
      {MEMBERSHIP_STATUS_LABELS[status]}
    </Badge>
  );
}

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

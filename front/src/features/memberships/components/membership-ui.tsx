"use client";

import { CheckCircle2, Clock, LogOut, XCircle } from "lucide-react";

import { Badge, type BadgeVariant } from "@/components/ui";
import { getErrorMessage } from "@/features/auth/messages";
import { isApiError } from "@/lib/api-client";

import { MEMBERSHIP_COPY } from "../copy";
import { classifyMembershipFailure, formatWait, retryAfterSecondsOf } from "../memberships";
import type { MembershipStatus } from "../types";

const STYLE: Record<MembershipStatus, { variant: BadgeVariant; Icon: typeof Clock }> = {
  pending: { variant: "info", Icon: Clock },
  approved: { variant: "accent", Icon: CheckCircle2 },
  rejected: { variant: "danger", Icon: XCircle },
  removed: { variant: "primary", Icon: LogOut },
};

/** A membership status. The text always names it: colour and icon are never the only signal. */
export function MembershipStatusBadge({ status }: { status: MembershipStatus }) {
  const { variant, Icon } = STYLE[status];
  return (
    <Badge variant={variant} className="whitespace-nowrap">
      <Icon aria-hidden="true" className="size-4" />
      {MEMBERSHIP_COPY.status[status]}
    </Badge>
  );
}

/** Arabic text for a failed membership request, chosen by code only; the server's message is never shown. */
export function membershipErrorMessage(error: unknown): string {
  if (!isApiError(error)) return getErrorMessage({ code: "INTERNAL_SERVER_ERROR" });
  const wait = retryAfterSecondsOf(error);
  switch (classifyMembershipFailure(error)) {
    case "too_early":
      return wait ? MEMBERSHIP_COPY.join.tooEarly(formatWait(wait)) : getErrorMessage(error);
    case "rate_limited":
      return wait ? MEMBERSHIP_COPY.join.rateLimited(formatWait(wait)) : getErrorMessage(error);
    case "unavailable":
      return MEMBERSHIP_COPY.join.unavailable;
    default:
      return getErrorMessage(error);
  }
}

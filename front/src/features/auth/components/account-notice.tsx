"use client";

import { Alert } from "@/components/ui";

import { COPY } from "../copy";
import { ResendVerification } from "./resend-verification";

type NoticeProps =
  | { kind: "unverified"; email: string }
  | { kind: "rejected" | "suspended"; reason: string | null };

/**
 * The status notices shown on `/login` (contract §7.5): email not verified, application rejected, account
 * suspended. There is no "re-apply" action: that policy is undecided (OD-08). The support line carries no
 * contact details because none have been specified.
 */
export function AccountNotice(props: NoticeProps) {
  if (props.kind === "unverified") {
    return (
      <Alert variant="info" title={COPY.notices.unverifiedTitle}>
        <p>{COPY.notices.unverifiedBody}</p>
        <div className="pt-3">
          <ResendVerification email={props.email} label={COPY.resend.buttonInLogin} />
        </div>
      </Alert>
    );
  }

  const title = props.kind === "rejected" ? COPY.notices.rejectedTitle : COPY.notices.suspendedTitle;
  return (
    <Alert variant="danger" title={title}>
      {props.reason && (
        <p>
          <span className="font-semibold">{COPY.notices.reasonLabel}</span> {props.reason}
        </p>
      )}
      <p>{COPY.notices.support}</p>
    </Alert>
  );
}

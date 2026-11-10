import type { Metadata } from "next";
import { Suspense } from "react";

import { COPY } from "@/features/auth/copy";
import { VerifyEmailView } from "@/features/auth/components/verify-email-view";
import { PageSpinner } from "@/features/auth/components/route-guard";

// `no-referrer`: the page is opened from an emailed link that carries a token, so nothing it requests may leak
// where it was opened from (contract §7.7). The token itself is removed from the address as soon as it is read.
export const metadata: Metadata = { title: COPY.meta.verifyEmail, referrer: "no-referrer" };

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<PageSpinner label={COPY.common.loadingPage} />}>
      <VerifyEmailView />
    </Suspense>
  );
}

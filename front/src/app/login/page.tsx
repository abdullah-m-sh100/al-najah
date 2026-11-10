import type { Metadata } from "next";
import { Suspense } from "react";

import { COPY } from "@/features/auth/copy";
import { LoginView } from "@/features/auth/components/login-form";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: COPY.meta.login };

export default function LoginPage() {
  // The form reads `?next=` and `?reason=`, which must sit behind a Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={<PageSpinner label={COPY.common.loadingPage} />}>
      <LoginView />
    </Suspense>
  );
}

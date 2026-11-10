import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { CheckEmailView } from "@/features/auth/components/check-email-view";

export const metadata: Metadata = { title: COPY.meta.checkEmail };

export default function CheckEmailPage() {
  return <CheckEmailView />;
}

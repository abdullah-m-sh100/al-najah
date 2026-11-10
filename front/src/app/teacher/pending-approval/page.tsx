import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { PendingApprovalView } from "@/features/auth/components/pending-approval-view";

export const metadata: Metadata = { title: COPY.meta.pending };

export default function PendingApprovalPage() {
  return <PendingApprovalView />;
}

import type { ReactNode } from "react";

import { RouteGuard } from "@/features/auth/components/route-guard";
import { TeacherFrame } from "@/features/groups/components/shell/teacher-shell";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
// The teacher dashboard shell sits inside the guard, so only an approved teacher ever sees it; the pending-approval
// screen (a pending teacher) keeps the public page frame.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RouteGuard area="/teacher">
      <TeacherFrame>{children}</TeacherFrame>
    </RouteGuard>
  );
}

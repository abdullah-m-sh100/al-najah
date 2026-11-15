import type { ReactNode } from "react";

import { RouteGuard } from "@/features/auth/components/route-guard";
import { StudentFrame } from "@/features/memberships/components/shell/student-shell";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
// The student dashboard shell sits inside the guard, so only an approved student ever sees it.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RouteGuard area="/student">
      <StudentFrame>{children}</StudentFrame>
    </RouteGuard>
  );
}

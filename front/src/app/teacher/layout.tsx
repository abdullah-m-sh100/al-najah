import type { ReactNode } from "react";

import { RouteGuard } from "@/features/auth/components/route-guard";
import { TeacherNav } from "@/features/groups/components/teacher-nav";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
// The teacher navigation renders only for an approved teacher (never on the pending-approval screen).
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RouteGuard>
      <TeacherNav />
      {children}
    </RouteGuard>
  );
}

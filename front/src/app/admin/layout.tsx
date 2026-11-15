import type { ReactNode } from "react";

import { AdminShell } from "@/features/admin/components/shell/admin-shell";
import { RouteGuard } from "@/features/auth/components/route-guard";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
// The whole admin shell (sidebar, header, search, account) sits inside the guard, so only a signed-in, approved admin
// ever sees it; anyone else gets the spinner and is redirected to their own home or to /login.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RouteGuard area="/admin">
      <AdminShell>{children}</AdminShell>
    </RouteGuard>
  );
}

import type { ReactNode } from "react";

import { AdminNav } from "@/features/admin/components/admin-nav";
import { RouteGuard } from "@/features/auth/components/route-guard";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
// The admin navigation sits inside the guard, so only a signed-in admin ever sees it.
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <RouteGuard>
      <AdminNav />
      {children}
    </RouteGuard>
  );
}

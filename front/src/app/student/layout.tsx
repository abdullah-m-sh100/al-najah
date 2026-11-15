import type { ReactNode } from "react";

import { RouteGuard } from "@/features/auth/components/route-guard";

// Client-side guard (contract §7.4): it only decides what to show. The API authorises every request again.
export default function Layout({ children }: { children: ReactNode }) {
  return <RouteGuard area="/student">{children}</RouteGuard>;
}

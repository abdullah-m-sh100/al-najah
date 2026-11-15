import type { Metadata } from "next";

import { ADMIN_COPY } from "@/features/admin/copy";
import { AdminHomeView } from "@/features/admin/components/admin-home-view";

export const metadata: Metadata = { title: ADMIN_COPY.meta.home };

export default function AdminHomePage() {
  return <AdminHomeView />;
}

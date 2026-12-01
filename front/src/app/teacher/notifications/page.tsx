import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { NotificationsView } from "@/features/notifications/components/notifications-view";

export const metadata: Metadata = { title: "الإشعارات" };

export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label="الإشعارات" />}>
      <NotificationsView />
    </Suspense>
  );
}

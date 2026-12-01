import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { StudentAnnouncementsView } from "@/features/announcements/components/student-announcements-view";

export const metadata: Metadata = { title: "إعلانات المجموعة" };

export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label="إعلانات المجموعة" />}>
      <StudentAnnouncementsView />
    </Suspense>
  );
}

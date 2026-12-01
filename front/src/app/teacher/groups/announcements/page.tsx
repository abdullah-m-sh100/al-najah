import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherAnnouncementsView } from "@/features/announcements/components/teacher-announcements-view";

export const metadata: Metadata = { title: "إعلانات المجموعة" };

export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label="إعلانات المجموعة" />}>
      <TeacherAnnouncementsView />
    </Suspense>
  );
}

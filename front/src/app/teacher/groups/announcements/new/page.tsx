import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherAnnouncementNewView } from "@/features/announcements/components/announcement-form-view";

export const metadata: Metadata = { title: "إعلان جديد" };

export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label="إعلان جديد" />}>
      <TeacherAnnouncementNewView />
    </Suspense>
  );
}

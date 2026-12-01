import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherAnnouncementEditView } from "@/features/announcements/components/announcement-form-view";

export const metadata: Metadata = { title: "تعديل الإعلان" };

export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label="تعديل الإعلان" />}>
      <TeacherAnnouncementEditView />
    </Suspense>
  );
}

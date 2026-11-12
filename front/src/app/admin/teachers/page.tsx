import type { Metadata } from "next";
import { Suspense } from "react";

import { ADMIN_COPY } from "@/features/admin/copy";
import { TeacherListView } from "@/features/admin/components/teacher-list-view";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: ADMIN_COPY.meta.teachers };

export default function AdminTeachersPage() {
  // The list reads `?status=` and `?page=`, which must sit behind a Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={<PageSpinner label={ADMIN_COPY.list.loading} />}>
      <TeacherListView />
    </Suspense>
  );
}

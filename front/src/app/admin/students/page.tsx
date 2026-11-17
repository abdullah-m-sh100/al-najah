import type { Metadata } from "next";
import { Suspense } from "react";

import { StudentListView } from "@/features/admin/components/student-list-view";
import { STUDENT_COPY } from "@/features/admin/students-copy";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: STUDENT_COPY.meta.list };

export default function AdminStudentsPage() {
  // The list reads `?status=`, `?q=` and `?page=`, which must sit behind a Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={<PageSpinner label={STUDENT_COPY.list.loading} />}>
      <StudentListView />
    </Suspense>
  );
}

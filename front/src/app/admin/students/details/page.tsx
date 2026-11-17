import type { Metadata } from "next";
import { Suspense } from "react";

import { StudentDetailsView } from "@/features/admin/components/student-details-view";
import { STUDENT_COPY } from "@/features/admin/students-copy";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: STUDENT_COPY.meta.details };

/**
 * `/admin/students/details?id=<id>` — a static route with the id in the query, read behind Suspense (the same pattern as
 * `/admin/teachers/details`: a dynamic `[id]` segment would make the root layout's `usePathname()` suspend under Cache
 * Components).
 */
export default function AdminStudentPage() {
  return (
    <Suspense fallback={<PageSpinner label={STUDENT_COPY.details.loading} />}>
      <StudentDetailsView />
    </Suspense>
  );
}

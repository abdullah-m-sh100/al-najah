import type { Metadata } from "next";
import { Suspense } from "react";

import { ADMIN_COPY } from "@/features/admin/copy";
import { TeacherDetailsView } from "@/features/admin/components/teacher-details-view";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: ADMIN_COPY.meta.teacher };

/**
 * `/admin/teachers/details?id=<id>` — a static route with the id in the query, read behind Suspense like `/login`.
 * (A dynamic `[id]` segment would make the root layout's `usePathname()` suspend under Cache Components and force a
 * Suspense boundary around the whole AuthProvider, i.e. a change to every page's shell.)
 */
export default function AdminTeacherPage() {
  return (
    <Suspense fallback={<PageSpinner label={ADMIN_COPY.details.loading} />}>
      <TeacherDetailsView />
    </Suspense>
  );
}

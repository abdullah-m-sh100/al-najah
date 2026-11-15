import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { StudentContentView } from "@/features/content/components/student-content-view";
import { CONTENT_COPY } from "@/features/content/copy";

export const metadata: Metadata = { title: CONTENT_COPY.meta.studentContent };

/** /student/groups/content?id=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={CONTENT_COPY.meta.studentContent} />}>
      <StudentContentView />
    </Suspense>
  );
}

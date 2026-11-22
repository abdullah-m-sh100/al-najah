import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { AssignmentCreateView } from "@/features/assignments/components/assignment-form-views";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";

export const metadata: Metadata = { title: ASSIGNMENT_COPY.meta.teacherAssignmentNew };

/** /teacher/groups/assignments/new?groupId=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={ASSIGNMENT_COPY.meta.teacherAssignmentNew} />}>
      <AssignmentCreateView />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { AssignmentEditView } from "@/features/assignments/components/assignment-form-views";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";

export const metadata: Metadata = { title: ASSIGNMENT_COPY.meta.teacherAssignmentEdit };

/** /teacher/groups/assignments/edit?id=<assignmentId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={ASSIGNMENT_COPY.meta.teacherAssignmentEdit} />}>
      <AssignmentEditView />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherAssignmentResultsView } from "@/features/assignments/components/teacher-assignment-results-view";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";

export const metadata: Metadata = { title: ASSIGNMENT_COPY.meta.teacherAssignmentResults };

/** /teacher/groups/assignments/results?id=<assignmentId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={ASSIGNMENT_COPY.meta.teacherAssignmentResults} />}>
      <TeacherAssignmentResultsView />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherAssignmentsView } from "@/features/assignments/components/teacher-assignments-view";
import { ASSIGNMENT_COPY } from "@/features/assignments/copy";

export const metadata: Metadata = { title: ASSIGNMENT_COPY.meta.teacherAssignments };

/** /teacher/groups/assignments?id=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={ASSIGNMENT_COPY.meta.teacherAssignments} />}>
      <TeacherAssignmentsView />
    </Suspense>
  );
}

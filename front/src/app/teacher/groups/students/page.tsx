import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { GroupStudentsView } from "@/features/memberships/components/group-students-view";
import { MEMBERSHIP_COPY } from "@/features/memberships/copy";

export const metadata: Metadata = { title: MEMBERSHIP_COPY.meta.teacherStudents };

/** `/teacher/groups/students?id=<groupId>` — a static route with the id in the query (as the details page). */
export default function TeacherGroupStudentsPage() {
  return (
    <Suspense fallback={<PageSpinner label={MEMBERSHIP_COPY.teacher.loading} />}>
      <GroupStudentsView />
    </Suspense>
  );
}

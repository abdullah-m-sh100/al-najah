import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherLessonsView } from "@/features/content/components/teacher-lessons-view";
import { CONTENT_COPY } from "@/features/content/copy";

export const metadata: Metadata = { title: CONTENT_COPY.meta.teacherLessons };

/** /teacher/groups/lessons?id=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={CONTENT_COPY.meta.teacherLessons} />}>
      <TeacherLessonsView />
    </Suspense>
  );
}

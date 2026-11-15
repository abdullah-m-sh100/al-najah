import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { StudentLessonView } from "@/features/content/components/student-lesson-view";
import { CONTENT_COPY } from "@/features/content/copy";

export const metadata: Metadata = { title: CONTENT_COPY.meta.studentLesson };

/** /student/lessons/view?id=<lessonId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={CONTENT_COPY.meta.studentLesson} />}>
      <StudentLessonView />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { LessonCreateView } from "@/features/content/components/lesson-create-view";
import { CONTENT_COPY } from "@/features/content/copy";

export const metadata: Metadata = { title: CONTENT_COPY.meta.teacherLessonNew };

/** /teacher/groups/lessons/new?groupId=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={CONTENT_COPY.meta.teacherLessonNew} />}>
      <LessonCreateView />
    </Suspense>
  );
}

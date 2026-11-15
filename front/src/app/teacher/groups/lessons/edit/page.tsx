import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { LessonEditorView } from "@/features/content/components/lesson-editor-view";
import { CONTENT_COPY } from "@/features/content/copy";

export const metadata: Metadata = { title: CONTENT_COPY.meta.teacherLessonEdit };

/** /teacher/groups/lessons/edit?id=<lessonId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={CONTENT_COPY.meta.teacherLessonEdit} />}>
      <LessonEditorView />
    </Suspense>
  );
}

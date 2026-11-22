import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherQaThreadView } from "@/features/qa/components/thread-views";
import { QA_COPY } from "@/features/qa/copy";

export const metadata: Metadata = { title: QA_COPY.meta.teacherQaThread };

/** /teacher/groups/qa/thread?id=<threadId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={QA_COPY.meta.teacherQaThread} />}>
      <TeacherQaThreadView />
    </Suspense>
  );
}

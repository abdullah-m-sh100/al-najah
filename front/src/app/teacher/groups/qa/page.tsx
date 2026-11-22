import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { TeacherQaView } from "@/features/qa/components/qa-list-views";
import { QA_COPY } from "@/features/qa/copy";

export const metadata: Metadata = { title: QA_COPY.meta.teacherQa };

/** /teacher/groups/qa?id=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={QA_COPY.meta.teacherQa} />}>
      <TeacherQaView />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { GROUPS_COPY } from "@/features/groups/copy";
import { GroupDetailsView } from "@/features/groups/components/group-details-view";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: GROUPS_COPY.meta.details };

/** `/teacher/groups/details?id=<id>` — a static route with the id in the query (as `/admin/teachers/details`). */
export default function TeacherGroupDetailsPage() {
  return (
    <Suspense fallback={<PageSpinner label={GROUPS_COPY.details.loading} />}>
      <GroupDetailsView />
    </Suspense>
  );
}

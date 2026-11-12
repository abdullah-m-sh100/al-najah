import type { Metadata } from "next";
import { Suspense } from "react";

import { GROUPS_COPY } from "@/features/groups/copy";
import { GroupListView } from "@/features/groups/components/group-list-view";
import { PageSpinner } from "@/features/auth/components/route-guard";

export const metadata: Metadata = { title: GROUPS_COPY.meta.list };

export default function TeacherGroupsPage() {
  // The list reads `?page=`, which must sit behind a Suspense boundary while the page is prerendered.
  return (
    <Suspense fallback={<PageSpinner label={GROUPS_COPY.list.loading} />}>
      <GroupListView />
    </Suspense>
  );
}

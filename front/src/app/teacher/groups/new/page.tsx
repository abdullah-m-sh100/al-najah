import type { Metadata } from "next";

import { GROUPS_COPY } from "@/features/groups/copy";
import { GroupCreateForm } from "@/features/groups/components/group-create-form";

export const metadata: Metadata = { title: GROUPS_COPY.meta.create };

export default function NewTeacherGroupPage() {
  return <GroupCreateForm />;
}

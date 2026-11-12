import type { Metadata } from "next";

import { ButtonLink } from "@/components/ui";
import { COPY } from "@/features/auth/copy";
import { RoleHomePlaceholder } from "@/features/auth/components/role-home-placeholder";
import { GROUPS_COPY } from "@/features/groups/copy";
import { GROUP_ROUTES } from "@/features/groups/groups";

export const metadata: Metadata = { title: COPY.meta.teacher };

export default function TeacherHomePage() {
  return (
    <RoleHomePlaceholder title={COPY.homes.teacherTitle} body={COPY.homes.teacherBody}>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href={GROUP_ROUTES.list} className="min-h-11">
          {GROUPS_COPY.home.manage}
        </ButtonLink>
        <ButtonLink href={GROUP_ROUTES.create} variant="outline" className="min-h-11">
          {GROUPS_COPY.home.create}
        </ButtonLink>
      </div>
    </RoleHomePlaceholder>
  );
}

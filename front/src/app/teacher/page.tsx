import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { RoleHomePlaceholder } from "@/features/auth/components/role-home-placeholder";

export const metadata: Metadata = { title: COPY.meta.teacher };

export default function TeacherHomePage() {
  return <RoleHomePlaceholder title={COPY.homes.teacherTitle} body={COPY.homes.teacherBody} />;
}

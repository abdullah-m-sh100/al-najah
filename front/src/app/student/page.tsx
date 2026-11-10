import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { RoleHomePlaceholder } from "@/features/auth/components/role-home-placeholder";

export const metadata: Metadata = { title: COPY.meta.student };

export default function StudentHomePage() {
  return <RoleHomePlaceholder title={COPY.homes.studentTitle} body={COPY.homes.studentBody} />;
}

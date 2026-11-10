import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { RoleHomePlaceholder } from "@/features/auth/components/role-home-placeholder";

export const metadata: Metadata = { title: COPY.meta.admin };

export default function AdminHomePage() {
  return <RoleHomePlaceholder title={COPY.homes.adminTitle} body={COPY.homes.adminBody} />;
}

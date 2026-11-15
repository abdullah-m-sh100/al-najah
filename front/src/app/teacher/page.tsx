import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { TeacherHomeView } from "@/features/groups/components/teacher-home-view";

export const metadata: Metadata = { title: COPY.meta.teacher };

export default function TeacherHomePage() {
  return <TeacherHomeView />;
}

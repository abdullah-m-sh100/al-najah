import type { Metadata } from "next";

import { StudentDashboard } from "@/features/memberships/components/student-dashboard";
import { MEMBERSHIP_COPY } from "@/features/memberships/copy";

export const metadata: Metadata = { title: MEMBERSHIP_COPY.meta.student };

/** `/student` — the approved student's dashboard (Sprint 3 §P): own memberships, join by code, leave. */
export default function StudentHomePage() {
  return <StudentDashboard />;
}

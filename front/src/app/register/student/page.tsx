import type { Metadata } from "next";

import { RegisterStudentView } from "@/features/auth/components/register-student-view";
import { STUDENT_COPY } from "@/features/auth/student-copy";

export const metadata: Metadata = { title: STUDENT_COPY.meta.register };

export default function RegisterStudentPage() {
  return <RegisterStudentView />;
}

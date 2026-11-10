import type { Metadata } from "next";

import { COPY } from "@/features/auth/copy";
import { RegisterTeacherView } from "@/features/auth/components/register-teacher-form";

export const metadata: Metadata = { title: COPY.meta.register };

export default function RegisterTeacherPage() {
  return <RegisterTeacherView />;
}

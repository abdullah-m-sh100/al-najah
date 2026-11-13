import type { Metadata } from "next";

import { CheckEmailView } from "@/features/auth/components/check-email-view";
import { STUDENT_COPY } from "@/features/auth/student-copy";

export const metadata: Metadata = { title: STUDENT_COPY.meta.checkEmail };

/** Same page as the teacher one; the resend keeps the student role of the open challenge (Sprint 3 §P). */
export default function StudentCheckEmailPage() {
  return <CheckEmailView steps={STUDENT_COPY.checkEmail.steps} />;
}

import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { StudentQuizResultView } from "@/features/quizzes/components/student-quiz-result-view";
import { QUIZ_COPY } from "@/features/quizzes/copy";

export const metadata: Metadata = { title: QUIZ_COPY.meta.studentQuizResult };

/** /student/quizzes/result?id=<quizId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={QUIZ_COPY.meta.studentQuizResult} />}>
      <StudentQuizResultView />
    </Suspense>
  );
}

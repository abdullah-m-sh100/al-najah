import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { StudentQuizTakeView } from "@/features/quizzes/components/student-quiz-take-view";
import { QUIZ_COPY } from "@/features/quizzes/copy";

export const metadata: Metadata = { title: QUIZ_COPY.meta.studentQuizTake };

/** /student/quizzes/take?id=<quizId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={QUIZ_COPY.meta.studentQuizTake} />}>
      <StudentQuizTakeView />
    </Suspense>
  );
}

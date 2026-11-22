import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSpinner } from "@/features/auth/components/route-guard";
import { QuizCreateView } from "@/features/quizzes/components/quiz-form-views";
import { QUIZ_COPY } from "@/features/quizzes/copy";

export const metadata: Metadata = { title: QUIZ_COPY.meta.teacherQuizNew };

/** /teacher/groups/quizzes/new?groupId=<groupId> — a static route with the id in the query (Cache Components convention of the project). */
export default function Page() {
  return (
    <Suspense fallback={<PageSpinner label={QUIZ_COPY.meta.teacherQuizNew} />}>
      <QuizCreateView />
    </Suspense>
  );
}

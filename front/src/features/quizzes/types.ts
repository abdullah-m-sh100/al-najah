/**
 * Online quizzes — mirror of `back/docs/contracts/sprint5-quizzes-contract.md` §10 (and `quiz.mapper.ts`). Only fields
 * the API returns exist here. The ANSWER KEY (`correctOptionId`) is part of the teacher question and of a student's
 * RELEASED result review only: there is no student type that carries it elsewhere.
 */

export type QuizStatus = "draft" | "published";
export type QuestionType = "mcq" | "true_false";
export type ResultRelease = "immediate" | "after_close";
export type Availability = "scheduled" | "open" | "closed";
export type AttemptStatus = "in_progress" | "submitted";
export type AttemptState = "none" | AttemptStatus;
export type FinalizedBy = "student" | "deadline";

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface QuizOption {
  id: string;
  text: string;
}

export interface StudentQuestion {
  id: string;
  type: QuestionType;
  text: string;
  options: QuizOption[];
  points: number;
}

export interface TeacherQuestion extends StudentQuestion {
  correctOptionId: string;
}

export interface Participation {
  started: number;
  submitted: number;
}

export interface TeacherQuizSummary {
  id: string;
  title: string;
  description: string | null;
  status: QuizStatus;
  revision: number;
  locked: boolean;
  questionCount: number;
  totalPoints: number;
  opensAt: string | null;
  closesAt: string | null;
  durationMinutes: number | null;
  resultRelease: ResultRelease;
  availability: Availability;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  participation: Participation;
}

export interface TeacherQuiz extends TeacherQuizSummary {
  questions: TeacherQuestion[];
  members: number;
}

export interface TeacherQuizListResponse {
  group: { id: string; name: string };
  quizzes: TeacherQuizSummary[];
  pagination: Pagination;
}

export interface TeacherQuizResponse {
  quiz: TeacherQuiz;
  group: { id: string; name: string };
}

export interface Grade {
  earnedPoints: number;
  maxPoints: number;
  percent: number;
}

export interface ReviewItem {
  questionId: string;
  type: QuestionType;
  text: string;
  options: QuizOption[];
  points: number;
  selectedOptionId: string | null;
  correctOptionId: string;
  correct: boolean;
  earnedPoints: number;
}

export interface TeacherAttemptRow {
  id: string;
  student: { fullName: string };
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  finalizedBy: FinalizedBy | null;
  result: Grade | null;
}

export interface TeacherAttemptListResponse {
  quiz: { id: string; title: string; totalPoints: number };
  attempts: TeacherAttemptRow[];
  pagination: Pagination;
  participation: Participation & { members: number };
}

export interface TeacherAttemptDetail {
  quiz: { id: string; title: string; totalPoints: number };
  attempt: TeacherAttemptRow;
  result: Grade | null;
  review: ReviewItem[];
}

export interface StudentQuizSummary {
  id: string;
  title: string;
  description: string | null;
  opensAt: string | null;
  closesAt: string | null;
  durationMinutes: number | null;
  resultRelease: ResultRelease;
  availability: Availability;
  questionCount: number;
  totalPoints: number;
  attempt: { state: AttemptState; deadlineAt: string | null; resultReleased: boolean };
  /** Present ONLY when the result is released. */
  result: Grade | null;
}

export interface StudentQuizListResponse {
  group: { id: string; name: string };
  quizzes: StudentQuizSummary[];
  pagination: Pagination;
}

export interface StudentQuizDetail extends StudentQuizSummary {
  group: { id: string; name: string };
}

export interface AttemptPayload {
  quiz: { id: string; title: string; description: string | null; durationMinutes: number | null };
  attempt: { status: AttemptStatus; startedAt: string; deadlineAt: string | null; revision: number; answers: Array<{ questionId: string; optionId: string }> };
  questions: StudentQuestion[];
  serverNow: string;
}

export interface StartResponse extends AttemptPayload {
  outcome: "created" | "resumed";
}

export interface SaveResponse {
  revision: number;
  savedAt: string;
}

export interface SubmitResponse {
  quizId: string;
  submittedAt: string;
  result: Grade | null;
  resultReleased: boolean;
}

export interface StudentResult {
  released: boolean;
  resultRelease: ResultRelease;
  availableAt: string | null;
  submittedAt: string | null;
  finalizedBy: FinalizedBy | null;
  result: (Grade & { review: ReviewItem[] }) | null;
}

/** The body a teacher sends (create) — update adds `revision`. Mirrors `quiz.schemas.ts`. */
export type QuestionBody =
  | { type: "mcq"; text: string; options: Array<{ text: string }>; correctIndex: number; points: number }
  | { type: "true_false"; text: string; correct: boolean; points: number };

export interface QuizBody {
  title: string;
  description: string | null;
  opensAt: string | null;
  closesAt: string | null;
  durationMinutes: number | null;
  resultRelease: ResultRelease;
  questions: QuestionBody[];
}

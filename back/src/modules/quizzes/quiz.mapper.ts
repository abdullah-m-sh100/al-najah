import type { Types } from "mongoose";

import type { AttemptStatus, FinalizedBy, QuestionType, QuizStatus, ResultRelease } from "./quiz.constants.js";
import type { Availability } from "./quiz-rules.js";
import { availabilityOf, resultReleased } from "./quiz-rules.js";
import type { QuizAttemptLean } from "./models/quiz-attempt.model.js";
import type { QuizLean, QuizQuestion } from "./models/quiz.model.js";

/**
 * The only shapes quizzes leave the server in (contract §10, §11): explicit allow-lists. Never returned: `teacherId`,
 * `groupId` of attempts, other students' data, `schemaVersion`, `__v`. The ANSWER KEY (`correctOptionId`) appears only in
 * teacher DTOs and in a student's RELEASED result review — there is no student DTO that carries it otherwise.
 */

export interface OptionDto {
  id: string;
  text: string;
}

export interface StudentQuestionDto {
  id: string;
  type: QuestionType;
  text: string;
  options: OptionDto[];
  points: number;
}

export interface TeacherQuestionDto extends StudentQuestionDto {
  correctOptionId: string;
}

export interface Participation {
  started: number;
  submitted: number;
}

export interface TeacherQuizSummaryDto {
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

export interface TeacherQuizDto extends TeacherQuizSummaryDto {
  questions: TeacherQuestionDto[];
  /** Approved members of the group right now (for "who has not started"). */
  members: number;
}

export type AttemptState = "none" | AttemptStatus;

export interface GradeDto {
  earnedPoints: number;
  maxPoints: number;
  percent: number;
}

export interface StudentQuizSummaryDto {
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
  /** Present ONLY when the result is released (Q-7). */
  result: GradeDto | null;
}

export interface ReviewItemDto {
  questionId: string;
  type: QuestionType;
  text: string;
  options: OptionDto[];
  points: number;
  selectedOptionId: string | null;
  correctOptionId: string;
  correct: boolean;
  earnedPoints: number;
}

export interface AttemptPayloadDto {
  quiz: { id: string; title: string; description: string | null; durationMinutes: number | null };
  attempt: { status: AttemptStatus; startedAt: string; deadlineAt: string | null; revision: number; answers: Array<{ questionId: string; optionId: string }> };
  questions: StudentQuestionDto[];
  serverNow: string;
}

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

export function toOptions(question: QuizQuestion): OptionDto[] {
  return question.options.map((o) => ({ id: o.id.toString(), text: o.text }));
}

export function toStudentQuestion(q: QuizQuestion): StudentQuestionDto {
  return { id: q.id.toString(), type: q.type, text: q.text, options: toOptions(q), points: q.points };
}

export function toTeacherQuestion(q: QuizQuestion): TeacherQuestionDto {
  return { ...toStudentQuestion(q), correctOptionId: q.correctOptionId.toString() };
}

export function toTeacherQuizSummary(quiz: QuizLean, participation: Participation, at: Date): TeacherQuizSummaryDto {
  return {
    id: quiz._id.toString(),
    title: quiz.title,
    description: quiz.description,
    status: quiz.status,
    revision: quiz.revision,
    locked: quiz.lockedAt !== null,
    questionCount: quiz.questions.length,
    totalPoints: quiz.totalPoints,
    opensAt: iso(quiz.opensAt),
    closesAt: iso(quiz.closesAt),
    durationMinutes: quiz.durationMinutes,
    resultRelease: quiz.resultRelease,
    availability: availabilityOf(quiz, at),
    publishedAt: iso(quiz.publishedAt),
    createdAt: quiz.createdAt.toISOString(),
    updatedAt: quiz.updatedAt.toISOString(),
    participation,
  };
}

export function toTeacherQuiz(quiz: QuizLean, participation: Participation, members: number, at: Date): TeacherQuizDto {
  return { ...toTeacherQuizSummary(quiz, participation, at), questions: quiz.questions.map(toTeacherQuestion), members };
}

export function toGrade(attempt: QuizAttemptLean): GradeDto | null {
  if (attempt.status !== "submitted" || attempt.earnedPoints === null || attempt.maxPoints === null || attempt.percent === null) return null;
  return { earnedPoints: attempt.earnedPoints, maxPoints: attempt.maxPoints, percent: attempt.percent };
}

export function toStudentQuizSummary(quiz: QuizLean, attempt: QuizAttemptLean | null, at: Date): StudentQuizSummaryDto {
  const finalized = attempt?.status === "submitted";
  const released = attempt !== null && resultReleased(quiz.resultRelease, finalized, quiz.closesAt, at);
  return {
    id: quiz._id.toString(),
    title: quiz.title,
    description: quiz.description,
    opensAt: iso(quiz.opensAt),
    closesAt: iso(quiz.closesAt),
    durationMinutes: quiz.durationMinutes,
    resultRelease: quiz.resultRelease,
    availability: availabilityOf(quiz, at),
    questionCount: quiz.questions.length,
    totalPoints: quiz.totalPoints,
    attempt: { state: attempt ? attempt.status : "none", deadlineAt: iso(attempt?.deadlineAt ?? null), resultReleased: released },
    result: released && attempt ? toGrade(attempt) : null,
  };
}

export function toAttemptPayload(quiz: QuizLean, attempt: QuizAttemptLean, at: Date): AttemptPayloadDto {
  return {
    quiz: { id: quiz._id.toString(), title: quiz.title, description: quiz.description, durationMinutes: quiz.durationMinutes },
    attempt: {
      status: attempt.status,
      startedAt: attempt.startedAt.toISOString(),
      deadlineAt: iso(attempt.deadlineAt),
      revision: attempt.revision,
      answers: attempt.answers.map((a) => ({ questionId: a.questionId.toString(), optionId: a.optionId.toString() })),
    },
    questions: quiz.questions.map(toStudentQuestion),
    serverNow: at.toISOString(),
  };
}

/** The per-question review of a FINALISED attempt (the caller decides who may see it: the teacher, or a released result). */
export function toReview(quiz: QuizLean, attempt: QuizAttemptLean): ReviewItemDto[] {
  const chosen = new Map<string, Types.ObjectId>(attempt.answers.map((a) => [a.questionId.toString(), a.optionId]));
  return quiz.questions.map((q) => {
    const selected = chosen.get(q.id.toString()) ?? null;
    const correct = selected !== null && selected.toString() === q.correctOptionId.toString();
    return {
      questionId: q.id.toString(),
      type: q.type,
      text: q.text,
      options: toOptions(q),
      points: q.points,
      selectedOptionId: selected ? selected.toString() : null,
      correctOptionId: q.correctOptionId.toString(),
      correct,
      earnedPoints: correct ? q.points : 0,
    };
  });
}

export interface TeacherAttemptRowDto {
  id: string;
  student: { fullName: string };
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  finalizedBy: FinalizedBy | null;
  result: GradeDto | null;
}

export function toTeacherAttemptRow(attempt: QuizAttemptLean, fullName: string): TeacherAttemptRowDto {
  return {
    id: attempt._id.toString(),
    student: { fullName },
    status: attempt.status,
    startedAt: attempt.startedAt.toISOString(),
    submittedAt: iso(attempt.submittedAt),
    finalizedBy: attempt.finalizedBy,
    result: toGrade(attempt),
  };
}

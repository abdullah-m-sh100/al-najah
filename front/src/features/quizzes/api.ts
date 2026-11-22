import { apiRequest } from "@/lib/api-client";

import { studentQuizzesApiPath, teacherAttemptsApiPath, teacherQuizzesApiPath } from "./quizzes";
import type {
  AttemptPayload,
  QuizBody,
  SaveResponse,
  StartResponse,
  StudentQuizDetail,
  StudentQuizListResponse,
  StudentResult,
  SubmitResponse,
  TeacherAttemptDetail,
  TeacherAttemptListResponse,
  TeacherQuiz,
  TeacherQuizListResponse,
  TeacherQuizResponse,
} from "./types";

/**
 * The quiz endpoints (Sprint 5 contract §10) on the existing client: cookie session, JSON writes, `ApiRequestError`.
 * No state-changing request is ever retried automatically: the callers decide, and say so in Arabic.
 */

const opt = (signal?: AbortSignal) => (signal ? { signal } : {});
const enc = encodeURIComponent;

// ----------------------------------------------------------------- teacher
export const listTeacherQuizzes = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<TeacherQuizListResponse>(teacherQuizzesApiPath(groupId, page), opt(signal));

export const createQuiz = (groupId: string, body: QuizBody) => apiRequest<{ quiz: TeacherQuiz }>(`/teacher/groups/${enc(groupId)}/quizzes`, { method: "POST", body });

export const getTeacherQuiz = (id: string, signal?: AbortSignal) => apiRequest<TeacherQuizResponse>(`/teacher/quizzes/${enc(id)}`, opt(signal));

export const updateQuiz = (id: string, revision: number, body: QuizBody) => apiRequest<{ quiz: TeacherQuiz }>(`/teacher/quizzes/${enc(id)}/update`, { method: "POST", body: { revision, ...body } });

export const publishQuiz = (id: string, revision: number) => apiRequest<{ quiz: TeacherQuiz }>(`/teacher/quizzes/${enc(id)}/publish`, { method: "POST", body: { revision } });

export const listTeacherAttempts = (quizId: string, page: number, signal?: AbortSignal) => apiRequest<TeacherAttemptListResponse>(teacherAttemptsApiPath(quizId, page), opt(signal));

export const getTeacherAttempt = (quizId: string, attemptId: string, signal?: AbortSignal) =>
  apiRequest<TeacherAttemptDetail>(`/teacher/quizzes/${enc(quizId)}/attempts/${enc(attemptId)}`, opt(signal));

// ----------------------------------------------------------------- student
export const listStudentQuizzes = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<StudentQuizListResponse>(studentQuizzesApiPath(groupId, page), opt(signal));

export const getStudentQuiz = (id: string, signal?: AbortSignal) => apiRequest<{ quiz: StudentQuizDetail }>(`/student/quizzes/${enc(id)}`, opt(signal));

export const startAttempt = (id: string) => apiRequest<StartResponse>(`/student/quizzes/${enc(id)}/start`, { method: "POST" });

export const getAttempt = (id: string, signal?: AbortSignal) => apiRequest<AttemptPayload>(`/student/quizzes/${enc(id)}/attempt`, opt(signal));

export const saveAnswers = (id: string, revision: number, answers: Array<{ questionId: string; optionId: string }>) =>
  apiRequest<SaveResponse>(`/student/quizzes/${enc(id)}/attempt/answers`, { method: "POST", body: { revision, answers } });

export const submitAttempt = (id: string, revision: number, answers: Array<{ questionId: string; optionId: string }>) =>
  apiRequest<SubmitResponse>(`/student/quizzes/${enc(id)}/attempt/submit`, { method: "POST", body: { revision, answers } });

export const getStudentResult = (id: string, signal?: AbortSignal) => apiRequest<StudentResult>(`/student/quizzes/${enc(id)}/result`, opt(signal));

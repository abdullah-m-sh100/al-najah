import { apiRequest } from "@/lib/api-client";

import { studentThreadApiPath, studentThreadsApiPath, teacherThreadApiPath, teacherThreadsApiPath } from "./qa";
import type { QaPost, QaThreadSummary, ThreadListResponse, ThreadViewResponse } from "./types";

/**
 * The private Q&A endpoints (Sprint 6 contract §10) on the existing client: cookie session, JSON writes, `ApiRequestError`.
 * No state-changing request is ever retried automatically: a retry could duplicate a message, so the callers decide.
 */

const opt = (signal?: AbortSignal) => (signal ? { signal } : {});
const enc = encodeURIComponent;

// ----------------------------------------------------------------- student
export const listStudentThreads = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<ThreadListResponse>(studentThreadsApiPath(groupId, page), opt(signal));
export const startStudentThread = (groupId: string, title: string, body: string) => apiRequest<ThreadViewResponse>("/student/qa/threads", { method: "POST", body: { groupId, title, body } });
export const getStudentThread = (id: string, page: number, signal?: AbortSignal) => apiRequest<ThreadViewResponse>(studentThreadApiPath(id, page), opt(signal));
export const studentReply = (threadId: string, body: string) => apiRequest<{ post: QaPost }>(`/student/qa/threads/${enc(threadId)}/posts`, { method: "POST", body: { body } });
export const studentEditPost = (postId: string, revision: number, body: string) => apiRequest<{ post: QaPost }>(`/student/qa/posts/${enc(postId)}/update`, { method: "POST", body: { revision, body } });
export const studentDeletePost = (postId: string) => apiRequest<{ post: QaPost }>(`/student/qa/posts/${enc(postId)}/delete`, { method: "POST" });
export const studentDeleteThread = (threadId: string) => apiRequest<{ thread: QaThreadSummary }>(`/student/qa/threads/${enc(threadId)}/delete`, { method: "POST" });

// ----------------------------------------------------------------- teacher
export const listTeacherThreads = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<ThreadListResponse>(teacherThreadsApiPath(groupId, page), opt(signal));
export const startTeacherThread = (groupId: string, membershipId: string, title: string, body: string) =>
  apiRequest<ThreadViewResponse>(`/teacher/groups/${enc(groupId)}/qa/threads`, { method: "POST", body: { membershipId, title, body } });
export const getTeacherThread = (id: string, page: number, signal?: AbortSignal) => apiRequest<ThreadViewResponse>(teacherThreadApiPath(id, page), opt(signal));
export const teacherReply = (threadId: string, body: string) => apiRequest<{ post: QaPost }>(`/teacher/qa/threads/${enc(threadId)}/posts`, { method: "POST", body: { body } });
export const teacherEditPost = (postId: string, revision: number, body: string) => apiRequest<{ post: QaPost }>(`/teacher/qa/posts/${enc(postId)}/update`, { method: "POST", body: { revision, body } });
export const teacherDeletePost = (postId: string) => apiRequest<{ post: QaPost }>(`/teacher/qa/posts/${enc(postId)}/delete`, { method: "POST" });
export const teacherDeleteThread = (threadId: string) => apiRequest<{ thread: QaThreadSummary }>(`/teacher/qa/threads/${enc(threadId)}/delete`, { method: "POST" });

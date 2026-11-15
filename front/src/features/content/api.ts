import { API_ERROR_CODES, type ApiErrorCode } from "@/features/auth/types";
import { apiRequest, ApiRequestError, normalizeDetails } from "@/lib/api-client";
import { env } from "@/lib/env";

import { fileApiPath, studentLessonsApiPath, teacherLessonsApiPath, uploadApiPath } from "./content";
import type { Attachment, StudentLesson, StudentLessonListResponse, TeacherLesson, TeacherLessonListResponse, TeacherLessonResponse } from "./types";

/**
 * The content endpoints (Sprint 4 contract §9) on the existing client: cookie session, JSON writes, `ApiRequestError`.
 * No state-changing request is ever retried automatically.
 */

const opt = (signal?: AbortSignal) => (signal ? { signal } : {});

export const listTeacherLessons = (groupId: string, page: number, signal?: AbortSignal) =>
  apiRequest<TeacherLessonListResponse>(teacherLessonsApiPath(groupId, page), opt(signal));

export const createLesson = (groupId: string, body: { title: string; description: string | null }) =>
  apiRequest<{ lesson: TeacherLesson }>(`/teacher/groups/${encodeURIComponent(groupId)}/lessons`, { method: "POST", body });

export const getTeacherLesson = (id: string, signal?: AbortSignal) => apiRequest<TeacherLessonResponse>(`/teacher/lessons/${encodeURIComponent(id)}`, opt(signal));

const lessonAction = <T>(id: string, action: string, body: unknown) => apiRequest<T>(`/teacher/lessons/${encodeURIComponent(id)}/${action}`, { method: "POST", body });

export const updateLesson = (id: string, body: { revision: number; title: string; description: string | null }) => lessonAction<{ lesson: TeacherLesson }>(id, "update", body);
export const publishLesson = (id: string, revision: number) => lessonAction<{ lesson: TeacherLesson }>(id, "publish", { revision });
export const unpublishLesson = (id: string, revision: number) => lessonAction<{ lesson: TeacherLesson }>(id, "unpublish", { revision });
export const deleteLesson = (id: string, revision: number) => lessonAction<null>(id, "delete", { revision });
export const moveLesson = (id: string, direction: "up" | "down", orderVersion: number) => lessonAction<{ orderVersion: number }>(id, "move", { direction, orderVersion });
export const addVideo = (id: string, body: { title: string; url: string }) => lessonAction<{ attachment: Attachment }>(id, "attachments/video", body);
export const deleteAttachment = (id: string) => apiRequest<null>(`/teacher/attachments/${encodeURIComponent(id)}/delete`, { method: "POST" });

export const listStudentLessons = (groupId: string, page: number, signal?: AbortSignal) =>
  apiRequest<StudentLessonListResponse>(studentLessonsApiPath(groupId, page), opt(signal));
export const getStudentLesson = (id: string, signal?: AbortSignal) => apiRequest<{ lesson: StudentLesson }>(`/student/lessons/${encodeURIComponent(id)}`, opt(signal));

/** The authorised file URL (API origin, cookie session). Opened in a new tab or downloaded; never stored. */
export const fileUrl = (side: "teacher" | "student", attachmentId: string, download: boolean) => `${env.apiBaseUrl}${fileApiPath(side, attachmentId, download)}`;

const isCode = (value: unknown): value is ApiErrorCode => typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);

/**
 * Raw-binary PDF upload with REAL progress (XHR `upload.onprogress`; `fetch` cannot report upload progress). One request;
 * never retried. Resolves with the created attachment, rejects with `ApiRequestError` (status 0 / NETWORK_ERROR when the
 * connection broke — the outcome is then unknown and the UI says so).
 */
export function uploadPdf(lessonId: string, title: string, file: File, onProgress: (loaded: number, total: number) => void): { promise: Promise<Attachment>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<Attachment>((resolve, reject) => {
    xhr.open("POST", `${env.apiBaseUrl}${uploadApiPath(lessonId, title, file.name)}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/pdf");
    xhr.setRequestHeader("Accept", "application/json");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded, event.total);
    };
    xhr.onerror = () => reject(new ApiRequestError(0, "NETWORK_ERROR", "The server could not be reached"));
    xhr.onabort = () => reject(new ApiRequestError(0, "NETWORK_ERROR", "The upload was cancelled"));
    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        // not JSON
      }
      const body = payload as { success?: boolean; data?: { attachment?: Attachment }; error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.success === true && body.data?.attachment) return resolve(body.data.attachment);
      const code = isCode(body?.error?.code) ? body.error.code : "INTERNAL_SERVER_ERROR";
      reject(new ApiRequestError(xhr.status, code, typeof body?.error?.message === "string" ? body.error.message : "", normalizeDetails(code, body?.error?.details)));
    };
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

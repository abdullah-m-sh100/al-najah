import { API_ERROR_CODES, type ApiErrorCode } from "@/features/auth/types";
import { apiRequest, ApiRequestError, normalizeDetails } from "@/lib/api-client";
import { env } from "@/lib/env";

import { studentAssignmentsApiPath, studentSubmissionFilePath, submissionUploadPath, teacherAssignmentsApiPath, teacherSubmissionFilePath, teacherSubmissionsApiPath } from "./assignments";
import type {
  AssignmentBody,
  GradeBody,
  StudentAssignment,
  StudentAssignmentListResponse,
  StudentSubmission,
  TeacherAssignment,
  TeacherAssignmentListResponse,
  TeacherAssignmentResponse,
  TeacherSubmission,
  TeacherSubmissionListResponse,
  TeacherSubmissionResponse,
} from "./types";

/**
 * The assignment endpoints (Sprint 6 contract §10) on the existing client: cookie session, JSON writes, `ApiRequestError`.
 * No state-changing request is ever retried automatically: the callers decide, and say so in Arabic.
 */

const opt = (signal?: AbortSignal) => (signal ? { signal } : {});
const enc = encodeURIComponent;

// ----------------------------------------------------------------- teacher
export const listTeacherAssignments = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<TeacherAssignmentListResponse>(teacherAssignmentsApiPath(groupId, page), opt(signal));

export const createAssignment = (groupId: string, body: AssignmentBody) => apiRequest<{ assignment: TeacherAssignment }>(`/teacher/groups/${enc(groupId)}/assignments`, { method: "POST", body });

export const getTeacherAssignment = (id: string, signal?: AbortSignal) => apiRequest<TeacherAssignmentResponse>(`/teacher/assignments/${enc(id)}`, opt(signal));

export const updateAssignment = (id: string, revision: number, body: AssignmentBody) =>
  apiRequest<{ assignment: TeacherAssignment }>(`/teacher/assignments/${enc(id)}/update`, { method: "POST", body: { revision, ...body } });

export const publishAssignment = (id: string, revision: number) => apiRequest<{ assignment: TeacherAssignment }>(`/teacher/assignments/${enc(id)}/publish`, { method: "POST", body: { revision } });

export const listTeacherSubmissions = (assignmentId: string, page: number, signal?: AbortSignal) => apiRequest<TeacherSubmissionListResponse>(teacherSubmissionsApiPath(assignmentId, page), opt(signal));

export const getTeacherSubmission = (assignmentId: string, submissionId: string, signal?: AbortSignal) =>
  apiRequest<TeacherSubmissionResponse>(`/teacher/assignments/${enc(assignmentId)}/submissions/${enc(submissionId)}`, opt(signal));

export const gradeSubmission = (assignmentId: string, submissionId: string, body: GradeBody) =>
  apiRequest<{ submission: TeacherSubmission }>(`/teacher/assignments/${enc(assignmentId)}/submissions/${enc(submissionId)}/grade`, { method: "POST", body });

/** The authorised PDF URL (API origin, cookie session). Opened in a new tab or downloaded; never stored. */
export const teacherFileUrl = (assignmentId: string, submissionId: string, download: boolean) => `${env.apiBaseUrl}${teacherSubmissionFilePath(assignmentId, submissionId, download)}`;
export const studentFileUrl = (assignmentId: string, download: boolean) => `${env.apiBaseUrl}${studentSubmissionFilePath(assignmentId, download)}`;

// ----------------------------------------------------------------- student
export const listStudentAssignments = (groupId: string, page: number, signal?: AbortSignal) => apiRequest<StudentAssignmentListResponse>(studentAssignmentsApiPath(groupId, page), opt(signal));

export const getStudentAssignment = (id: string, signal?: AbortSignal) => apiRequest<{ assignment: StudentAssignment }>(`/student/assignments/${enc(id)}`, opt(signal));

/** The text component: `revision: 0` creates the submission, otherwise it replaces with the revision the page read. */
export const submitText = (id: string, revision: number, text: string | null) =>
  apiRequest<{ submission: StudentSubmission }>(`/student/assignments/${enc(id)}/submission`, { method: "POST", body: { revision, text } });

const isCode = (value: unknown): value is ApiErrorCode => typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);

/**
 * Raw-binary PDF submission with REAL progress (XHR `upload.onprogress`; `fetch` cannot report upload progress). One request;
 * never retried. Resolves with the saved submission, rejects with `ApiRequestError` (status 0 / NETWORK_ERROR when the
 * connection broke — the outcome is then unknown and the UI says so).
 */
export function uploadSubmissionPdf(assignmentId: string, revision: number, file: File, onProgress: (loaded: number, total: number) => void): { promise: Promise<StudentSubmission>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<StudentSubmission>((resolve, reject) => {
    xhr.open("POST", `${env.apiBaseUrl}${submissionUploadPath(assignmentId, revision, file.name)}`);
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
      const body = payload as { success?: boolean; data?: { submission?: StudentSubmission }; error?: { code?: unknown; message?: unknown; details?: unknown } } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.success === true && body.data?.submission) return resolve(body.data.submission);
      const code = isCode(body?.error?.code) ? body.error.code : "INTERNAL_SERVER_ERROR";
      reject(new ApiRequestError(xhr.status, code, typeof body?.error?.message === "string" ? body.error.message : "", normalizeDetails(code, body?.error?.details)));
    };
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

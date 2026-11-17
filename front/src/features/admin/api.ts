import { apiRequest } from "@/lib/api-client";

import { studentApiPath, studentListApiPath, studentMembershipsApiPath, type MembershipFilter, type StudentListQuery } from "./students";
import { listApiPath, summaryApiPath, teacherApiPath, type ListQuery } from "./teachers";
import type {
  RejectTeacherRequest,
  StudentListResponse,
  StudentMembershipsResponse,
  StudentResponse,
  TeacherListResponse,
  TeacherListStatus,
  TeacherResponse,
} from "./types";

/**
 * One thin function per endpoint of the Sprint 2 teacher-approval contract (§4), on the existing client: the session
 * cookie travels by itself (`credentials: "include"`), writes send JSON, failures throw `ApiRequestError`.
 * Decisions are never retried automatically.
 */

export const listTeachers = (query: ListQuery, signal?: AbortSignal) =>
  apiRequest<TeacherListResponse>(listApiPath(query), signal ? { signal } : {});

/** One bounded request (page 1, `pageSize` rows) used by the dashboard home for a status count and its newest rows. */
export const getTeacherSummary = (status: TeacherListStatus, pageSize: number, signal?: AbortSignal) =>
  apiRequest<TeacherListResponse>(summaryApiPath(status, pageSize), signal ? { signal } : {});

export const getTeacher = (id: string, signal?: AbortSignal) =>
  apiRequest<TeacherResponse>(teacherApiPath(id), signal ? { signal } : {});

/** Body `{}`: the API accepts no field (the status is decided by the route, the actor by the session). */
export const approveTeacher = (id: string) =>
  apiRequest<TeacherResponse>(`${teacherApiPath(id)}/approve`, { method: "POST", body: {} });

/** `reason: null` = no reason: the field is left out, and the API stores `statusReason: null`. */
export const rejectTeacher = (id: string, reason: string | null) => {
  const body: RejectTeacherRequest = reason === null ? {} : { reason };
  return apiRequest<TeacherResponse>(`${teacherApiPath(id)}/reject`, { method: "POST", body });
};

// ----------------------------------------------------------------- Sprint 4.5 P1: the student directory (read only)
// Three GETs. There is no student mutation in the API at this stage, and none is offered by the UI.

export const listStudents = (query: StudentListQuery, signal?: AbortSignal) =>
  apiRequest<StudentListResponse>(studentListApiPath(query), signal ? { signal } : {});

export const getStudent = (id: string, signal?: AbortSignal) =>
  apiRequest<StudentResponse>(studentApiPath(id), signal ? { signal } : {});

export const listStudentMemberships = (id: string, filter: MembershipFilter, page: number, signal?: AbortSignal) =>
  apiRequest<StudentMembershipsResponse>(studentMembershipsApiPath(id, filter, page), signal ? { signal } : {});

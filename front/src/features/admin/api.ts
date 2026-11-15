import { apiRequest } from "@/lib/api-client";

import { listApiPath, summaryApiPath, teacherApiPath, type ListQuery } from "./teachers";
import type { RejectTeacherRequest, TeacherListResponse, TeacherListStatus, TeacherResponse } from "./types";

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

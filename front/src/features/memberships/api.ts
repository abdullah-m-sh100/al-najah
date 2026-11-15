import { apiRequest } from "@/lib/api-client";

import { membershipActionApiPath, queueSummaryApiPath, studentMembershipsApiPath, teacherQueueApiPath } from "./memberships";
import type {
  JoinResponse,
  MembershipStatus,
  StudentMembershipResponse,
  StudentMembershipsResponse,
  TeacherMembershipResponse,
  TeacherMembershipsResponse,
} from "./types";

/**
 * The membership endpoints (Sprint 3 contract §P.3) on the existing client: cookie session, JSON writes,
 * `ApiRequestError` on failure. No state-changing request is ever retried automatically.
 */

export const listMyMemberships = (page: number, signal?: AbortSignal) =>
  apiRequest<StudentMembershipsResponse>(studentMembershipsApiPath(page), signal ? { signal } : {});

/** Body: the code only (normalised). The student is the session's user; the group and its owner come from the code. */
export const joinGroup = (groupCode: string) => apiRequest<JoinResponse>("/student/memberships", { method: "POST", body: { groupCode } });

export const leaveGroup = (id: string) => apiRequest<StudentMembershipResponse>(membershipActionApiPath("student", id, "leave"), { method: "POST" });

export const listGroupMemberships = (groupId: string, status: MembershipStatus, page: number, signal?: AbortSignal) =>
  apiRequest<TeacherMembershipsResponse>(teacherQueueApiPath(groupId, status, page), signal ? { signal } : {});

export const approveMembership = (id: string) =>
  apiRequest<TeacherMembershipResponse>(membershipActionApiPath("teacher", id, "approve"), { method: "POST" });

/** `reason` is sent only when the teacher wrote one. */
export const rejectMembership = (id: string, reason: string | null) =>
  apiRequest<TeacherMembershipResponse>(membershipActionApiPath("teacher", id, "reject"), { method: "POST", body: reason ? { reason } : {} });

export const removeMembership = (id: string) =>
  apiRequest<TeacherMembershipResponse>(membershipActionApiPath("teacher", id, "remove"), { method: "POST" });

/** One group's bounded summary: `pagination.total` for that status and the group's real `capacity`. */
export const getQueueSummary = (groupId: string, status: MembershipStatus, signal?: AbortSignal) =>
  apiRequest<TeacherMembershipsResponse>(queueSummaryApiPath(groupId, status), signal ? { signal } : {});

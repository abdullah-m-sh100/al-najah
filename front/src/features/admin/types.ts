import type { AccountStatus, GradeLevel } from "../auth/types";

/**
 * Admin teacher-management types — mirror of `back/docs/contracts/sprint2-teacher-approval-contract.md` §4.
 * The contract is the source of truth: change it first, then this file. Only fields the API returns exist here.
 */

/** Statuses the list endpoint accepts as `?status=` (contract §4.1). */
export type TeacherListStatus = "pending_approval" | "approved" | "rejected" | "suspended";

/** One row of `GET /admin/teachers` (§4.1). */
export interface AdminTeacherSummary {
  id: string;
  fullName: string;
  email: string;
  status: AccountStatus;
  createdAt: string; // ISO-8601
  statusChangedAt: string | null;
  /** `null` when the teacher's profile is missing (data-integrity problem). */
  teacherProfile: { subjects: string[]; gradeLevels: GradeLevel[]; yearsOfExperience: number } | null;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** `data` of `GET /admin/teachers`. */
export interface TeacherListResponse {
  teachers: AdminTeacherSummary[];
  pagination: Pagination;
}

/** `GET /admin/teachers/:id` and the result of approve / reject (§4.2). */
export interface AdminTeacherDetails {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  statusChangedAt: string | null;
  /** Shown to the teacher; set only for `rejected` / `suspended`. */
  statusReason: string | null;
  teacherProfile: { subjects: string[]; gradeLevels: GradeLevel[]; yearsOfExperience: number; bio: string } | null;
}

/** `data` of the details, approve and reject responses. */
export interface TeacherResponse {
  teacher: AdminTeacherDetails;
}

/** `POST /admin/teachers/:id/reject` body. An absent reason means "no reason" (`statusReason: null`). */
export interface RejectTeacherRequest {
  reason?: string;
}

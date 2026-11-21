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

// ----------------------------------------------------------------- Sprint 4.5 P1: the student directory
// Mirror of `back/docs/sprint4.5/04-API-CONTRACTS.md` §L–§N. Only fields the API returns exist here; the API never
// returns passwords, tokens, sessions, group join codes or any teacher contact detail.

/** The `?status=` values the student list accepts (the "all" filter sends none). */
export type StudentListStatus = "approved" | "suspended";

export type StudentMembershipStatus = "pending" | "approved" | "rejected" | "removed";

export type StudentMembershipCounts = Record<StudentMembershipStatus, number>;

/** One row of `GET /admin/students` (§L): one student, however many groups they belong to. */
export interface AdminStudentSummary {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: AccountStatus;
  createdAt: string; // ISO-8601
  statusChangedAt: string | null;
  membershipsByStatus: StudentMembershipCounts;
  /** Distinct teachers over all of the student's memberships, whatever their status (pending, approved, rejected, removed). */
  teachersCount: number;
  /** Distinct teachers with at least one APPROVED membership (a subset of `teachersCount`). Never derived from `teachersCount`. */
  currentTeachersCount: number;
}

/** `data` of `GET /admin/students`. */
export interface StudentListResponse {
  students: AdminStudentSummary[];
  pagination: Pagination;
}

export interface AdminStudentRelations {
  /** `fullName` / `status` are `null` when the teacher's account no longer exists. */
  teachers: Array<{ id: string; fullName: string | null; status: AccountStatus | null; groupsCount: number }>;
  /** Subjects of classified groups. Empty until Subject Workspaces exist: a subject is never inferred. */
  subjects: Array<{ id: string; name: string }>;
  unclassifiedGroupsCount: number;
  /** The student has more memberships than the relation scan reads (500). */
  relationsTruncated: boolean;
}

/** `GET /admin/students/:id` (§M). */
export interface AdminStudentDetails extends AdminStudentSummary {
  /** `null` when the student has no profile row. */
  profile: { ageCategory: "adult" | "minor_13_17" | "under_13"; ageAssurance: string; ageDeclaredAt: string } | null;
  relations: AdminStudentRelations;
}

export interface StudentResponse {
  student: AdminStudentDetails;
}

/** One entry of `GET /admin/students/:id/memberships` (§N). */
export interface AdminStudentMembership {
  membership: {
    id: string;
    status: StudentMembershipStatus;
    requestedAt: string;
    statusChangedAt: string;
    removedBy: "teacher" | "student" | null;
  };
  /** `name` is `null` when the group no longer exists. */
  group: { id: string; name: string | null; workspaceId: string | null };
  teacher: { id: string; fullName: string | null; status: AccountStatus | null };
  /** `null` for a group that is not classified into a workspace (every group until Workspaces exist). */
  subject: { id: string; name: string } | null;
}

/** `data` of `GET /admin/students/:id/memberships`. */
export interface StudentMembershipsResponse {
  memberships: AdminStudentMembership[];
  pagination: Pagination;
}

// ----------------------------------------------------------------- Sprint 4.5 P2: student status actions and the audit log
// Mirror of the P2 contract §13.1–§13.3 and 04 §Q. Only fields the API returns exist here.

/** `POST /admin/students/:id/suspend`: `reason` is mandatory (Arabic, 1–500 characters). */
export interface SuspendStudentRequest {
  reason: string;
}

/** `POST /admin/students/:id/reactivate`: `{}` or `{ reason }` (an optional internal note). */
export interface ReactivateStudentRequest {
  reason?: string;
}

/** `data` of the suspension: the student as it is after the change and how many sessions were revoked (`null` = unknown). */
export interface SuspendStudentResponse {
  student: AdminStudentSummary;
  sessionsRevoked: number | null;
}

export interface ReactivateStudentResponse {
  student: AdminStudentSummary;
}

/** One audit event (04 §Q). `reason` is internal to administrators; `meta` holds primitive values only. */
export interface AdminAuditEvent {
  id: string;
  at: string;
  action: string;
  actor: { type: "admin" | "system"; id: string | null; fullName: string | null; label: string | null };
  target: { type: string; id: string | null };
  before: { status: string } | null;
  after: { status: string } | null;
  reason?: string | null;
  meta: Record<string, string | number | boolean>;
}

/** `data` of `GET /admin/audit-log`. */
export interface AuditLogResponse {
  events: AdminAuditEvent[];
  pagination: Pagination;
}

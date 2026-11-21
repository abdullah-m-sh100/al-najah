/**
 * Group memberships — mirror of `back/docs/contracts/sprint3-groups-membership-contract.md` §P.3–§P.5 (and the backend
 * mapper `membership.mapper.ts`). Only fields the API returns exist here: no student id, teacher id, phone or group code.
 */

export type MembershipStatus = "pending" | "approved" | "rejected" | "removed";
export type MembershipRemover = "teacher" | "student";

/** The student's view of one of their memberships. */
export interface StudentMembership {
  id: string;
  status: MembershipStatus;
  requestedAt: string;
  statusChangedAt: string;
  rejectionReason: string | null;
  removedBy: MembershipRemover | null;
  /** Rejected or left: from when a new request is accepted; `null` otherwise. */
  reapplyAvailableAt: string | null;
  group: { id: string; name: string };
}

/**
 * What a teacher may know about a student's ACCOUNT (Sprint 4.5 P2, 04 §R, R-44): active or not, nothing more. `inactive`
 * covers every non-approved account and a missing record alike: never the real status, a reason, a date or who changed it.
 */
export type StudentAccountStatus = "active" | "inactive";

/** The owning teacher's view (OD-S3-04: name and masked email only; P2 adds `accountStatus`). */
export interface TeacherMembership {
  id: string;
  status: MembershipStatus;
  requestedAt: string;
  statusChangedAt: string;
  rejectionReason: string | null;
  removedBy: MembershipRemover | null;
  student: { fullName: string; maskedEmail: string; accountStatus: StudentAccountStatus };
}

export interface MembershipsPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface StudentMembershipsResponse {
  memberships: StudentMembership[];
  pagination: MembershipsPagination;
}

/** The group's real number of approved memberships and its limit (contract §P.8: 200). */
export interface GroupCapacity {
  approved: number;
  max: number;
}

export interface TeacherMembershipsResponse {
  memberships: TeacherMembership[];
  pagination: MembershipsPagination;
  capacity: GroupCapacity;
}

export type JoinOutcome = "created" | "existing" | "reapplied";

export interface JoinResponse {
  membership: StudentMembership;
  outcome: JoinOutcome;
}

export interface StudentMembershipResponse {
  membership: StudentMembership;
}

export interface TeacherMembershipResponse {
  membership: TeacherMembership;
}

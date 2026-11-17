import type { AccountStatus, StudentAgeCategory } from "../auth/auth.constants.js";
import type { MembershipRemover, MembershipStatus } from "../memberships/membership.constants.js";
import { MEMBERSHIP_STATUSES } from "../memberships/membership.constants.js";

/**
 * What the Admin Student API returns (Sprint 4.5 contract 04 §L–§N, 07 §5). As for the teacher API it is an explicit
 * allow-list built field by field, never the serialisation of a document: a new model field stays private until listed
 * here.
 *
 * NEVER returned: `passwordHash`, `passwordChangedAt`, `emailVerification.*`, `statusReason`, `statusChangedBy` (an admin's
 * id), `schemaVersion`, `searchTokens`, `searchTokensVersion`, `updatedAt`, `lastLoginAt`, `__v`, `_id` (exposed as
 * `id`), sessions, group join codes, seats, `rejectionReason`, membership history, and the email/phone of a teacher.
 */

export interface StudentUserSource {
  _id: { toString(): string };
  fullName: string;
  email: string;
  phone?: string | null;
  status: AccountStatus;
  statusChangedAt?: Date | null;
  createdAt: Date;
}

export interface StudentProfileSource {
  ageCategory: StudentAgeCategory;
  ageAssurance: string;
  ageDeclaredAt: Date;
}

export type MembershipCounts = Record<MembershipStatus, number>;

export const emptyMembershipCounts = (): MembershipCounts => ({ pending: 0, approved: 0, rejected: 0, removed: 0 });

/** One row of `GET /admin/students` (04 §L). */
export interface AdminStudentSummaryDto {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: AccountStatus;
  createdAt: string;
  statusChangedAt: string | null;
  membershipsByStatus: MembershipCounts;
  /** Distinct teachers over ALL the student's memberships, whatever their status (pending, approved, rejected, removed). */
  teachersCount: number;
  /**
   * Distinct teachers for whom the student has AT LEAST ONE membership with status `approved` (P1 enhancement). A teacher is
   * counted once however many approved groups they have, and a teacher with no approved membership is not counted. It is a
   * subset of `teachersCount`, so it can never exceed it. "Current" means approved membership only - not Group, Teacher or
   * account state.
   */
  currentTeachersCount: number;
}

export interface AdminStudentRelationsDto {
  /** `fullName` / `status` are `null` when the teacher's account no longer exists (an orphan membership). */
  teachers: Array<{ id: string; fullName: string | null; status: AccountStatus | null; groupsCount: number }>;
  /** Classified subjects. Always empty until Subject Workspaces exist (P3+): a subject is never inferred. */
  subjects: Array<{ id: string; name: string }>;
  /** Groups that are not classified into a workspace (every group, until P3). */
  unclassifiedGroupsCount: number;
  /** `true` when the student has more memberships than the relation scan reads (500). */
  relationsTruncated: boolean;
}

export interface AdminStudentDetailsDto extends AdminStudentSummaryDto {
  /** `null` when the student has no profile row (a data-integrity problem the admin must be able to see). */
  profile: { ageCategory: StudentAgeCategory; ageAssurance: string; ageDeclaredAt: string } | null;
  relations: AdminStudentRelationsDto;
}

/** One entry of `GET /admin/students/:id/memberships` (04 §N). */
export interface AdminStudentMembershipDto {
  membership: {
    id: string;
    status: MembershipStatus;
    requestedAt: string;
    statusChangedAt: string;
    removedBy: MembershipRemover | null;
  };
  /** `name` is `null` when the group no longer exists. `workspaceId` stays `null` until P3. */
  group: { id: string; name: string | null; workspaceId: string | null };
  teacher: { id: string; fullName: string | null; status: AccountStatus | null };
  /** Always `null` until Subject Workspaces exist: a subject is never inferred for a legacy group. */
  subject: { id: string; name: string } | null;
}

const iso = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);

/** Counts for every status key, so a missing aggregation row is a row of zeros (a student with no membership). */
export function toMembershipCounts(row: Partial<Record<MembershipStatus, number>> | undefined): MembershipCounts {
  const counts = emptyMembershipCounts();
  for (const status of MEMBERSHIP_STATUSES) counts[status] = row?.[status] ?? 0;
  return counts;
}

export interface TeacherCounts {
  teachersCount: number;
  currentTeachersCount: number;
}

/**
 * Both distinct-teacher counts of a set of memberships, in one pass. Used where the memberships are already in memory (the
 * details page, within its scan limit); the list computes the same two numbers in its single aggregation (see
 * `buildMembershipCountsPipeline`). A teacher is counted once in each count however many memberships they have.
 */
export function distinctTeacherCounts(rows: ReadonlyArray<{ teacherId: { toString(): string }; status: MembershipStatus }>): TeacherCounts {
  const all = new Set<string>();
  const approved = new Set<string>();
  for (const row of rows) {
    const teacher = row.teacherId.toString();
    all.add(teacher);
    if (row.status === "approved") approved.add(teacher);
  }
  return { teachersCount: all.size, currentTeachersCount: approved.size };
}

export function toAdminStudentSummary(
  user: StudentUserSource,
  counts: MembershipCounts,
  teachers: TeacherCounts,
): AdminStudentSummaryDto {
  return {
    id: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    statusChangedAt: iso(user.statusChangedAt),
    membershipsByStatus: { ...counts },
    teachersCount: teachers.teachersCount,
    currentTeachersCount: teachers.currentTeachersCount,
  };
}

export function toAdminStudentDetails(
  summary: AdminStudentSummaryDto,
  profile: StudentProfileSource | null,
  relations: AdminStudentRelationsDto,
): AdminStudentDetailsDto {
  return {
    ...summary,
    profile: profile
      ? { ageCategory: profile.ageCategory, ageAssurance: profile.ageAssurance, ageDeclaredAt: profile.ageDeclaredAt.toISOString() }
      : null,
    relations,
  };
}

export interface MembershipRowSource {
  _id: { toString(): string };
  groupId: { toString(): string };
  teacherId: { toString(): string };
  status: MembershipStatus;
  requestedAt: Date;
  statusChangedAt: Date;
  removedBy?: MembershipRemover | null;
}

export function toAdminStudentMembership(
  row: MembershipRowSource,
  group: { name: string; workspaceId?: { toString(): string } | null } | undefined,
  teacher: { fullName: string; status: AccountStatus } | undefined,
): AdminStudentMembershipDto {
  return {
    membership: {
      id: row._id.toString(),
      status: row.status,
      requestedAt: row.requestedAt.toISOString(),
      statusChangedAt: row.statusChangedAt.toISOString(),
      removedBy: row.removedBy ?? null,
    },
    group: { id: row.groupId.toString(), name: group?.name ?? null, workspaceId: group?.workspaceId ? group.workspaceId.toString() : null },
    teacher: { id: row.teacherId.toString(), fullName: teacher?.fullName ?? null, status: teacher?.status ?? null },
    subject: null,
  };
}

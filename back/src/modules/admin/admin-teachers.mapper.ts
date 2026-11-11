import type { AccountStatus, GradeLevel } from "../auth/auth.constants.js";

/**
 * What the admin teacher API returns (Sprint 2 teacher-approval contract §6). As for `AuthUser` (Sprint 1 §6.4) it is
 * an explicit allow-list, never the serialisation of a document: a new model field stays private until listed here.
 *
 * Never returned: `passwordHash`, `passwordChangedAt`, `emailVerification.*`, `statusChangedBy` (the admin's id),
 * `schemaVersion`, `updatedAt`, `__v`, `_id` (exposed as `id`), sessions and anything about them.
 */

export interface AdminTeacherUserSource {
  _id: { toString(): string };
  fullName: string;
  email: string;
  phone?: string | null;
  status: AccountStatus;
  statusReason?: string | null;
  statusChangedAt?: Date | null;
  emailVerifiedAt?: Date | null;
  createdAt: Date;
  lastLoginAt?: Date | null;
}

export interface AdminTeacherProfileSource {
  subjects: readonly string[];
  gradeLevels: readonly GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

/** One row of `GET /admin/teachers`. */
export interface AdminTeacherSummaryDto {
  id: string;
  fullName: string;
  email: string;
  status: AccountStatus;
  createdAt: string;
  statusChangedAt: string | null;
  /** `null` when the profile is missing (a data-integrity problem the admin must be able to see). */
  teacherProfile: { subjects: string[]; gradeLevels: GradeLevel[]; yearsOfExperience: number } | null;
}

/** `GET /admin/teachers/:id` and the result of approve / reject. */
export interface AdminTeacherDetailsDto {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  statusChangedAt: string | null;
  /** The text shown to the teacher for `rejected` / `suspended`; `null` otherwise. */
  statusReason: string | null;
  teacherProfile: { subjects: string[]; gradeLevels: GradeLevel[]; yearsOfExperience: number; bio: string } | null;
}

const iso = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);

export function toAdminTeacherSummary(user: AdminTeacherUserSource, profile: AdminTeacherProfileSource | null): AdminTeacherSummaryDto {
  return {
    id: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    statusChangedAt: iso(user.statusChangedAt),
    teacherProfile: profile
      ? { subjects: [...profile.subjects], gradeLevels: [...profile.gradeLevels], yearsOfExperience: profile.yearsOfExperience }
      : null,
  };
}

export function toAdminTeacherDetails(user: AdminTeacherUserSource, profile: AdminTeacherProfileSource | null): AdminTeacherDetailsDto {
  return {
    id: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    status: user.status,
    emailVerified: user.emailVerifiedAt != null,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: iso(user.lastLoginAt),
    statusChangedAt: iso(user.statusChangedAt),
    statusReason: user.status === "rejected" || user.status === "suspended" ? (user.statusReason ?? null) : null,
    teacherProfile: profile
      ? {
          subjects: [...profile.subjects],
          gradeLevels: [...profile.gradeLevels],
          yearsOfExperience: profile.yearsOfExperience,
          bio: profile.bio,
        }
      : null,
  };
}

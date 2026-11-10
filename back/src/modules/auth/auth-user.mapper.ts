import type { AccountStatus, GradeLevel, UserRole } from "./auth.constants.js";

/**
 * The only way user data leaves the server (contract §6.4): an explicit allow-list, never the serialisation
 * of a database document. A new field on the model therefore stays private until it is listed here.
 */

/** What the mapper reads from a user (a lean document or the user attached by `requireAuth`). */
export interface UserSource {
  _id: { toString(): string };
  fullName: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerifiedAt?: Date | null;
  createdAt: Date;
  lastLoginAt?: Date | null;
}

export interface TeacherProfileSource {
  subjects: readonly string[];
  gradeLevels: readonly GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

export interface TeacherProfileSummaryDto {
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

/** `AuthUser` of contract §7.1. */
export interface AuthUserDto {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  teacherProfile?: TeacherProfileSummaryDto;
}

export function toTeacherProfileSummary(profile: TeacherProfileSource): TeacherProfileSummaryDto {
  return {
    subjects: [...profile.subjects],
    gradeLevels: [...profile.gradeLevels],
    yearsOfExperience: profile.yearsOfExperience,
    bio: profile.bio,
  };
}

/** `teacherProfile` appears only for teachers and only when a profile is supplied. */
export function toAuthUser(user: UserSource, profile?: TeacherProfileSource | null): AuthUserDto {
  const dto: AuthUserDto = {
    id: user._id.toString(),
    fullName: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerifiedAt != null,
    createdAt: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
  };
  if (user.role === "teacher" && profile) dto.teacherProfile = toTeacherProfileSummary(profile);
  return dto;
}

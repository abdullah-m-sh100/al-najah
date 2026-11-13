/**
 * Shared constants of the authentication data model (Sprint 1 contract §2.1, §2.2, §4.1, §6).
 * Plain data, no Mongoose and no configuration, so tooling and tests can import it freely.
 */

export const USER_ROLES = ["admin", "teacher", "student"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ACCOUNT_STATUSES = [
  "pending_verification",
  "pending_approval",
  "approved",
  "rejected",
  "suspended",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const GRADE_LEVELS = [
  "grade_1",
  "grade_2",
  "grade_3",
  "grade_4",
  "grade_5",
  "grade_6",
  "grade_7",
  "grade_8",
  "grade_9",
  "grade_10",
  "grade_11",
  "grade_12",
  "university",
] as const;
export type GradeLevel = (typeof GRADE_LEVELS)[number];

/**
 * The marker written on every document created by the Sprint 1 models (§6.1, §6.2, rule R-DB3).
 * Documents without it are legacy data: they are never modified, deleted or returned.
 */
export const SCHEMA_VERSION = 1;

/** Explicit collection names (§6): Mongoose would otherwise lower-case `teacherProfiles`. */
export const COLLECTIONS = {
  users: "users",
  teacherProfiles: "teacherProfiles",
  sessions: "sessions",
  /** Email-first registration (contract v0.4 §6.3a): an email-ownership challenge, NOT a user. */
  pendingRegistrations: "pendingRegistrations",
  /** Sprint 3 contract §P: the minimal student profile (age assurance record). */
  studentProfiles: "studentProfiles",
} as const;

/** Roles that can register through the email-first flow (Sprint 3 contract §P). */
export const REGISTRATION_ROLES = ["teacher", "student"] as const;
export type RegistrationRole = (typeof REGISTRATION_ROLES)[number];

/**
 * Student age categories (Sprint 3 contract §P.2, OD-S3-03). Only `adult` may register; `minor_13_17` needs verified
 * guardian consent (not implemented) and `under_13` independent registration is prohibited. Both are refused in code.
 */
export const STUDENT_AGE_CATEGORIES = ["adult", "minor_13_17", "under_13"] as const;
export type StudentAgeCategory = (typeof STUDENT_AGE_CATEGORIES)[number];
export const ALLOWED_STUDENT_AGE_CATEGORIES: readonly StudentAgeCategory[] = ["adult"];

/** E.164: `+`, first digit 1-9, 8-15 digits in total after the plus (§4.1). */
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

/** Sanity check only; the real email rules live in request validation (§4.1). */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LIMITS = {
  fullName: { min: 3, max: 100 },
  email: { max: 254 },
  statusReason: { max: 500 },
  subjects: { minItems: 1, maxItems: 10, itemMin: 2, itemMax: 50 },
  gradeLevels: { minItems: 1, maxItems: 13 },
  yearsOfExperience: { min: 0, max: 60 },
  bio: { min: 20, max: 500 },
  userAgent: { max: 256 },
  ip: { max: 64 },
} as const;

/** Seconds the database may keep a dead session before its TTL monitor removes it (§6.3: cleanup only). */
export const SESSION_TTL_CLEANUP_SECONDS = 86_400;

/**
 * Contract v0.4 §2.9 and assumption A-9: an orphan teacher profile (its user does not exist) is deleted by the
 * T-10 maintenance command only once it is STRICTLY older than this many hours. The grace period is what keeps the
 * command away from a registration in flight: a profile and its user are written milliseconds apart.
 */
export const ORPHAN_PROFILE_GRACE_HOURS = 24;

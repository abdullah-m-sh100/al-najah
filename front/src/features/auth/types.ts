/**
 * Authentication types — mirror of `back/docs/contracts/sprint1-auth-contract.md` §7.1.
 * The contract is the source of truth: change it first, then this file.
 *
 * Deviations from the contract's literal text (same types, different spelling):
 * - `FieldIssueCode` and `ApiErrorCode` are derived from runtime arrays so the API client can
 *   check codes it receives; the resulting union types are identical to the contract's.
 * - `ResendVerificationResponse` is added: §4.3 shows its body but §7.1 does not name the type.
 */

import type { StudentMembership } from "../memberships/types";

export type UserRole = "admin" | "teacher" | "student";

export type AccountStatus =
  | "pending_verification"
  | "pending_approval"
  | "approved"
  | "rejected"
  | "suspended";

/** Every status can occur on a teacher account; the alias lets teacher-only UI import a teacher-named type. */
export type TeacherApprovalStatus = AccountStatus;

export type GradeLevel =
  | `grade_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`
  | "university";

/** POST /auth/teacher/register — the ONLY field (contract v0.4 §4.1). No password, no profile. */
export interface RegisterTeacherRequest {
  email: string;
}

/** `data` of register (202) and resend-verification (200): always `{ accepted: true }` (§4.1, §4.3). */
export interface RegisterTeacherResponse {
  accepted: boolean;
}

/** POST /auth/teacher/complete-registration (§4.3a). The email is not a field: it comes from the token. */
export interface CompleteTeacherRegistrationRequest {
  token: string;
  fullName: string;
  phone: string; // E.164, e.g. "+201012345678"
  password: string;
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number; // integer 0–60
  bio: string; // 20–500 chars, plain text
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface VerifyEmailRequest {
  token: string;
}

export interface ResendVerificationRequest {
  email: string;
}

export interface TeacherProfileSummary {
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  createdAt: string; // ISO-8601
  lastLoginAt: string | null;
  teacherProfile?: TeacherProfileSummary; // only when role === "teacher"
}

/** `data` of register, login and me responses. */
export interface AuthResponse {
  user: AuthUser;
}

/** `data` of verify-email (§4.2): the email the token was sent to and which form it completes. NOT consumed. */
export interface VerifyEmailResponse {
  email: string;
  role: "teacher" | "student";
}

// ------------------------------------------------------------- students (Sprint 3 contract §P)

/** The declared age category (a self-declaration, never verified age). Only `adult` can register. */
export type StudentAgeCategory = "adult" | "minor_13_17" | "under_13";

/** `data` of `GET /auth/student/registration-status`: the server's gate, the only source of truth. */
export interface StudentRegistrationStatus {
  enabled: boolean;
  allowedAgeCategories: StudentAgeCategory[];
}

/** `POST /auth/student/register`: the email and the age category, nothing else. */
export interface RegisterStudentRequest {
  email: string;
  ageCategory: "adult";
}

/** `POST /auth/student/complete-registration`. The email comes from the token; the phone is optional (OD-S3-02). */
export interface CompleteStudentRegistrationRequest {
  token: string;
  ageCategory: "adult";
  fullName: string;
  password: string;
  phone?: string;
  groupCode: string;
}

/** `data` of the student completion (201). `membership` is `null` when the account exists but the request failed. */
export interface StudentRegistrationResponse {
  user: AuthUser;
  membership: StudentMembership | null;
  membershipStatus: "pending" | "not_created";
}

/** `data` of the resend-verification response (§4.3): always `{ accepted: true }`. */
export interface ResendVerificationResponse {
  accepted: boolean;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  message: string;
}

export const FIELD_ISSUE_CODES = [
  "required",
  "invalid_type",
  "too_short",
  "too_long",
  "invalid_format",
  "invalid_email",
  "invalid_phone",
  "weak_password",
  "invalid_enum",
  "too_few_items",
  "too_many_items",
  "out_of_range",
  "unrecognized_key",
] as const;

export type FieldIssueCode = (typeof FIELD_ISSUE_CODES)[number];

export interface ApiFieldIssue {
  path: string; // "email", "subjects.2"
  code: FieldIssueCode;
  message: string; // English, for logs only
}

export const API_ERROR_CODES = [
  "VALIDATION_ERROR",
  "INVALID_JSON",
  "VERIFICATION_TOKEN_INVALID",
  "VERIFICATION_TOKEN_EXPIRED",
  "UNAUTHENTICATED",
  "SESSION_EXPIRED",
  "INVALID_CREDENTIALS",
  "EMAIL_NOT_VERIFIED",
  "ACCOUNT_REJECTED",
  "ACCOUNT_SUSPENDED",
  "ACCOUNT_NOT_APPROVED",
  "FORBIDDEN",
  "ORIGIN_NOT_ALLOWED",
  "NOT_FOUND",
  "EMAIL_ALREADY_REGISTERED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "RATE_LIMITED",
  // Sprint 2 teacher-approval contract §5 (admin decisions).
  "TEACHER_STATUS_CONFLICT",
  "TEACHER_PROFILE_MISSING",
  // Sprint 4.5 P2 (contract 04 §U): a student status action that the current status does not allow.
  "STUDENT_STATUS_CONFLICT",
  // Sprint 3 groups contract §I (G-D-04): a required index is not ready yet.
  "SERVICE_UNAVAILABLE",
  // Sprint 3 contract §P.5 (students and memberships).
  "STUDENT_REGISTRATION_UNAVAILABLE",
  "INVALID_GROUP_CODE",
  "MEMBERSHIP_STATUS_CONFLICT",
  "MEMBERSHIP_REAPPLICATION_TOO_EARLY",
  "MEMBERSHIP_REJOIN_NOT_ALLOWED",
  "STUDENT_PROFILE_MISSING",
  // S3-GROUP-CAPACITY-200 (contract §P.8): 200 approved students per group.
  "GROUP_CAPACITY_REACHED",
  // Sprint 4 content contract §9 (lessons and attachments).
  "LESSON_LIMIT_REACHED",
  "ATTACHMENT_LIMIT_REACHED",
  "LESSON_REVISION_CONFLICT",
  "LESSON_STATUS_CONFLICT",
  "LESSON_ORDER_CONFLICT",
  "VIDEO_LINK_INVALID",
  "ATTACHMENT_TOO_LARGE",
  "ATTACHMENT_INVALID_TYPE",
  "ATTACHMENT_INVALID_FILE",
  "ATTACHMENT_DUPLICATE",
  "UPLOAD_INCOMPLETE",
  // Sprint 5 quizzes contract §10 (quizzes, attempts, autosave).
  "QUIZ_REVISION_CONFLICT",
  "QUIZ_LOCKED",
  "QUIZ_STATUS_CONFLICT",
  "QUIZ_INVALID",
  "QUIZ_WORKSPACE_UNSUPPORTED",
  "QUIZ_NOT_OPEN",
  "ATTEMPT_FINALIZED",
  "ATTEMPT_EXPIRED",
  "ATTEMPT_REVISION_CONFLICT",
  "ATTEMPT_NOT_FINALIZED",
  // Sprint 6 contract §10 (assignments, submissions, grading, private Q&A).
  "ASSIGNMENT_REVISION_CONFLICT",
  "ASSIGNMENT_STATUS_CONFLICT",
  "ASSIGNMENT_LOCKED",
  "ASSIGNMENT_WORKSPACE_UNSUPPORTED",
  "ASSIGNMENT_CLOSED",
  "SUBMISSION_REVISION_CONFLICT",
  "SUBMISSION_GRADED",
  "SUBMISSION_INVALID",
  "GRADE_REVISION_CONFLICT",
  "SUBMISSION_FILE_TOO_LARGE",
  "SUBMISSION_FILE_INVALID_TYPE",
  "SUBMISSION_FILE_INVALID",
  "SUBMISSION_UPLOAD_INCOMPLETE",
  "QA_WORKSPACE_UNSUPPORTED",
  "QA_POST_REVISION_CONFLICT",
  // Sprint 7 contract (announcements & in-app notifications).
  "ANNOUNCEMENT_WORKSPACE_UNSUPPORTED",
  "ANNOUNCEMENT_REVISION_CONFLICT",
  "ANNOUNCEMENT_ALREADY_PUBLISHED",
  "INTERNAL_SERVER_ERROR",
  "NETWORK_ERROR", // client-side only: fetch rejected / no response
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Wire format of every error response. */
export interface ApiErrorResponse {
  success: false;
  error: { code: ApiErrorCode; message: string; details?: unknown };
}

export interface AccountBlockedDetails {
  reason: string | null;
}
export interface RateLimitedDetails {
  retryAfterSeconds: number;
}
export interface NotApprovedDetails {
  status: AccountStatus;
}
/** `details` of `409 TEACHER_STATUS_CONFLICT`: the teacher's status as it is now (Sprint 2 contract §5). */
export interface TeacherStatusConflictDetails {
  status: AccountStatus;
}

/** `details` of `409 STUDENT_STATUS_CONFLICT`: the student's account status as it is now (P2 contract §13.1). */
export interface StudentStatusConflictDetails {
  status: AccountStatus;
}

/** `details` of `403 STUDENT_REGISTRATION_UNAVAILABLE`. */
export interface RegistrationUnavailableDetails {
  reason: "disabled" | "age_not_supported";
}
/** `details` of `409 MEMBERSHIP_STATUS_CONFLICT`: the membership's status as it is now. */
export interface MembershipConflictDetails {
  status: "pending" | "approved" | "rejected" | "removed";
}
/** `details` of `409 MEMBERSHIP_REAPPLICATION_TOO_EARLY`. */
export interface ReapplicationDetails {
  retryAfterSeconds: number;
  availableAt: string;
}

/** What the API client throws. */
export interface ApiError {
  status: number; // HTTP status, 0 for NETWORK_ERROR
  code: ApiErrorCode;
  message: string;
  details?:
    | ApiFieldIssue[]
    | AccountBlockedDetails
    | RateLimitedDetails
    | NotApprovedDetails
    | TeacherStatusConflictDetails
    | StudentStatusConflictDetails
    | RegistrationUnavailableDetails
    | MembershipConflictDetails
    | ReapplicationDetails;
}

/** Authentication state held by the (later) AuthProvider — contract §7.3. */
export type AuthState =
  | { status: "loading"; user: null } // first GET /auth/me in flight
  | { status: "unauthenticated"; user: null; reason?: "expired" | "logged_out" }
  | { status: "authenticated"; user: AuthUser }; // status is pending_approval or approved

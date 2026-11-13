import { apiRequest } from "@/lib/api-client";

import type {
  AuthResponse,
  CompleteTeacherRegistrationRequest,
  LoginRequest,
  CompleteStudentRegistrationRequest,
  RegisterStudentRequest,
  RegisterTeacherRequest,
  StudentRegistrationResponse,
  StudentRegistrationStatus,
  RegisterTeacherResponse,
  ResendVerificationRequest,
  ResendVerificationResponse,
  VerifyEmailRequest,
  VerifyEmailResponse,
} from "./types";

/**
 * One thin function per endpoint of the Sprint 1 contract (§4). Paths are relative to the API base
 * URL. The endpoints themselves are not built yet (backend tasks T-8 / T-9 wait for OD-01 and
 * OD-02), so these have been type-checked against the contract but not run against a server.
 */

/** Step 1 (contract v0.4 §4.1): request a verification email. Sends the email address and nothing else. */
export const registerTeacher = (body: RegisterTeacherRequest) =>
  apiRequest<RegisterTeacherResponse>("/auth/teacher/register", { method: "POST", body });

/** Step 3 (§4.3a): create the account from the teacher's own data and the token of the emailed link. */
export const completeTeacherRegistration = (body: CompleteTeacherRegistrationRequest) =>
  apiRequest<AuthResponse>("/auth/teacher/complete-registration", { method: "POST", body });

/** Step 2 (§4.2): CHECK the token. It is not consumed; the response says which email it belongs to. */
export const verifyEmail = (body: VerifyEmailRequest) =>
  apiRequest<VerifyEmailResponse>("/auth/verify-email", { method: "POST", body });

export const resendVerification = (body: ResendVerificationRequest) =>
  apiRequest<ResendVerificationResponse>("/auth/resend-verification", { method: "POST", body });

/** Sprint 3 §P: is adult student registration open on the server? The UI never decides it itself. */
export const getStudentRegistrationStatus = (signal?: AbortSignal) =>
  apiRequest<StudentRegistrationStatus>("/auth/student/registration-status", signal ? { signal } : {});

/** Student step 1: the email and the adult category only. Generic 202 whatever the address. */
export const registerStudent = (body: RegisterStudentRequest) =>
  apiRequest<RegisterTeacherResponse>("/auth/student/register", { method: "POST", body });

/** Student step 3: the account and the first (pending) membership. Never retried automatically. */
export const completeStudentRegistration = (body: CompleteStudentRegistrationRequest) =>
  apiRequest<StudentRegistrationResponse>("/auth/student/complete-registration", { method: "POST", body });

export const login = (body: LoginRequest) =>
  apiRequest<AuthResponse>("/auth/login", { method: "POST", body });

export const logout = () => apiRequest<null>("/auth/logout", { method: "POST" });

export const getMe = (signal?: AbortSignal) =>
  apiRequest<AuthResponse>("/auth/me", signal ? { signal } : {});

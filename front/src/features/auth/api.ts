import { apiRequest } from "@/lib/api-client";

import type {
  AuthResponse,
  LoginRequest,
  RegisterTeacherRequest,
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

export const registerTeacher = (body: RegisterTeacherRequest) =>
  apiRequest<AuthResponse>("/auth/teacher/register", { method: "POST", body });

export const verifyEmail = (body: VerifyEmailRequest) =>
  apiRequest<VerifyEmailResponse>("/auth/verify-email", { method: "POST", body });

export const resendVerification = (body: ResendVerificationRequest) =>
  apiRequest<ResendVerificationResponse>("/auth/resend-verification", { method: "POST", body });

export const login = (body: LoginRequest) =>
  apiRequest<AuthResponse>("/auth/login", { method: "POST", body });

export const logout = () => apiRequest<null>("/auth/logout", { method: "POST" });

export const getMe = (signal?: AbortSignal) =>
  apiRequest<AuthResponse>("/auth/me", signal ? { signal } : {});

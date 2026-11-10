import { Router } from "express";

import { env } from "../../config/env.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import { createMailService, type MailService } from "../mail/index.js";
import { registerTeacherSchema, resendVerificationSchema, verifyEmailSchema } from "./auth.schemas.js";
import type { Clock } from "./clock.js";
import { getPasswordHasher, type PasswordHasher } from "./password-hasher.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "./registration.repository.js";
import { createRegistrationService, type RegistrationService } from "./registration.service.js";
import { createVerificationService, type VerificationService } from "./verification.service.js";

/**
 * The public authentication routes built so far (Sprint 1 tasks T-8; login, logout and `/me` arrive with T-9).
 * Every one is a POST: no link in any email changes state through a GET (§2.11.3 S-1, S-4).
 */

export interface AuthServices {
  registration: RegistrationService;
  verification: VerificationService;
}

/** Everything the services depend on; each part is replaceable so tests can inject faults and a clock. */
export interface AuthServicesOptions {
  repository?: RegistrationRepository;
  mail?: MailService;
  getPasswordHasher?: () => Promise<PasswordHasher>;
  now?: Clock;
  sleep?: (ms: number) => Promise<void>;
}

export function createAuthServices(options: AuthServicesOptions = {}): AuthServices {
  const mail = options.mail ?? createMailService(env.NODE_ENV);
  const common = {
    mail,
    frontendUrl: env.FRONTEND_URL,
    verificationTtlHours: env.EMAIL_VERIFICATION_TTL_HOURS,
    ...(options.now ? { now: options.now } : {}),
  };

  return {
    registration: createRegistrationService({
      ...common,
      repository: options.repository ?? mongoRegistrationRepository,
      getPasswordHasher: options.getPasswordHasher ?? getPasswordHasher,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    }),
    verification: createVerificationService({ ...common, unverifiedAccountTtlHours: env.UNVERIFIED_ACCOUNT_TTL_HOURS }),
  };
}

export function createAuthRouter(services: AuthServices): Router {
  const router = Router();

  // 201 always means a NEW account was created (§4.1). No Set-Cookie: registration never logs anyone in.
  router.post("/teacher/register", async (req, res) => {
    const input = parseBody(registerTeacherSchema, req.body);
    const user = await services.registration.registerTeacher(input);
    sendSuccess(res, { user }, "Registration successful. Please check your email to verify your account.", 201);
  });

  router.post("/verify-email", async (req, res) => {
    const { token } = parseBody(verifyEmailSchema, req.body);
    const result = await services.verification.verifyEmail(token);
    sendSuccess(res, result, "Email verified successfully");
  });

  // Anti-enumeration (§4.3): the same 200 for any well-formed email. The email attempt is NOT awaited, so the
  // response time does not depend on whether an email was sent.
  router.post("/resend-verification", async (req, res) => {
    const { email } = parseBody(resendVerificationSchema, req.body);
    await services.verification.resendVerification(email);
    sendSuccess(res, { accepted: true }, "If this email is awaiting verification, a new verification email has been sent.");
  });

  return router;
}

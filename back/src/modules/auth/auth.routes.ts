import { Router } from "express";

import { env } from "../../config/env.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import { createMailService, type MailService } from "../mail/index.js";
import { completeRegistrationSchema, registerTeacherSchema, resendVerificationSchema, verifyEmailSchema } from "./auth.schemas.js";
import type { Clock } from "./clock.js";
import { getPasswordHasher, type PasswordHasher } from "./password-hasher.js";
import { mongoPendingRegistrationRepository, type PendingRegistrationRepository } from "./pending-registration.repository.js";
import { createPendingRegistrationService, type PendingRegistrationService } from "./pending-registration.service.js";
import { mongoRegistrationRepository, type RegistrationRepository } from "./registration.repository.js";
import { createRegistrationService, type RegistrationService } from "./registration.service.js";

/**
 * The public email-first registration routes (contract v0.4, task T-8b; login, logout and `/me` arrive with T-9).
 * Every one is a POST: no link in any email changes state through a GET (§2.11.3 S-1, S-4).
 */

export interface AuthServices {
  pending: PendingRegistrationService;
  registration: RegistrationService;
}

/** Everything the services depend on; each part is replaceable so tests can inject faults and a clock. */
export interface AuthServicesOptions {
  repository?: RegistrationRepository;
  pendingRepository?: PendingRegistrationRepository;
  mail?: MailService;
  getPasswordHasher?: () => Promise<PasswordHasher>;
  now?: Clock;
  sleep?: (ms: number) => Promise<void>;
}

export function createAuthServices(options: AuthServicesOptions = {}): AuthServices {
  const repository = options.repository ?? mongoRegistrationRepository;
  const pending = options.pendingRepository ?? mongoPendingRegistrationRepository;
  const clock = options.now ? { now: options.now } : {};

  return {
    pending: createPendingRegistrationService({
      pending,
      users: repository,
      mail: options.mail ?? createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX }),
      frontendUrl: env.FRONTEND_URL,
      verificationTtlHours: env.EMAIL_VERIFICATION_TTL_HOURS,
      ...clock,
    }),
    registration: createRegistrationService({
      pending,
      repository,
      getPasswordHasher: options.getPasswordHasher ?? getPasswordHasher,
      ...clock,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    }),
  };
}

const GENERIC_MESSAGE = "If this email can be used for registration, a verification email has been sent.";

export function createAuthRouter(services: AuthServices): Router {
  const router = Router();

  // Step 1 (§4.1). 202 and the same body for every well-formed email: whether an account exists, a request is open
  // or the limits stopped the send is never revealed. The email attempt is NOT awaited, so the response time does not
  // reveal it either. No Set-Cookie: registration never logs anyone in.
  router.post("/teacher/register", async (req, res) => {
    const { email } = parseBody(registerTeacherSchema, req.body);
    await services.pending.requestVerification(email);
    sendSuccess(res, { accepted: true }, GENERIC_MESSAGE, 202);
  });

  // Step 2 (§4.2): CHECK the token. Read-only; the token is consumed only by a completed registration.
  router.post("/verify-email", async (req, res) => {
    const { token } = parseBody(verifyEmailSchema, req.body);
    const result = await services.pending.checkToken(token);
    sendSuccess(res, result, "Email verified. Complete your registration.");
  });

  // Same operation as step 1, with the answer 200 (§4.3).
  router.post("/resend-verification", async (req, res) => {
    const { email } = parseBody(resendVerificationSchema, req.body);
    await services.pending.requestVerification(email);
    sendSuccess(res, { accepted: true }, GENERIC_MESSAGE);
  });

  // Step 3 (§4.3a): the account is created from the completer's own data. 201 always means a NEW account.
  router.post("/teacher/complete-registration", async (req, res) => {
    const input = parseBody(completeRegistrationSchema, req.body);
    const user = await services.registration.completeRegistration(input);
    sendSuccess(res, { user }, "Registration completed. Your account is waiting for approval.", 201);
  });

  return router;
}

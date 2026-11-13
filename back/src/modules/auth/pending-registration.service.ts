import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { buildVerificationUrl, type MailService } from "../mail/index.js";
import type { RegistrationRole } from "./auth.constants.js";
import { systemClock, type Clock } from "./clock.js";
import type { PendingRegistrationRepository } from "./pending-registration.repository.js";
import type { RegistrationRepository } from "./registration.repository.js";
import { assertStudentRegistrationOpen } from "./student-registration.policy.js";
import { generateVerificationToken, hashVerificationToken } from "./verification-token.js";

/**
 * Email-first registration, steps 1 and 2 (contract v0.4 §2.9, §4.1, §4.2, §4.3, decision D-21).
 *
 * `requestVerification` proves nothing and stores nothing about a person: it keeps an email, the SHA-256 of a
 * single-use token and some bookkeeping, and never a password or profile. It does nothing at all when a user
 * already has the email, and it answers the same way whatever happens, so it cannot be used to find out which
 * addresses are registered. `checkToken` only reads.
 */

export interface PendingDeps {
  pending: PendingRegistrationRepository;
  users: Pick<RegistrationRepository, "emailTaken">;
  mail: MailService;
  now?: Clock;
  frontendUrl: string;
  /** `EMAIL_VERIFICATION_TTL_HOURS`. */
  verificationTtlHours: number;
  /** `STUDENT_REGISTRATION_ENABLED` (Sprint 3 §P.2). Absent = closed. */
  studentRegistrationEnabled?: boolean;
}

export interface RequestResult {
  /**
   * Resolves when the email attempt (if any) has finished; it never rejects. `null` when nothing was sent.
   * HTTP handlers do NOT wait for it: the response time must not reveal whether an email was sent.
   */
  delivery: Promise<void> | null;
}

export interface TokenCheckResult {
  email: string;
  role: RegistrationRole;
}

export interface PendingRegistrationService {
  /**
   * `role` is the registration the request is for (teacher or student register). A resend passes none: an open record
   * keeps its role, and with no record the Sprint 1 behaviour is unchanged (a teacher challenge).
   */
  requestVerification(email: string, role?: RegistrationRole): Promise<RequestResult>;
  checkToken(token: string): Promise<TokenCheckResult>;
}

/** Limits of §4.3 (assumption A-2/A-11): at least 60 s between sends, at most 5 sends per 24 hours (the first counts). */
export const RESEND_COOLDOWN_MS = 60_000;
export const RESEND_MAX_PER_WINDOW = 5;
export const RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export const tokenInvalid = () => new AppError(400, "VERIFICATION_TOKEN_INVALID", "The verification link is invalid or has already been used");
export const tokenExpired = () => new AppError(400, "VERIFICATION_TOKEN_EXPIRED", "The verification link has expired. Request a new one.");

export function createPendingRegistrationService(deps: PendingDeps): PendingRegistrationService {
  const now = deps.now ?? systemClock;
  const studentsOpen = deps.studentRegistrationEnabled === true;

  function deliver(email: string, token: string, role: RegistrationRole): Promise<void> {
    return deps.mail
      .sendVerificationEmail({
        to: email,
        verificationUrl: buildVerificationUrl(deps.frontendUrl, token),
        expiresInHours: deps.verificationTtlHours,
        ...(role === "student" ? { audience: "student" as const } : {}),
      })
      .catch((error: unknown) => {
        // Best effort. No token, link or address in the log.
        logger.warn(`auth.register.email_failed error=${errorName(error)}`);
      });
  }

  return {
    async requestVerification(email, requestedRole) {
      // A registered address (any status, legacy included, any letter case) is never touched and never disclosed.
      if (await deps.users.emailTaken(email)) return { delivery: null };

      const at = now();
      const token = generateVerificationToken();
      const tokenHash = hashVerificationToken(token);
      const expiresAt = new Date(at.getTime() + deps.verificationTtlHours * HOUR_MS);

      const existing = await deps.pending.findByEmail(email);

      const role: RegistrationRole = requestedRole ?? existing?.role ?? "teacher";
      // A resend of a student challenge while student registration is closed sends nothing (and says nothing).
      if (role === "student" && !studentsOpen) return { delivery: null };

      if (!existing) {
        // The unique index on email makes this race-safe: of simultaneous requests one inserts, the others see `false`.
        const inserted = await deps.pending.insert({ email, role, tokenHash, expiresAt, lastSentAt: at, sendCount: 1, windowStartedAt: at });
        return { delivery: inserted ? deliver(email, token, role) : null };
      }

      // An existing record (open or expired) is replaced only inside the per-email limits; an expired one never
      // reserves the address, it simply gets a new token once the cooldown allows.
      if (at.getTime() - existing.lastSentAt.getTime() < RESEND_COOLDOWN_MS) return { delivery: null };
      const windowOpen = at.getTime() - existing.windowStartedAt.getTime() < RESEND_WINDOW_MS;
      const sentInWindow = windowOpen ? existing.sendCount : 0;
      if (sentInWindow >= RESEND_MAX_PER_WINDOW) return { delivery: null };

      const rotated = await deps.pending.rotate(email, existing.lastSentAt, {
        role,
        tokenHash,
        expiresAt,
        lastSentAt: at,
        sendCount: sentInWindow + 1,
        windowStartedAt: windowOpen ? existing.windowStartedAt : at,
      });
      return { delivery: rotated ? deliver(email, token, role) : null };
    },

    async checkToken(token) {
      const found = await deps.pending.findByTokenHash(hashVerificationToken(token));
      if (!found) throw tokenInvalid();
      // An account that now owns the email makes the link useless: it must not invite a second registration.
      if (await deps.users.emailTaken(found.email)) throw tokenInvalid();
      if (now() >= found.expiresAt) throw tokenExpired();
      // A student link is only useful while student registration is open (re-checked at completion too).
      if (found.role === "student") assertStudentRegistrationOpen(studentsOpen);
      return { email: found.email, role: found.role };
    },
  };
}

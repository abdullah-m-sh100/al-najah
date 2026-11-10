import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { buildVerificationUrl, type MailService } from "../mail/index.js";
import type { AccountStatus, UserRole } from "./auth.constants.js";
import { SCHEMA_VERSION } from "./auth.constants.js";
import { systemClock, type Clock } from "./clock.js";
import { User } from "./models/user.model.js";
import { generateVerificationToken, hashVerificationToken } from "./verification-token.js";

/**
 * Email verification and resend (contract §4.2, §4.3, §2.5, §2.9 D-16).
 *
 * Control of the mailbox is proven only by presenting the token that was emailed to that address, and that proof
 * activates the credentials of the registration that issued the token. The token is consumed by a conditional
 * single-document update, which is atomic on a standalone MongoDB server: of any number of concurrent attempts
 * exactly one succeeds.
 *
 * Neither operation creates a session. Both touch only documents that carry the Sprint 1 marker (R-DB3).
 */

export interface VerificationDeps {
  mail: MailService;
  now?: Clock;
  frontendUrl: string;
  /** `EMAIL_VERIFICATION_TTL_HOURS`. */
  verificationTtlHours: number;
  /** `UNVERIFIED_ACCOUNT_TTL_HOURS`: an older unverified account "no longer exists" (§2.9). */
  unverifiedAccountTtlHours: number;
}

export interface VerifyEmailResult {
  email: string;
  role: UserRole;
  status: AccountStatus;
}

export interface ResendResult {
  /**
   * Resolves when the email attempt (if any) has finished; it never rejects. `null` when nothing was sent.
   * The HTTP handler does NOT wait for it: the response time must not reveal whether an email was sent.
   */
  delivery: Promise<void> | null;
}

export interface VerificationService {
  verifyEmail(token: string): Promise<VerifyEmailResult>;
  resendVerification(email: string): Promise<ResendResult>;
}

/** Resend limits of §4.3 (assumption A-2): at least 60 s apart, at most 5 sends per 24 hours (the first send counts). */
export const RESEND_COOLDOWN_MS = 60_000;
export const RESEND_MAX_PER_WINDOW = 5;
export const RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;

const HOUR_MS = 60 * 60 * 1000;
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

const tokenInvalid = () => new AppError(400, "VERIFICATION_TOKEN_INVALID", "The verification link is invalid or has already been used");
const tokenExpired = () => new AppError(400, "VERIFICATION_TOKEN_EXPIRED", "The verification link has expired. Request a new one.");

/** The status a verified account moves to (§2.2): teachers wait for an admin, students are approved. */
function statusAfterVerification(role: UserRole): AccountStatus | null {
  if (role === "teacher") return "pending_approval";
  if (role === "student") return "approved";
  return null; // an admin never goes through verification
}

export function createVerificationService(deps: VerificationDeps): VerificationService {
  const now = deps.now ?? systemClock;

  const findByTokenHash = (tokenHash: string) =>
    User.findOne({ "emailVerification.tokenHash": tokenHash, schemaVersion: SCHEMA_VERSION })
      .select("email role status emailVerification.expiresAt")
      .lean();

  return {
    async verifyEmail(token) {
      const tokenHash = hashVerificationToken(token);
      const at = now();

      // Unknown, malformed or already used: the hash matches no user (the used token's hash was cleared).
      const user = await findByTokenHash(tokenHash);
      if (!user) throw tokenInvalid();

      const next = statusAfterVerification(user.role);
      const expiresAt = user.emailVerification?.expiresAt ?? null;
      if (user.status !== "pending_verification" || next === null || expiresAt === null) throw tokenInvalid();
      if (at >= expiresAt) throw tokenExpired();

      // Consume the token atomically. The filter repeats every condition, so a concurrent attempt that already
      // consumed it (or a token that expired in between) matches nothing.
      const consumed = await User.findOneAndUpdate(
        {
          _id: user._id,
          schemaVersion: SCHEMA_VERSION,
          status: "pending_verification",
          "emailVerification.tokenHash": tokenHash,
          "emailVerification.expiresAt": { $gt: at },
        },
        {
          $set: {
            status: next,
            emailVerifiedAt: at,
            statusChangedAt: at,
            "emailVerification.tokenHash": null,
            "emailVerification.expiresAt": null,
          },
        },
        { projection: { _id: 1 } },
      ).lean();

      if (!consumed) {
        // Lost a race or expired in the meantime: say which, without changing anything.
        const again = await findByTokenHash(tokenHash);
        const stillExpiresAt = again?.emailVerification?.expiresAt ?? null;
        if (again && stillExpiresAt !== null && now() >= stillExpiresAt) throw tokenExpired();
        throw tokenInvalid();
      }

      return { email: user.email, role: user.role, status: next };
    },

    async resendVerification(email) {
      const at = now();

      const user = await User.findOne({ email, schemaVersion: SCHEMA_VERSION, status: "pending_verification" })
        .select("fullName email createdAt emailVerification.lastSentAt emailVerification.sendCount emailVerification.windowStartedAt")
        .lean();
      // Anything else — unknown, verified, another status, legacy — is a silent no-op (the caller answers identically).
      if (!user) return { delivery: null };

      // An unverified account past its retention "no longer exists" (§2.9), even if the sweeper has not run yet.
      if (at.getTime() - user.createdAt.getTime() >= deps.unverifiedAccountTtlHours * HOUR_MS) return { delivery: null };

      const verification = user.emailVerification;
      const lastSentAt = verification?.lastSentAt ?? null;
      if (lastSentAt !== null && at.getTime() - lastSentAt.getTime() < RESEND_COOLDOWN_MS) return { delivery: null };

      const windowStartedAt = verification?.windowStartedAt ?? null;
      const windowOpen = windowStartedAt !== null && at.getTime() - windowStartedAt.getTime() < RESEND_WINDOW_MS;
      const sentInWindow = windowOpen ? (verification?.sendCount ?? 0) : 0;
      if (sentInWindow >= RESEND_MAX_PER_WINDOW) return { delivery: null };

      const token = generateVerificationToken();
      // Optimistic concurrency: the update applies only if nobody sent in the meantime (lastSentAt unchanged), so
      // simultaneous requests produce one email. Replacing the hash invalidates the previous token.
      const rotated = await User.updateOne(
        {
          _id: user._id,
          schemaVersion: SCHEMA_VERSION,
          status: "pending_verification",
          "emailVerification.lastSentAt": lastSentAt,
        },
        {
          $set: {
            "emailVerification.tokenHash": hashVerificationToken(token),
            "emailVerification.expiresAt": new Date(at.getTime() + deps.verificationTtlHours * HOUR_MS),
            "emailVerification.lastSentAt": at,
            "emailVerification.sendCount": sentInWindow + 1,
            "emailVerification.windowStartedAt": windowOpen ? windowStartedAt : at,
          },
        },
      );
      if (rotated.modifiedCount !== 1) return { delivery: null };

      const delivery = deps.mail
        .sendVerificationEmail({
          to: user.email,
          fullName: user.fullName,
          verificationUrl: buildVerificationUrl(deps.frontendUrl, token),
          expiresInHours: deps.verificationTtlHours,
        })
        .catch((error: unknown) => {
          // Best effort, and no token, address or name in the log.
          logger.warn(`auth.resend.email_failed userId=${user._id.toString()} error=${errorName(error)}`);
        });
      return { delivery };
    },
  };
}

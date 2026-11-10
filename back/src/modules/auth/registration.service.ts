import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { buildVerificationUrl, type MailService } from "../mail/index.js";
import { toAuthUser, type AuthUserDto } from "./auth-user.mapper.js";
import type { RegisterTeacherInput } from "./auth.schemas.js";
import { systemClock, type Clock } from "./clock.js";
import type { PasswordHasher } from "./password-hasher.js";
import { isDuplicateKeyError, type RegistrationRepository } from "./registration.repository.js";
import { generateVerificationToken, hashVerificationToken } from "./verification-token.js";

/**
 * Teacher registration (contract §4.1, §2.9, decisions D-16 and the invariants I-1…I-3).
 *
 * The database is a standalone server, so there are no multi-document transactions. Order and compensation make a
 * failure leave at most a harmless orphan profile, never a teacher without a profile:
 *
 *   validate (already done) → hash → email lookup (any status, any case → 409, nothing modified) →
 *   new user id + token → insert profile → insert user (insert only) → send the email (best effort) → 201
 *
 * Nothing here ever creates a session or sets a cookie: registration does not log anyone in.
 */

export interface RegistrationDeps {
  repository: RegistrationRepository;
  mail: MailService;
  getPasswordHasher: () => Promise<PasswordHasher>;
  now?: Clock;
  /** `FRONTEND_URL`: the verification link points at the Frontend page, which then POSTs the token. */
  frontendUrl: string;
  /** `EMAIL_VERIFICATION_TTL_HOURS`. */
  verificationTtlHours: number;
  /** Pause between compensation attempts; injectable so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RegistrationService {
  registerTeacher(input: RegisterTeacherInput): Promise<AuthUserDto>;
}

/** Compensation: the first try plus two more, 100 ms apart (§2.9). */
const COMPENSATION_ATTEMPTS = 3;
const COMPENSATION_PAUSE_MS = 100;

const HOUR_MS = 60 * 60 * 1000;
const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A log-safe description of an error: its class only (messages may echo document values). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createRegistrationService(deps: RegistrationDeps): RegistrationService {
  const now = deps.now ?? systemClock;
  const sleep = deps.sleep ?? defaultSleep;

  const emailTaken = () => new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
  const internal = () => new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");

  /** Deletes the profile this request wrote. Never throws; if every attempt fails it logs ONE event and returns. */
  async function compensate(userId: Types.ObjectId, profileId: string): Promise<void> {
    for (let attempt = 1; attempt <= COMPENSATION_ATTEMPTS; attempt++) {
      try {
        await deps.repository.deleteProfileByUserId(userId);
        return;
      } catch {
        if (attempt < COMPENSATION_ATTEMPTS) await sleep(COMPENSATION_PAUSE_MS);
      }
    }
    // Ids only: never an email, name, phone, password or token (§2.9, AC-REG-10c). The sweeper (T-10) removes the orphan.
    logger.error(`auth.register.compensation_failed profileId=${profileId} userId=${userId.toString()}`);
  }

  return {
    async registerTeacher(input) {
      // 1. Hash first, as the contract orders it: a duplicate costs the same time as a success.
      const passwordHash = await (await deps.getPasswordHasher()).hash(input.password);

      // 2. Any existing account, in any status, current or legacy, blocks the address. Nothing is modified (D-16).
      if (await deps.repository.emailTaken(input.email)) throw emailTaken();

      // 3. Ids and the single-use token. Only the token's hash is stored.
      const userId = new Types.ObjectId();
      const token = generateVerificationToken();
      const createdAt = now();

      // 4. The profile first: a failure here leaves nothing to clean.
      let profileId: string;
      try {
        ({ id: profileId } = await deps.repository.insertProfile({
          userId,
          subjects: input.subjects,
          gradeLevels: input.gradeLevels,
          yearsOfExperience: input.yearsOfExperience,
          bio: input.bio,
        }));
      } catch (error) {
        logger.error(`auth.register.profile_insert_failed error=${errorName(error)}`);
        throw internal();
      }

      // 5. The user: insert only. The unique email index is the final duplicate guard (race).
      let created;
      try {
        created = await deps.repository.insertUser({
          _id: userId,
          fullName: input.fullName,
          email: input.email,
          phone: input.phone,
          passwordHash,
          createdAt,
          emailVerification: {
            tokenHash: hashVerificationToken(token),
            expiresAt: new Date(createdAt.getTime() + deps.verificationTtlHours * HOUR_MS),
            lastSentAt: createdAt,
            sendCount: 1, // this registration's own email is the first send of the 24-hour window
            windowStartedAt: createdAt,
          },
        });
      } catch (error) {
        await compensate(userId, profileId);
        if (isDuplicateKeyError(error)) throw emailTaken();
        logger.error(`auth.register.user_insert_failed error=${errorName(error)}`);
        throw internal();
      }

      // 6. The email is best effort: a delivery failure never fails the registration (the user can resend).
      try {
        await deps.mail.sendVerificationEmail({
          to: created.email,
          fullName: created.fullName,
          verificationUrl: buildVerificationUrl(deps.frontendUrl, token),
          expiresInHours: deps.verificationTtlHours,
        });
      } catch (error) {
        logger.warn(`auth.register.email_failed userId=${created.id} error=${errorName(error)}`);
      }

      return toAuthUser(
        {
          _id: { toString: () => created.id },
          fullName: created.fullName,
          email: created.email,
          phone: created.phone,
          role: "teacher",
          status: "pending_verification",
          emailVerifiedAt: null,
          createdAt: created.createdAt,
          lastLoginAt: null,
        },
        { subjects: input.subjects, gradeLevels: input.gradeLevels, yearsOfExperience: input.yearsOfExperience, bio: input.bio },
      );
    },
  };
}

import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { toAuthUser, type AuthUserDto } from "./auth-user.mapper.js";
import { passwordEqualsIdentity, type CompleteRegistrationInput } from "./auth.schemas.js";
import { systemClock, type Clock } from "./clock.js";
import type { PasswordHasher } from "./password-hasher.js";
import { tokenExpired, tokenInvalid } from "./pending-registration.service.js";
import type { PendingRegistrationRepository } from "./pending-registration.repository.js";
import { isDuplicateKeyError, type RegistrationRepository } from "./registration.repository.js";
import { hashVerificationToken } from "./verification-token.js";

/**
 * Email-first registration, step 3: the account is created (contract v0.4 §2.9, §4.3a, decision D-21).
 *
 * This is the only place a teacher `users` / `teacherProfiles` document is created, and it can only be reached
 * with a valid verification token — i.e. by whoever controls the mailbox. The password and the profile are the
 * ones submitted HERE; nothing submitted before the mailbox was proven exists anywhere.
 *
 * The database is a standalone server, so there are no multi-document transactions. Order and compensation make a
 * failure leave at most a harmless orphan profile, never a teacher without a profile; and the token is consumed
 * only AFTER the user exists, so every failure before that point can be retried with the same link:
 *
 *   validate (done) → token lookup → email-owned check → policy → hash → insert profile → insert user →
 *   consume the token → 201
 *
 * Nothing here creates a session or sets a cookie.
 */

export interface CompletionDeps {
  pending: PendingRegistrationRepository;
  repository: RegistrationRepository;
  getPasswordHasher: () => Promise<PasswordHasher>;
  now?: Clock;
  /** Pause between compensation attempts; injectable so tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface RegistrationService {
  completeRegistration(input: CompleteRegistrationInput): Promise<AuthUserDto>;
}

/** Compensation: the first try plus two more, 100 ms apart (§2.9). */
const COMPENSATION_ATTEMPTS = 3;
const COMPENSATION_PAUSE_MS = 100;

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A log-safe description of an error: its class only (driver messages may echo document values). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createRegistrationService(deps: CompletionDeps): RegistrationService {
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
    // Ids only: never an email, name, phone, password or token (§2.9, AC-CMP-09c). The sweeper (T-10) removes the orphan.
    logger.error(`auth.register.compensation_failed profileId=${profileId} userId=${userId.toString()}`);
  }

  return {
    async completeRegistration(input) {
      const tokenHash = hashVerificationToken(input.token);
      const at = now();

      // 1. The capability: a valid, unexpired token. Cheap checks first, so a bad token never costs a hash.
      const pending = await deps.pending.findByTokenHash(tokenHash);
      if (!pending) throw tokenInvalid();
      // A student link cannot complete a teacher registration (Sprint 3 §P): for this form it is simply not a valid link.
      if (pending.role !== "teacher") throw tokenInvalid();
      if (at >= pending.expiresAt) throw tokenExpired();
      const email = pending.email;

      // 2. An account that already owns the email makes the token useless. Nothing is modified (I-4).
      if (await deps.repository.emailTaken(email)) throw tokenInvalid();

      // 3. The policy rule that needs the email (§2.7.4).
      if (passwordEqualsIdentity(input.password, email, input.phone)) {
        throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", [
          { path: "password", code: "weak_password", message: "Password does not meet the password policy" },
        ]);
      }

      // 4. Hash the password the completer chose now.
      const passwordHash = await (await deps.getPasswordHasher()).hash(input.password);

      // 5. The profile first: a failure leaves nothing to clean, and the token stays valid for a retry.
      const userId = new Types.ObjectId();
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

      // 6. The user: insert only. The unique email index is the final duplicate guard (race).
      let created;
      try {
        created = await deps.repository.insertUser({ _id: userId, fullName: input.fullName, email, phone: input.phone, passwordHash, createdAt: at });
      } catch (error) {
        await compensate(userId, profileId);
        if (isDuplicateKeyError(error)) throw emailTaken();
        logger.error(`auth.register.user_insert_failed error=${errorName(error)}`);
        throw internal(); // the token is untouched: the same submission can be retried
      }

      // 7. Consume the token only now that the user exists. A failure is harmless: the email is owned by a user,
      //    so the token answers INVALID and cannot create a second account.
      try {
        await deps.pending.deleteByTokenHash(tokenHash);
      } catch (error) {
        logger.warn(`auth.register.pending_cleanup_failed userId=${created.id} error=${errorName(error)}`);
      }

      return toAuthUser(
        {
          _id: { toString: () => created.id },
          fullName: created.fullName,
          email: created.email,
          phone: created.phone,
          role: "teacher",
          status: "pending_approval",
          emailVerifiedAt: created.createdAt,
          createdAt: created.createdAt,
          lastLoginAt: null,
        },
        { subjects: input.subjects, gradeLevels: input.gradeLevels, yearsOfExperience: input.yearsOfExperience, bio: input.bio },
      );
    },
  };
}

import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { invalidGroupCode } from "../memberships/membership.errors.js";
import { toStudentMembership, type StudentMembershipDto } from "../memberships/membership.mapper.js";
import { toAuthUser, type AuthUserDto } from "./auth-user.mapper.js";
import { passwordEqualsIdentity, type CompleteStudentRegistrationInput } from "./auth.schemas.js";
import { systemClock, type Clock } from "./clock.js";
import type { PasswordHasher } from "./password-hasher.js";
import { tokenExpired, tokenInvalid } from "./pending-registration.service.js";
import type { PendingRegistrationRepository } from "./pending-registration.repository.js";
import { isDuplicateKeyError } from "./registration.repository.js";
import { assertAdultCategory, assertStudentRegistrationOpen } from "./student-registration.policy.js";
import type { StudentRegistrationStore } from "./student-registration.repository.js";
import { hashVerificationToken } from "./verification-token.js";

/**
 * Adult student registration, step 3 (Sprint 3 contract §P, plan §4). The only place a student account is created,
 * reachable only with a valid student verification token — i.e. by whoever controls the mailbox — and only while the
 * release gate is open and the declared category is `adult`.
 *
 * Standalone MongoDB: NO multi-document transaction, and no cross-collection atomicity is claimed. Order:
 *
 *   gate · age → token (student role) → email not owned → password policy → index readiness → group code
 *   → hash → insert profile → insert user → insert pending membership → consume the token → 201
 *
 * Everything that can be checked is checked before the first write. A failure before the user exists leaves at most a
 * compensated profile and the SAME link still works. Once the user exists it is never deleted: a failed membership
 * insert is reported as `membershipStatus: "not_created"` and repaired by the student (log in, enter the code again —
 * idempotent by the unique pair index). An account without a membership has no group access. No session is created.
 */

export interface StudentRegistrationDeps {
  pending: PendingRegistrationRepository;
  store: StudentRegistrationStore;
  getPasswordHasher: () => Promise<PasswordHasher>;
  /** `STUDENT_REGISTRATION_ENABLED`. Absent = closed. */
  enabled?: boolean;
  now?: Clock;
  sleep?: (ms: number) => Promise<void>;
}

export type MembershipCreation = "pending" | "not_created";

export interface StudentRegistrationResult {
  user: AuthUserDto;
  membership: StudentMembershipDto | null;
  membershipStatus: MembershipCreation;
}

export interface StudentRegistrationService {
  readonly enabled: boolean;
  completeRegistration(input: CompleteStudentRegistrationInput): Promise<StudentRegistrationResult>;
}

const COMPENSATION_ATTEMPTS = 3;
const COMPENSATION_PAUSE_MS = 100;
const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createStudentRegistrationService(deps: StudentRegistrationDeps): StudentRegistrationService {
  const now = deps.now ?? systemClock;
  const sleep = deps.sleep ?? defaultSleep;
  const enabled = deps.enabled === true;

  const emailTaken = () => new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists");
  const internal = () => new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");

  async function compensate(userId: Types.ObjectId, profileId: string): Promise<void> {
    for (let attempt = 1; attempt <= COMPENSATION_ATTEMPTS; attempt++) {
      try {
        await deps.store.deleteProfileByUserId(userId);
        return;
      } catch {
        if (attempt < COMPENSATION_ATTEMPTS) await sleep(COMPENSATION_PAUSE_MS);
      }
    }
    // Ids only. The orphan profile is harmless (no user, no access) and is reported here.
    logger.error(`students.register.compensation_failed profileId=${profileId} userId=${userId.toString()}`);
  }

  return {
    enabled,

    async completeRegistration(input) {
      // 1. The release gate and the age policy, before anything is read.
      assertStudentRegistrationOpen(enabled);
      assertAdultCategory(input.ageCategory);

      // 2. The capability: a valid, unexpired STUDENT token.
      const tokenHash = hashVerificationToken(input.token);
      const at = now();
      const pending = await deps.pending.findByTokenHash(tokenHash);
      if (!pending || pending.role !== "student") throw tokenInvalid();
      if (at >= pending.expiresAt) throw tokenExpired();
      const email = pending.email;

      // 3. An account that owns the email makes the token useless (nothing is modified).
      if (await deps.store.emailTaken(email)) throw tokenInvalid();

      // 4. The policy rule that needs the email (and the optional phone).
      if (passwordEqualsIdentity(input.password, email, input.phone)) {
        throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", [
          { path: "password", code: "weak_password", message: "Password does not meet the password policy" },
        ]);
      }

      // 5. The unique indexes the writes rely on (503, nothing written).
      await deps.store.ensureIndexes();

      // 6. The group code: generic error, counted by the code-attempt limits (route).
      const group = await deps.store.findJoinableGroup(input.groupCode);
      if (!group) throw invalidGroupCode();

      // 7. Hash the password chosen now.
      const passwordHash = await (await deps.getPasswordHasher()).hash(input.password);

      // 8. The profile first: a failure leaves nothing, and the token stays valid for a retry.
      const userId = new Types.ObjectId();
      let profileId: string;
      try {
        ({ id: profileId } = await deps.store.insertProfile({ userId, ageDeclaredAt: at }));
      } catch (error) {
        logger.error(`students.register.profile_insert_failed error=${errorName(error)}`);
        throw internal();
      }

      // 9. The user. The unique email index is the final duplicate guard (race).
      let created;
      try {
        created = await deps.store.insertUser({ _id: userId, fullName: input.fullName, email, phone: input.phone, passwordHash, createdAt: at });
      } catch (error) {
        await compensate(userId, profileId);
        if (isDuplicateKeyError(error)) throw emailTaken();
        logger.error(`students.register.user_insert_failed error=${errorName(error)}`);
        throw internal();
      }

      // 10. The pending membership. From here on the account is kept whatever happens.
      let membership: StudentMembershipDto | null = null;
      try {
        const stored = await deps.store.insertPendingMembership(userId, group, at);
        membership = toStudentMembership(stored, { _id: group.id, name: group.name });
      } catch (error) {
        logger.error(`students.register.membership_insert_failed userId=${created.id} groupId=${group.id.toString()} error=${errorName(error)}`);
      }

      // 11. Consume the token only now. A failure is harmless: the email is owned, so the token answers INVALID.
      try {
        await deps.pending.deleteByTokenHash(tokenHash);
      } catch (error) {
        logger.warn(`students.register.pending_cleanup_failed userId=${created.id} error=${errorName(error)}`);
      }

      logger.info(`students.registered userId=${created.id} membership=${membership ? "pending" : "not_created"}`);
      return {
        user: toAuthUser({
          _id: { toString: () => created.id },
          fullName: created.fullName,
          email: created.email,
          phone: created.phone,
          role: "student",
          status: "approved",
          emailVerifiedAt: created.createdAt,
          createdAt: created.createdAt,
          lastLoginAt: null,
        }),
        membership,
        membershipStatus: membership ? "pending" : "not_created",
      };
    },
  };
}

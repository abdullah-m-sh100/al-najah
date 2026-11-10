import type { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { toAuthUser, type AuthUserDto } from "./auth-user.mapper.js";
import type { AccountStatus, UserRole } from "./auth.constants.js";
import { SCHEMA_VERSION } from "./auth.constants.js";
import { systemClock, type Clock } from "./clock.js";
import { TeacherProfile } from "./models/teacher-profile.model.js";
import { User } from "./models/user.model.js";
import type { PasswordHasher } from "./password-hasher.js";
import type { CreatedSession, SessionClientInfo, SessionService } from "./session.service.js";

/**
 * Login (contract §4.4, §2.6, §2.7.3, D-10, D-13).
 *
 * Order, exactly as the contract states it — the account status is revealed only AFTER the password is proven:
 *   look the user up (absent or legacy → a dummy verification, so timing does not tell) → verify the password
 *   (`INVALID_CREDENTIALS` for an unknown email and for a wrong password alike) → status gate → integrity check →
 *   revoke the session the request presented (no fixation) → create a new opaque session → update `lastLoginAt`
 *   and rehash an outdated hash → respond.
 *
 * Neither the password, a hash, the token nor the email is ever logged: log events carry user ids and names only.
 */

export interface LoginDeps {
  getPasswordHasher: () => Promise<PasswordHasher>;
  sessions: SessionService;
  now?: Clock;
}

export interface LoginInput {
  email: string;
  password: string;
  /** The session token the request presented, if any: it is revoked and replaced (§2.6, AC-LOG-07). */
  presentedToken?: string | null;
  client?: SessionClientInfo;
}

export interface LoginResult {
  user: AuthUserDto;
  session: CreatedSession;
}

export interface LoginService {
  login(input: LoginInput): Promise<LoginResult>;
}

const invalidCredentials = () => new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
const internal = () => new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");

interface LoginUser {
  _id: Types.ObjectId;
  fullName: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  status: AccountStatus;
  statusReason?: string | null;
  emailVerifiedAt?: Date | null;
  createdAt: Date;
  lastLoginAt?: Date | null;
  passwordHash?: string;
  schemaVersion?: number;
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createLoginService(deps: LoginDeps): LoginService {
  const now = deps.now ?? systemClock;

  async function findUser(email: string): Promise<LoginUser | null> {
    const found = (await User.findOne({ email })
      .select("+passwordHash fullName email phone role status statusReason emailVerifiedAt createdAt lastLoginAt schemaVersion")
      .lean()) as LoginUser | null;
    if (!found) return null;
    if (found.schemaVersion !== SCHEMA_VERSION) {
      // A pre-existing document that this project did not write (R-DB3): never authenticated, never modified.
      // Id only — no email, no field value (contract §2.13).
      logger.warn(`auth.legacy_user_encountered id=${found._id.toString()}`);
      return null;
    }
    return found;
  }

  return {
    async login({ email, password, presentedToken, client }) {
      const hasher = await deps.getPasswordHasher();

      // 1-2. Unknown (or legacy) email: spend the same time as a real verification, then answer like a wrong password.
      const user = await findUser(email);
      if (!user || typeof user.passwordHash !== "string") {
        await hasher.verifyDummy(password);
        logger.info("auth.login.failed");
        throw invalidCredentials();
      }

      // 3. The password. A wrong one never reveals the account's status.
      if (!(await hasher.verify(user.passwordHash, password))) {
        logger.info("auth.login.failed");
        throw invalidCredentials();
      }

      // 4. The status gate — only now that the password is proven.
      switch (user.status) {
        case "pending_verification":
          throw new AppError(403, "EMAIL_NOT_VERIFIED", "Email not verified");
        case "rejected":
          throw new AppError(403, "ACCOUNT_REJECTED", "Your account application was not approved", { reason: user.statusReason ?? null });
        case "suspended":
          throw new AppError(403, "ACCOUNT_SUSPENDED", "Your account is suspended", { reason: user.statusReason ?? null });
        default:
          break; // pending_approval (restricted session, OD-18) and approved continue
      }

      // A teacher without a profile is corrupt data: fail loudly, never guess, never create a session (AC-REG-13).
      const profile = user.role === "teacher" ? await TeacherProfile.findOne({ userId: user._id }).lean() : null;
      if (user.role === "teacher" && !profile) {
        logger.error(`auth.integrity.missing_profile userId=${user._id.toString()}`);
        throw internal();
      }

      // 5. No session fixation: whatever session the request presented is revoked and replaced.
      if (presentedToken) await deps.sessions.revokeByToken(presentedToken);
      const session = await deps.sessions.createSession(user._id, client ?? {});

      // 6. Bookkeeping. Rehashing keeps `passwordChangedAt` untouched (it is not a password change, so no session dies).
      const at = now();
      const update: Record<string, unknown> = { lastLoginAt: at };
      if (hasher.needsRehash(user.passwordHash)) {
        try {
          update.passwordHash = await hasher.hash(password);
        } catch (error) {
          logger.warn(`auth.login.rehash_failed userId=${user._id.toString()} error=${errorName(error)}`);
        }
      }
      await User.updateOne({ _id: user._id, schemaVersion: SCHEMA_VERSION }, { $set: update });
      logger.info(`auth.login.success userId=${user._id.toString()}`);

      return { user: toAuthUser({ ...user, lastLoginAt: at }, profile), session };
    },
  };
}

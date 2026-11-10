import { Types } from "mongoose";

import { env } from "../../config/env.js";
import { logger } from "../../utils/logger.js";
import type { SessionCookieRead } from "../../utils/cookies.js";
import { LIMITS, SCHEMA_VERSION } from "./auth.constants.js";
import type { AuthenticatedUser } from "./auth.types.js";
import { systemClock, type Clock } from "./clock.js";
import { Session } from "./models/session.model.js";
import { User } from "./models/user.model.js";
import { generateSessionToken, hashSessionToken } from "./session-token.js";

/**
 * MongoDB-backed opaque sessions (contract §2.3, §2.6, §2.6.1, decision D-13). No JWT.
 *
 * Every decision is made on the server, against the injected clock, from the stored session and a fresh read
 * of the user. Nothing the browser holds (the cookie's `Max-Age`, its expiry) is trusted, and the database's
 * TTL index is never consulted: a session document that still exists can still be expired.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface SessionServiceOptions {
  /** Idle lifetime (`SESSION_IDLE_TTL_DAYS`). */
  idleTtlMs: number;
  /** Absolute lifetime (`SESSION_ABSOLUTE_TTL_DAYS`); never extended. */
  absoluteTtlMs: number;
  /** Minimum time between two renewal writes of one session. The contract fixes it at one hour. */
  renewalIntervalMs?: number;
  now?: Clock;
}

export interface CreatedSession {
  /** The raw token: it goes into the `Set-Cookie` header and nowhere else. */
  token: string;
  sessionId: string;
  expiresAt: Date;
  absoluteExpiresAt: Date;
  /** Cookie `Max-Age`: the seconds until `expiresAt`. */
  maxAgeSeconds: number;
}

export interface SessionClientInfo {
  userAgent?: string | null;
  ip?: string | null;
}

export type AuthFailureCode = "UNAUTHENTICATED" | "SESSION_EXPIRED" | "ACCOUNT_REJECTED" | "ACCOUNT_SUSPENDED";

export interface AuthFailure {
  ok: false;
  status: 401 | 403;
  code: AuthFailureCode;
  message: string;
  details?: { reason: string | null };
  /** The response must carry the clearing `Set-Cookie`. */
  clearCookie: boolean;
}

export interface AuthSuccess {
  ok: true;
  user: AuthenticatedUser;
  sessionId: string;
  /** Set when the session was renewed: the cookie must be re-sent with this `Max-Age`. */
  renewedMaxAgeSeconds: number | null;
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface AuthenticateInput extends SessionClientInfo {
  cookie: SessionCookieRead;
  /** Result of `isFrontendInitiated(request)`: only such requests may renew (§2.11.3 S-2). */
  frontendInitiated: boolean;
}

export interface SessionService {
  /** Creates a session and returns the raw token (shown once, to be put into the cookie). */
  createSession(userId: Types.ObjectId | string, client?: SessionClientInfo): Promise<CreatedSession>;
  /** The six steps of §2.6.1. Never throws for a bad cookie; database errors propagate. */
  authenticate(input: AuthenticateInput): Promise<AuthResult>;
  /** Logout: revokes the session of this token. Missing, expired and revoked sessions are fine (always resolves). */
  revokeByToken(token: string): Promise<void>;
  /** Admin reject/suspend, password change: revokes every live session of a user. Returns how many. */
  revokeAllForUser(userId: Types.ObjectId | string): Promise<number>;
}

const MESSAGES: Record<AuthFailureCode, string> = {
  UNAUTHENTICATED: "Authentication required",
  SESSION_EXPIRED: "Your session has expired. Please log in again.",
  ACCOUNT_REJECTED: "Your account application was not approved",
  ACCOUNT_SUSPENDED: "Your account is suspended",
};

function failure(
  status: 401 | 403,
  code: AuthFailureCode,
  clearCookie: boolean,
  details?: { reason: string | null },
): AuthFailure {
  return { ok: false, status, code, message: MESSAGES[code], clearCookie, ...(details ? { details } : {}) };
}

const truncate = (value: string | null | undefined, max: number): string | null =>
  typeof value === "string" && value !== "" ? value.slice(0, max) : null;

export function createSessionService(options: SessionServiceOptions): SessionService {
  const now = options.now ?? systemClock;
  const renewalIntervalMs = options.renewalIntervalMs ?? HOUR_MS;

  /** `expiresAt` for a session that is used at `at`: idle lifetime, capped by the absolute lifetime. */
  const idleExpiry = (at: Date, absoluteExpiresAt: Date): Date =>
    new Date(Math.min(at.getTime() + options.idleTtlMs, absoluteExpiresAt.getTime()));

  const maxAgeSeconds = (from: Date, until: Date): number => Math.max(0, Math.floor((until.getTime() - from.getTime()) / 1000));

  async function revokeSessionById(sessionId: Types.ObjectId, at: Date): Promise<void> {
    await Session.updateOne({ _id: sessionId, revokedAt: null }, { $set: { revokedAt: at } });
  }

  return {
    async createSession(userId, client = {}) {
      const createdAt = now();
      const absoluteExpiresAt = new Date(createdAt.getTime() + options.absoluteTtlMs);
      const expiresAt = idleExpiry(createdAt, absoluteExpiresAt);
      const token = generateSessionToken();

      const session = await Session.create({
        userId: new Types.ObjectId(userId),
        tokenHash: hashSessionToken(token),
        createdAt,
        lastUsedAt: createdAt,
        expiresAt,
        absoluteExpiresAt,
        revokedAt: null,
        userAgent: truncate(client.userAgent, LIMITS.userAgent.max),
        ip: truncate(client.ip, LIMITS.ip.max),
      });

      return {
        token,
        sessionId: session._id.toString(),
        expiresAt,
        absoluteExpiresAt,
        maxAgeSeconds: maxAgeSeconds(createdAt, expiresAt),
      };
    },

    async authenticate({ cookie, frontendInitiated, userAgent, ip }) {
      // Step 1 — the cookie. Absent: nothing to clear. Present but malformed: clear it.
      if (cookie.state === "absent") return failure(401, "UNAUTHENTICATED", false);
      if (cookie.state === "invalid") return failure(401, "UNAUTHENTICATED", true);

      // Step 2 — find the session by the hash of the token.
      const session = await Session.findOne({ tokenHash: hashSessionToken(cookie.value) });
      if (!session) return failure(401, "UNAUTHENTICATED", true);

      // Step 3 — revoked, idle expiry, absolute expiry. Stored values, server clock, even if the document exists.
      const at = now();
      if (session.revokedAt != null || at >= session.expiresAt || at >= session.absoluteExpiresAt) {
        return failure(401, "SESSION_EXPIRED", true);
      }

      // Step 4 — revalidate the user on every request (S-6). Legacy documents (no marker) are invisible here.
      const user = await User.findOne({ _id: session.userId, schemaVersion: SCHEMA_VERSION })
        .select("fullName email phone role status statusReason emailVerifiedAt createdAt lastLoginAt passwordChangedAt")
        .lean();

      if (!user) {
        await Session.deleteOne({ _id: session._id });
        return failure(401, "UNAUTHENTICATED", true);
      }

      if (user.passwordChangedAt > session.createdAt) {
        await revokeSessionById(session._id, at);
        return failure(401, "SESSION_EXPIRED", true);
      }

      if (user.status === "rejected" || user.status === "suspended") {
        await revokeSessionById(session._id, at);
        return failure(403, user.status === "rejected" ? "ACCOUNT_REJECTED" : "ACCOUNT_SUSPENDED", true, {
          reason: user.statusReason ?? null,
        });
      }

      if (user.status === "pending_verification") {
        // Should never have a session: treat it as corrupt and end it.
        await revokeSessionById(session._id, at);
        logger.warn(`auth.session.pending_verification_user user=${user._id.toString()}`);
        return failure(401, "SESSION_EXPIRED", true);
      }

      // Step 5 — renewal, only after steps 1-4 passed, throttled, Frontend-originated requests only.
      let renewedMaxAgeSeconds: number | null = null;
      if (frontendInitiated && at.getTime() - session.lastUsedAt.getTime() >= renewalIntervalMs) {
        const expiresAt = idleExpiry(at, session.absoluteExpiresAt);
        const update: Record<string, unknown> = { lastUsedAt: at, expiresAt };
        const lastIp = truncate(ip, LIMITS.ip.max);
        if (lastIp !== null) update.ip = lastIp;
        const lastAgent = truncate(userAgent, LIMITS.userAgent.max);
        if (lastAgent !== null) update.userAgent = lastAgent;

        const renewed = await Session.updateOne({ _id: session._id, revokedAt: null }, { $set: update });
        if (renewed.modifiedCount === 1) renewedMaxAgeSeconds = maxAgeSeconds(at, expiresAt);
      }

      // Step 6 — hand the user to the route. No password hash or verification state is ever included.
      return {
        ok: true,
        sessionId: session._id.toString(),
        renewedMaxAgeSeconds,
        user: {
          _id: user._id,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone ?? null,
          role: user.role,
          status: user.status,
          emailVerifiedAt: user.emailVerifiedAt ?? null,
          createdAt: user.createdAt,
          lastLoginAt: user.lastLoginAt ?? null,
        },
      };
    },

    async revokeByToken(token) {
      await Session.updateOne({ tokenHash: hashSessionToken(token), revokedAt: null }, { $set: { revokedAt: now() } });
    },

    async revokeAllForUser(userId) {
      const result = await Session.updateMany({ userId: new Types.ObjectId(userId), revokedAt: null }, { $set: { revokedAt: now() } });
      return result.modifiedCount;
    },
  };
}

let shared: SessionService | null = null;

/** The process-wide service, configured from the environment (`SESSION_IDLE_TTL_DAYS`, `SESSION_ABSOLUTE_TTL_DAYS`). */
export function getSessionService(): SessionService {
  shared ??= createSessionService({
    idleTtlMs: env.SESSION_IDLE_TTL_DAYS * DAY_MS,
    absoluteTtlMs: env.SESSION_ABSOLUTE_TTL_DAYS * DAY_MS,
  });
  return shared;
}

import type { RequestHandler } from "express";

import { env } from "../../config/env.js";
import { sendError } from "../../utils/api-response.js";
import { clearSessionCookie, readSessionCookie, setSessionCookie } from "../../utils/cookies.js";
import type { UserRole } from "./auth.constants.js";
import { isFrontendInitiatedRequest } from "./frontend-initiated.js";
import { getSessionService, type SessionService } from "./session.service.js";

/**
 * Reusable authentication and authorisation middleware for every later sprint (contract §5.2). The server is
 * the source of truth; Frontend route guards only improve the experience.
 *
 * Applied in this order, and the first failing check answers:
 *   requireAuth  →  requireRole(...roles)  →  requireApproved
 */

export interface AuthMiddleware {
  /** The checks of §2.6.1 on every request. Attaches `req.auth`. `401 UNAUTHENTICATED` / `401 SESSION_EXPIRED` / `403 ACCOUNT_*`. */
  requireAuth: RequestHandler;
  /** `403 FORBIDDEN` unless `req.auth.user.role` is one of `roles`. */
  requireRole: (...roles: UserRole[]) => RequestHandler;
  /** `403 ACCOUNT_NOT_APPROVED` (`details.status`) unless the account is `approved`. */
  requireApproved: RequestHandler;
}

export function createAuthMiddleware(
  service: SessionService,
  allowedOrigin: string = env.FRONTEND_URL,
): AuthMiddleware {
  const requireAuth: RequestHandler = async (req, res, next) => {
    const cookie = readSessionCookie(req);

    // Express 5 forwards a rejection of this async handler to the error handler (a database failure → 500).
    const result = await service.authenticate({
      cookie,
      frontendInitiated: isFrontendInitiatedRequest(req, allowedOrigin),
      ip: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
    });

    if (!result.ok) {
      if (result.clearCookie) clearSessionCookie(res);
      sendError(res, result.status, result.code, result.message, result.details);
      return;
    }

    // Renewal: re-send the same token with the new Max-Age. The token itself is never logged or returned.
    if (result.renewedMaxAgeSeconds !== null && cookie.state === "valid") {
      setSessionCookie(res, cookie.value, result.renewedMaxAgeSeconds);
    }

    req.auth = { user: result.user, sessionId: result.sessionId };
    next();
  };

  const requireRole =
    (...roles: UserRole[]): RequestHandler =>
    (req, res, next) => {
      const auth = req.auth;
      if (!auth) {
        // Wiring mistake (requireRole without requireAuth in front of it): fail closed.
        sendError(res, 401, "UNAUTHENTICATED", "Authentication required");
        return;
      }
      if (!roles.includes(auth.user.role)) {
        sendError(res, 403, "FORBIDDEN", "You do not have access to this resource");
        return;
      }
      next();
    };

  const requireApproved: RequestHandler = (req, res, next) => {
    const auth = req.auth;
    if (!auth) {
      sendError(res, 401, "UNAUTHENTICATED", "Authentication required");
      return;
    }
    if (auth.user.status !== "approved") {
      sendError(res, 403, "ACCOUNT_NOT_APPROVED", "Your account is not approved yet", { status: auth.user.status });
      return;
    }
    next();
  };

  return { requireAuth, requireRole, requireApproved };
}

let shared: AuthMiddleware | null = null;

/** The middleware wired to the process-wide session service. */
export function getAuthMiddleware(): AuthMiddleware {
  shared ??= createAuthMiddleware(getSessionService());
  return shared;
}

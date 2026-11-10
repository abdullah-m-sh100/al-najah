import type { Types } from "mongoose";

import type { AccountStatus, UserRole } from "./auth.constants.js";

/**
 * The user `requireAuth` attaches to the request. Loaded fresh from the database on every request
 * (contract S-6), and deliberately without any secret: no password hash, no verification state.
 */
export interface AuthenticatedUser {
  _id: Types.ObjectId;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  lastLoginAt: Date | null;
}

export interface AuthContext {
  user: AuthenticatedUser;
  /** Id of the session document (never the token). */
  sessionId: string;
}

declare global {
  // Express's own extension point for request properties.
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

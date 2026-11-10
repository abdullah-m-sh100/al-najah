import type { SessionService } from "../../src/modules/auth/session.service.js";

/**
 * A session service that never touches a database, for tests of the guard pipeline that run without MongoDB
 * (origin, content type, rate limits, route table). It authenticates nobody and revokes nothing.
 */
export const noDatabaseSessions: SessionService = {
  async createSession() {
    throw new Error("no database in this test");
  },
  async authenticate({ cookie }) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", message: "Authentication required", clearCookie: cookie.state === "invalid" };
  },
  async revokeByToken() {},
  async revokeAllForUser() {
    return 0;
  },
};

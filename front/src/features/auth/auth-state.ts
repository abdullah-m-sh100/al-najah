import type { AuthState, AuthUser } from "./types";

/**
 * The state container behind `AuthProvider` — contract §7.3. A pure reducer so every transition can be tested
 * without React or a network.
 *
 * `state` is exactly the contract's `AuthState`. Two things the contract does not put in that union live next to it:
 * - `connectionError`: the first `GET /auth/me` could not be answered at all (network, 5xx, rate limit). The user is
 *   treated as signed out, and the pages say the server could not be reached instead of pretending nothing is wrong.
 * - `blockedNotice`: a `403 ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED` from an authenticated call, to be shown on `/login`.
 *
 * Keep the imports of this file type-only: the unit tests load it directly with Node.
 */

export interface BlockedNotice {
  status: "rejected" | "suspended";
  /** Admin-written text meant for the user (§4.4), or null. */
  reason: string | null;
}

export interface AuthStore {
  state: AuthState;
  connectionError: boolean;
  blockedNotice: BlockedNotice | null;
}

export type AuthAction =
  | { type: "me/success"; user: AuthUser }
  /** `401` from `GET /auth/me`. `expired` only for `SESSION_EXPIRED` (§7.3). */
  | { type: "me/unauthenticated"; expired: boolean }
  | { type: "me/blocked"; notice: BlockedNotice }
  /** The initial `GET /auth/me` got no usable answer. */
  | { type: "me/connection-error" }
  | { type: "login/success"; user: AuthUser }
  | { type: "logout" }
  /** A later authenticated call answered `401 SESSION_EXPIRED` / `UNAUTHENTICATED` (§7.6). */
  | { type: "session/expired" }
  | { type: "notice/clear" };

export const initialAuthStore: AuthStore = {
  state: { status: "loading", user: null },
  connectionError: false,
  blockedNotice: null,
};

export function authReducer(store: AuthStore, action: AuthAction): AuthStore {
  switch (action.type) {
    case "me/success":
      return { state: { status: "authenticated", user: action.user }, connectionError: false, blockedNotice: null };

    case "login/success":
      return { state: { status: "authenticated", user: action.user }, connectionError: false, blockedNotice: null };

    case "me/unauthenticated":
      return {
        state: action.expired
          ? { status: "unauthenticated", user: null, reason: "expired" }
          : { status: "unauthenticated", user: null },
        connectionError: false,
        blockedNotice: store.blockedNotice,
      };

    case "me/blocked":
      return {
        state: { status: "unauthenticated", user: null },
        connectionError: false,
        blockedNotice: action.notice,
      };

    case "me/connection-error":
      // Only the very first answer can fail this way; a later failure never signs a user out.
      if (store.state.status !== "loading") return store;
      return { state: { status: "unauthenticated", user: null }, connectionError: true, blockedNotice: null };

    case "logout":
      return {
        state: { status: "unauthenticated", user: null, reason: "logged_out" },
        connectionError: false,
        blockedNotice: null,
      };

    case "session/expired":
      return {
        state: { status: "unauthenticated", user: null, reason: "expired" },
        connectionError: false,
        blockedNotice: null,
      };

    case "notice/clear":
      return store.blockedNotice === null ? store : { ...store, blockedNotice: null };

    default:
      return store;
  }
}

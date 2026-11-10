"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isApiError } from "@/lib/api-client";

import { getMe, login as loginRequest, logout as logoutRequest } from "../api";
import { authReducer, initialAuthStore, type BlockedNotice } from "../auth-state";
import { ROUTES, sessionExpiredUrl } from "../navigation";
import type { AuthState, AuthUser, LoginRequest } from "../types";

/**
 * Authentication state for the whole app (contract §7.3, §7.6). The session itself is an HttpOnly cookie that
 * only the browser and the API handle: nothing here reads, stores or forwards a token, and nothing is kept in
 * localStorage or sessionStorage. This provider only remembers *who the API says is signed in*.
 *
 * Everything it decides (redirects, hiding pages) is for the user's convenience. The API stays the authority.
 */

/** Window focus refreshes the user at most this often (the API allows 120 requests a minute per IP). */
const FOCUS_REFRESH_MIN_INTERVAL_MS = 15_000;

export type RefreshResult =
  | { ok: true; user: AuthUser }
  /** `handled`: the error was a session problem and the provider already redirected. */
  | { ok: false; error: unknown; handled: boolean };

interface AuthContextValue {
  /** Exactly the contract's `AuthState`. */
  state: AuthState;
  /** The first `GET /auth/me` got no usable answer (network, 5xx, rate limit). The user is treated as signed out. */
  connectionError: boolean;
  /** A `403 ACCOUNT_REJECTED` / `ACCOUNT_SUSPENDED` seen on an authenticated call, to be shown on `/login`. */
  blockedNotice: BlockedNotice | null;
  clearBlockedNotice: () => void;
  /** `POST /auth/login`. On success the state becomes `authenticated`; failures are thrown as `ApiRequestError`. */
  login: (request: LoginRequest) => Promise<AuthUser>;
  /** `POST /auth/logout`, then signs out locally. If the request fails the user stays signed in and the error is thrown. */
  logout: () => Promise<void>;
  /** `GET /auth/me`. Never throws. */
  refresh: () => Promise<RefreshResult>;
  /**
   * Call from the `catch` of any authenticated request. Applies §7.6 and returns true when it handled the error:
   * `401` → signed out and sent to `/login?reason=session_expired&next=…`; `403 ACCOUNT_REJECTED/SUSPENDED` → `/login`
   * with the notice; `403 ACCOUNT_NOT_APPROVED` → refresh the user (the route guards then apply).
   */
  reportApiError: (error: unknown) => boolean;
  /** Email of the account just registered, kept in memory only so the "check your email" page can show it. */
  pendingEmail: string | null;
  setPendingEmail: (email: string | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (value === null) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

const isAbort = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";

function toBlockedNotice(error: { code: string; details?: unknown }): BlockedNotice {
  const details = error.details as { reason?: unknown } | undefined;
  return {
    status: error.code === "ACCOUNT_REJECTED" ? "rejected" : "suspended",
    reason: typeof details?.reason === "string" && details.reason !== "" ? details.reason : null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [store, dispatch] = useReducer(authReducer, initialAuthStore);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  // Latest values for callbacks that outlive a render (focus listeners, async continuations).
  const pathnameRef = useRef(pathname);
  const refreshRef = useRef<() => Promise<RefreshResult>>(async () => ({ ok: false, error: null, handled: false }));
  const inFlightRefresh = useRef<Promise<RefreshResult> | null>(null);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  // On app start: ask the API who is signed in, once (§7.3).
  useEffect(() => {
    const controller = new AbortController();
    getMe(controller.signal).then(
      ({ user }) => dispatch({ type: "me/success", user }),
      (error: unknown) => {
        if (isAbort(error)) return;
        if (isApiError(error) && error.status === 401) {
          dispatch({ type: "me/unauthenticated", expired: error.code === "SESSION_EXPIRED" });
        } else if (isApiError(error) && (error.code === "ACCOUNT_REJECTED" || error.code === "ACCOUNT_SUSPENDED")) {
          dispatch({ type: "me/blocked", notice: toBlockedNotice(error) });
        } else {
          dispatch({ type: "me/connection-error" });
        }
      },
    );
    return () => controller.abort();
  }, []);

  /** 401 / 403 session problems of §7.6. Returns true when handled. */
  const handleSessionError = useCallback(
    (error: unknown): boolean => {
      if (!isApiError(error)) return false;
      if (error.status === 401 && (error.code === "SESSION_EXPIRED" || error.code === "UNAUTHENTICATED")) {
        dispatch({ type: "session/expired" });
        router.replace(sessionExpiredUrl(pathnameRef.current));
        return true;
      }
      if (error.status === 403 && (error.code === "ACCOUNT_REJECTED" || error.code === "ACCOUNT_SUSPENDED")) {
        dispatch({ type: "me/blocked", notice: toBlockedNotice(error) });
        router.replace(ROUTES.login);
        return true;
      }
      return false;
    },
    [router],
  );

  const refresh = useCallback((): Promise<RefreshResult> => {
    if (inFlightRefresh.current) return inFlightRefresh.current;
    const request = (async (): Promise<RefreshResult> => {
      try {
        const { user } = await getMe();
        dispatch({ type: "me/success", user });
        return { ok: true, user };
      } catch (error) {
        return { ok: false, error, handled: handleSessionError(error) };
      } finally {
        inFlightRefresh.current = null;
      }
    })();
    inFlightRefresh.current = request;
    return request;
  }, [handleSessionError]);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Window focus → refresh the user (an admin may have approved the teacher meanwhile). Failures to reach the
  // server are ignored here: they never sign anyone out.
  const signedIn = store.state.status === "authenticated";
  useEffect(() => {
    if (!signedIn) return;
    let last = Date.now();
    const onReturn = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - last < FOCUS_REFRESH_MIN_INTERVAL_MS) return;
      last = Date.now();
      void refreshRef.current();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [signedIn]);

  const login = useCallback(async (request: LoginRequest): Promise<AuthUser> => {
    const { user } = await loginRequest(request);
    dispatch({ type: "login/success", user });
    return user;
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    await logoutRequest(); // idempotent on the server; a failure leaves the user signed in and is thrown
    dispatch({ type: "logout" });
    router.replace(ROUTES.login);
  }, [router]);

  const reportApiError = useCallback(
    (error: unknown): boolean => {
      if (handleSessionError(error)) return true;
      if (isApiError(error) && error.code === "ACCOUNT_NOT_APPROVED") {
        void refreshRef.current();
        return true;
      }
      return false;
    },
    [handleSessionError],
  );

  const clearBlockedNotice = useCallback(() => dispatch({ type: "notice/clear" }), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state: store.state,
      connectionError: store.connectionError,
      blockedNotice: store.blockedNotice,
      clearBlockedNotice,
      login,
      logout,
      refresh,
      reportApiError,
      pendingEmail,
      setPendingEmail,
    }),
    [store, clearBlockedNotice, login, logout, refresh, reportApiError, pendingEmail],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

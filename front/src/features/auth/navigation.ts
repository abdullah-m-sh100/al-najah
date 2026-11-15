import type { AccountStatus, AuthUser, UserRole } from "./types";

/**
 * Routes, guards and post-login redirects — contract §7.4. Pure functions, no React and no network.
 *
 * These decisions only improve the experience. The server is the authority (§5.2): hiding or redirecting a
 * page here never grants or removes any real access.
 *
 * Keep the imports of this file type-only: the unit tests load it directly with Node.
 */

export const ROUTES = {
  home: "/",
  login: "/login",
  registerTeacher: "/register/teacher",
  checkEmail: "/register/teacher/check-email",
  registerStudent: "/register/student",
  studentCheckEmail: "/register/student/check-email",
  verifyEmail: "/verify-email",
  teacherHome: "/teacher",
  teacherPending: "/teacher/pending-approval",
  admin: "/admin",
  student: "/student",
} as const;

/** What a route requires of the visitor. */
export type RouteRequirement =
  | { kind: "public" }
  /** Login and registration: signed-in users are sent to their home instead. */
  | { kind: "guest" }
  | { kind: "role"; role: UserRole; status: AccountStatus };

/** The part of `AuthState` the decisions need (kept structural so this file has no runtime imports). */
export type AccessState =
  | { status: "loading"; user: null }
  | { status: "unauthenticated"; user: null; reason?: "expired" | "logged_out" }
  | { status: "authenticated"; user: Pick<AuthUser, "role" | "status"> };

export type AccessDecision =
  | { action: "render" }
  /** The first `GET /auth/me` has not answered yet: show a spinner, render nothing role-specific. */
  | { action: "wait" }
  | { action: "redirect"; to: string };

const startsWithSegment = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The path is the area itself or one of its sub-paths (`/admin/teachers` is in `/admin`, `/administrator` is not). */
export function isInArea(rawPathname: string, area: string): boolean {
  const pathname = normalizePathname(rawPathname);
  return startsWithSegment(pathname, area);
}

/** Path without query, hash or trailing slash. */
export function normalizePathname(raw: string): string {
  const withoutQuery = raw.split(/[?#]/, 1)[0] ?? "";
  const trimmed = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") : withoutQuery;
  return trimmed === "" ? "/" : trimmed;
}

/**
 * The requirement of a path, or `null` for a path the contract does not govern (an unknown route: the
 * router shows its 404, and no guard is applied).
 */
export function requirementFor(rawPathname: string): RouteRequirement | null {
  const pathname = normalizePathname(rawPathname);

  if (pathname === ROUTES.home) return { kind: "public" };
  if (
    startsWithSegment(pathname, ROUTES.checkEmail) ||
    startsWithSegment(pathname, ROUTES.studentCheckEmail) ||
    startsWithSegment(pathname, ROUTES.verifyEmail)
  ) {
    return { kind: "public" };
  }
  if (pathname === ROUTES.login || pathname === ROUTES.registerTeacher || pathname === ROUTES.registerStudent) return { kind: "guest" };

  // The pending-approval screen is a sub-path of /teacher, so it must be tested first.
  if (startsWithSegment(pathname, ROUTES.teacherPending)) {
    return { kind: "role", role: "teacher", status: "pending_approval" };
  }
  if (startsWithSegment(pathname, ROUTES.teacherHome)) return { kind: "role", role: "teacher", status: "approved" };
  if (startsWithSegment(pathname, ROUTES.admin)) return { kind: "role", role: "admin", status: "approved" };
  if (startsWithSegment(pathname, ROUTES.student)) return { kind: "role", role: "student", status: "approved" };
  return null;
}

/**
 * Where a signed-in user belongs (§7.4 table), or `null` for a role/status pair the contract does not define
 * (for example a student that is still `pending_approval`).
 */
export function homeFor(user: Pick<AuthUser, "role" | "status">): string | null {
  switch (user.role) {
    case "teacher":
      if (user.status === "approved") return ROUTES.teacherHome;
      if (user.status === "pending_approval") return ROUTES.teacherPending;
      return null;
    case "admin":
      // Same rule as the API (`requireAuth → requireRole("admin") → requireApproved`): only an APPROVED admin has the
      // admin area. Admins are created approved (§2.1), but should one ever not be, the shell is not shown while
      // every admin request would answer `403 ACCOUNT_NOT_APPROVED`.
      return user.status === "approved" ? ROUTES.admin : null;
    case "student":
      return user.status === "approved" ? ROUTES.student : null;
    default:
      return null;
  }
}

/** Home for the signed-in user, falling back to the public landing page for an undefined combination. */
export const homeOrLanding = (user: Pick<AuthUser, "role" | "status">): string => homeFor(user) ?? ROUTES.home;

export const loginUrl = (nextPath?: string): string =>
  nextPath === undefined ? ROUTES.login : `${ROUTES.login}?next=${encodeURIComponent(nextPath)}`;

/** `/login?reason=session_expired&next=<path>` (§7.6). `next` is added only for a protected route. */
export function sessionExpiredUrl(currentPath: string): string {
  const requirement = requirementFor(currentPath);
  const next = requirement?.kind === "role" ? `&next=${encodeURIComponent(normalizePathname(currentPath))}` : "";
  return `${ROUTES.login}?reason=session_expired${next}`;
}

/**
 * `next` is honoured only if it is a same-origin relative path that starts with a single `/` (§7.4).
 * Returns the cleaned path (no hash) or `null`. Rejects `//host`, `/\host`, schemes, control characters
 * and anything that does not stay on this origin once parsed.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  if (raw.includes("\\")) return null;
  if (/[\u0000-\u001F\u007F]/.test(raw)) return null;
  try {
    const parsed = new URL(raw, "http://same-origin.invalid");
    if (parsed.origin !== "http://same-origin.invalid") return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

/** Redirect target after a login or for a signed-in visitor of a guest page: `next` if allowed, else home. */
export function afterLogin(user: Pick<AuthUser, "role" | "status">, rawNext: string | null | undefined): string {
  const next = safeNextPath(rawNext);
  if (next !== null) {
    const pathname = normalizePathname(next);
    const decision = decideAccess({ status: "authenticated", user }, pathname);
    // Only a protected page the user may actually see counts; the public and guest pages would just bounce.
    if (requirementFor(pathname)?.kind === "role" && decision.action === "render") return next;
  }
  return homeOrLanding(user);
}

/** The guard of §7.4 for one path and the current auth state. */
export function decideAccess(state: AccessState, rawPathname: string): AccessDecision {
  const pathname = normalizePathname(rawPathname);
  const requirement = requirementFor(pathname);
  if (requirement === null || requirement.kind === "public") return { action: "render" };
  if (state.status === "loading") return { action: "wait" };

  if (requirement.kind === "guest") {
    if (state.status === "unauthenticated") return { action: "render" };
    const to = homeOrLanding(state.user);
    return to === pathname ? { action: "render" } : { action: "redirect", to };
  }

  // A protected route.
  if (state.status === "unauthenticated") {
    // A session that expired (§7.3 `reason: "expired"`) always carries the one-time notice of §7.6, whichever
    // component noticed it first; otherwise the guard and the provider would race to different URLs.
    return { action: "redirect", to: state.reason === "expired" ? sessionExpiredUrl(pathname) : loginUrl(pathname) };
  }

  const { user } = state;
  if (user.role === requirement.role && user.status === requirement.status) return { action: "render" };

  // Wrong role, or the right role in the wrong status: go to the user's own home
  // (a pending teacher on /teacher/*, an approved teacher on the pending screen, ...).
  const to = homeOrLanding(user);
  return to === pathname ? { action: "render" } : { action: "redirect", to };
}

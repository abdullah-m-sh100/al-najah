import type { Request, RequestHandler, Response } from "express";

import { hashVerificationToken } from "../modules/auth/verification-token.js";
import { sendError } from "../utils/api-response.js";

/**
 * In-house, in-memory rate limiter (contract §2.10, task T-3). No dependency.
 *
 * Limits are per process: they reset on restart and are not shared between instances (OD-05).
 * The client IP is `req.ip`; behind a reverse proxy Express's `trust proxy` must be configured,
 * otherwise every user shares the proxy's IP (how production fronts the app is not specified).
 *
 * Fixed windows: the first counted request of a key opens a window of `windowMs`; once `max`
 * requests were counted inside it, further requests get `429 RATE_LIMITED` with `Retry-After`.
 */

export interface RateLimiterOptions {
  /** Short label, used in tests and logs. */
  name: string;
  windowMs: number;
  /** Requests (or failures, see `countOn`) allowed per key per window. */
  max: number;
  /** Bucket key for a request; `null` skips the limiter for that request. */
  key: (req: Request) => string | null;
  /** Only these HTTP methods are limited; others pass untouched. Default: every method. */
  methods?: readonly string[];
  /** Only count when the request path is exactly the mount point (no sub-paths). */
  exactMountOnly?: boolean;
  /**
   * `"request"` (default) counts every request on arrival.
   * `"failure"` counts a request on arrival and gives the slot back if the response turns out not
   * to be a failure — so a burst of parallel wrong guesses is counted before any answer exists,
   * while successful requests never consume the budget.
   */
  countOn?: "request" | "failure";
  /** What a failure is for `countOn: "failure"`. Default: HTTP 401. */
  isFailure?: (res: Response) => boolean;
  /** Injectable clock (ms); defaults to `Date.now`. */
  now?: () => number;
  /** Upper bound on tracked keys; expired keys are swept first, then the oldest are evicted. */
  maxKeys?: number;
}

export interface RateLimiter {
  readonly name: string;
  readonly middleware: RequestHandler;
  /** Forget everything (tests). */
  reset(): void;
  /** Number of tracked keys (tests). */
  size(): number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const DEFAULT_MAX_KEYS = 50_000;

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const {
    name,
    windowMs,
    max,
    key,
    methods,
    exactMountOnly = false,
    countOn = "request",
    isFailure = (res: Response) => res.statusCode === 401,
    now = Date.now,
    maxKeys = DEFAULT_MAX_KEYS,
  } = options;

  const methodSet = methods ? new Set(methods.map((m) => m.toUpperCase())) : null;
  const buckets = new Map<string, Bucket>();

  function sweep(currentTime: number): void {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= currentTime) buckets.delete(bucketKey);
    }
    // Still too many live keys (a flood of distinct keys): evict the oldest ones.
    while (buckets.size >= maxKeys) {
      const oldest = buckets.keys().next();
      if (oldest.done) break;
      buckets.delete(oldest.value);
    }
  }

  function middleware(req: Request, res: Response, next: (error?: unknown) => void): void {
    if (methodSet && !methodSet.has(req.method)) return next();
    if (exactMountOnly && req.path !== "/") return next();

    const bucketKey = key(req);
    if (bucketKey === null) return next();

    const currentTime = now();
    let bucket = buckets.get(bucketKey);
    if (bucket && bucket.resetAt <= currentTime) {
      buckets.delete(bucketKey);
      bucket = undefined;
    }

    if (bucket && bucket.count >= max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - currentTime) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      sendError(res, 429, "RATE_LIMITED", "Too many requests. Please try again later.", {
        retryAfterSeconds,
      });
      return;
    }

    if (!bucket) {
      if (buckets.size >= maxKeys) sweep(currentTime);
      bucket = { count: 0, resetAt: currentTime + windowMs };
      buckets.set(bucketKey, bucket);
    }
    bucket.count += 1;

    if (countOn === "failure") {
      const claimed = bucket;
      res.once("finish", () => {
        // Give the slot back for non-failures, unless the window already rolled over.
        if (!isFailure(res) && claimed.count > 0 && buckets.get(bucketKey) === claimed) {
          claimed.count -= 1;
        }
      });
    }

    next();
  }

  return {
    name,
    middleware,
    reset: () => buckets.clear(),
    size: () => buckets.size,
  };
}

/** Key by client IP. */
export const ipKey = (req: Request): string => req.ip ?? "unknown";

/**
 * Key by (email, IP) for the login throttle. Needs a parsed body, so it can only be mounted AFTER
 * body parsing (see the note in docs/sprint1-implementation-status.md). A missing or non-string
 * email falls back to an empty email, i.e. one bucket per IP for malformed requests.
 */
export function emailAndIpKey(req: Request): string {
  const body = req.body as { email?: unknown } | undefined;
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase().slice(0, 254) : "";
  return `${ipKey(req)}|${email}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Contract §2.10 / assumption A-2. Every call creates independent state. */
export function createAuthRateLimiters(now?: () => number) {
  const common = { methods: ["POST"], exactMountOnly: true, key: ipKey, ...(now ? { now } : {}) } as const;

  return {
    register: createRateLimiter({ ...common, name: "register", windowMs: HOUR, max: 5 }),
    /** F-5 (§2.10): failures only (HTTP 401), 20 per 15 minutes per IP. A classroom behind one address is never locked out by successes. */
    login: createRateLimiter({ ...common, name: "login", windowMs: 15 * MINUTE, max: 20, countOn: "failure" }),
    verifyEmail: createRateLimiter({ ...common, name: "verify-email", windowMs: HOUR, max: 20 }),
    /** Contract v0.4 §2.10: each valid attempt hashes a password, so it has its own IP limit. */
    completeRegistration: createRateLimiter({ ...common, name: "complete-registration", windowMs: HOUR, max: 20 }),
    resendVerification: createRateLimiter({ ...common, name: "resend-verification", windowMs: HOUR, max: 5 }),
    /** Sprint 3 §P (plan §7): the student registration steps get the same budgets as the teacher ones. */
    studentRegister: createRateLimiter({ ...common, name: "student-register", windowMs: HOUR, max: 5 }),
    studentCompleteRegistration: createRateLimiter({ ...common, name: "student-complete-registration", windowMs: HOUR, max: 20 }),
    studentRegistrationStatus: createRateLimiter({
      name: "student-registration-status",
      windowMs: MINUTE,
      max: 60,
      key: ipKey,
      methods: ["GET"],
      exactMountOnly: true,
      ...(now ? { now } : {}),
    }),
    logout: createRateLimiter({ ...common, name: "logout", windowMs: MINUTE, max: 120 }),
    me: createRateLimiter({
      name: "me",
      windowMs: MINUTE,
      max: 120,
      key: ipKey,
      methods: ["GET"],
      exactMountOnly: true,
      ...(now ? { now } : {}),
    }),
    /**
     * 5 failed logins per 15 minutes per (email, IP). Built here so the numbers live in one place,
     * but NOT mounted yet: it needs the parsed body and the login route (T-9).
     */
    loginPerEmail: createRateLimiter({
      name: "login-per-email",
      windowMs: 15 * MINUTE,
      max: 5,
      key: emailAndIpKey,
      methods: ["POST"],
      countOn: "failure",
      ...(now ? { now } : {}),
    }),
  };
}

export type AuthRateLimiters = ReturnType<typeof createAuthRateLimiters>;

/**
 * Key by the AUTHENTICATED admin (S2-UNIFIED-06, teacher-approval contract TA-D-12): the id comes from the session that
 * `requireAuth` validated against the database, never from a header, a parameter or the body. Without `req.auth` the
 * request is not limited here — it cannot reach this point, because the limiter is mounted after the auth chain.
 */
export const authenticatedUserKey = (req: Request): string | null => {
  const id = req.auth?.user._id;
  return id ? `user:${id.toString()}` : null;
};

/**
 * Admin API budgets, per authenticated admin, in memory (per process; reset on restart; NOT shared between
 * instances — a multi-instance production needs a shared store, OD-05). Reads and decisions have separate budgets.
 */
export function createAdminRateLimiters(now?: () => number) {
  const clock = now ? { now } : {};
  return {
    /** List and details: 120 per minute per admin (normal browsing and pagination stay far below). */
    read: createRateLimiter({ name: "admin-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    /** Approve / reject: 10 per minute per admin. Every attempt counts, whatever its outcome. */
    write: createRateLimiter({ name: "admin-write", windowMs: MINUTE, max: 10, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

export type AdminRateLimiters = ReturnType<typeof createAdminRateLimiters>;

/**
 * Approved-teacher group API (Sprint 3 contract G-D-07), per authenticated teacher, in memory (per process; OD-05).
 * Reads: 120 per minute. Group creation: 20 per hour (a teacher creates a handful of groups; this stops scripted
 * spam and code harvesting without touching normal use).
 */
export function createTeacherGroupRateLimiters(now?: () => number) {
  const clock = now ? { now } : {};
  return {
    read: createRateLimiter({ name: "teacher-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    /** Mounted on `POST /groups` only (membership decisions have their own budget). */
    create: createRateLimiter({ name: "teacher-group-create", windowMs: HOUR, max: 20, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    /** Approve / reject / remove (plan §7): 60 per minute per teacher — a class can be admitted quickly, scripts cannot flood. */
    decide: createRateLimiter({ name: "teacher-membership-decide", windowMs: MINUTE, max: 60, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

export type TeacherGroupRateLimiters = ReturnType<typeof createTeacherGroupRateLimiters>;

/**
 * Approved-student API (Sprint 3 §P, plan §7), per authenticated student, in memory (OD-05): reads 120 per minute;
 * writes (join, leave) 30 per hour. Failed group codes have their own budgets ({@link createGroupCodeLimiters}).
 */
export function createStudentRateLimiters(now?: () => number) {
  const clock = now ? { now } : {};
  return {
    read: createRateLimiter({ name: "student-read", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["GET", "HEAD"], ...clock }),
    write: createRateLimiter({ name: "student-write", windowMs: HOUR, max: 30, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

export type StudentRateLimiters = ReturnType<typeof createStudentRateLimiters>;

/** Set by a route when its answer is `INVALID_GROUP_CODE`: what the code-attempt limiters count. */
export const GROUP_CODE_FAILURE = "groupCodeFailure";
export const markGroupCodeFailure = (res: Response): void => {
  res.locals[GROUP_CODE_FAILURE] = true;
};
const isGroupCodeFailure = (res: Response): boolean => res.locals[GROUP_CODE_FAILURE] === true;

/**
 * The identity a group-code attempt is charged to (OD-S3-09): the authenticated account (validated by `requireAuth`),
 * otherwise — registration completion, before any account exists — the pending registration, identified by the hash of
 * the verification token in the body (a server-issued secret, never a client-chosen id). `null` = no identity.
 */
export function groupCodeIdentityKey(req: Request): string | null {
  const user = authenticatedUserKey(req);
  if (user) return user;
  const token = (req.body as { token?: unknown } | undefined)?.token;
  return typeof token === "string" && token.length > 0 && token.length <= 512 ? `registration:${hashVerificationToken(token)}` : null;
}

/**
 * Failed group-code attempts (OD-S3-09): 10 per hour per IP AND 10 per hour per identity — independent budgets. ONE
 * instance must be shared by every route that accepts a code (registration completion and join), so the IP budget is
 * one budget. Counted on arrival (parallel guesses cannot overrun it) and given back unless the answer was
 * `INVALID_GROUP_CODE`. In memory: per process, not shared between instances (OD-05).
 */
export function createGroupCodeLimiters(now?: () => number) {
  const common = { windowMs: HOUR, max: 10, methods: ["POST"], countOn: "failure", isFailure: isGroupCodeFailure, ...(now ? { now } : {}) } as const;
  return {
    perIp: createRateLimiter({ ...common, name: "group-code-ip", key: ipKey }),
    perIdentity: createRateLimiter({ ...common, name: "group-code-identity", key: groupCodeIdentityKey }),
  };
}

export type GroupCodeLimiters = ReturnType<typeof createGroupCodeLimiters>;

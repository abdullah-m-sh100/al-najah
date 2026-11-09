import type { RequestHandler } from "express";

import { env } from "../config/env.js";
import { sendError } from "../utils/api-response.js";
import { hasSessionCookie } from "../utils/cookies.js";

/**
 * Request guards required by the CSRF contract (§2.11). They run BEFORE body parsing, rate limiting
 * and handlers, so a rejected request has no side effects.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface OriginCheckInput {
  /** Raw `Origin` header (undefined when the header is absent; "" is a present, empty header). */
  origin: string | string[] | undefined;
  /** Raw `Referer` header. */
  referer: string | string[] | undefined;
  /** The Cookie header carries the configured session cookie name (valid or not). */
  hasSessionCookie: boolean;
  /** `FRONTEND_URL`, a bare origin. */
  allowedOrigin: string;
}

/**
 * The §2.11.2 decision table for unsafe methods. Returns true when the request may continue.
 *
 *  1  Origin equals allowed                          → continue
 *  2  Origin present but different (incl. null, "")  → reject, even without a cookie
 *  3  no Origin, Referer's origin equals allowed     → continue
 *  4  no Origin, Referer different or unparsable     → reject
 *  5  no Origin, no Referer, session cookie present  → reject
 *  6  no Origin, no Referer, no session cookie       → continue
 *
 * `Origin` is compared as an exact string (scheme, host and port, case-sensitive).
 */
export function isOriginAllowed(input: OriginCheckInput): boolean {
  const { origin, referer, allowedOrigin } = input;

  if (origin !== undefined) {
    return typeof origin === "string" && origin === allowedOrigin;
  }

  if (referer !== undefined) {
    if (typeof referer !== "string") return false;
    try {
      return new URL(referer).origin === allowedOrigin;
    } catch {
      return false;
    }
  }

  return !input.hasSessionCookie;
}

/** `403 ORIGIN_NOT_ALLOWED` for unsafe methods that fail {@link isOriginAllowed}. */
export const originGuard: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  const allowed = isOriginAllowed({
    origin: req.headers.origin,
    referer: req.headers.referer,
    hasSessionCookie: hasSessionCookie(req),
    allowedOrigin: env.FRONTEND_URL,
  });

  if (allowed) {
    next();
    return;
  }

  sendError(res, 403, "ORIGIN_NOT_ALLOWED", "Request origin is not allowed");
};

/**
 * JSON-only writes: every unsafe request must declare `Content-Type: application/json`
 * (parameters such as charset are fine) — also body-less ones. Otherwise `415`.
 */
export const requireJsonContentType: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  const contentType = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (contentType === "application/json") {
    next();
    return;
  }

  sendError(res, 415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json");
};

/** Authentication responses (success or error) must never be cached. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};

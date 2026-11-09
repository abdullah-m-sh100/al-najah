import type { IncomingMessage } from "node:http";

import type { Response } from "express";

import { env } from "../config/env.js";

/**
 * Session cookie helper (contract §2.4, §2.6.1 step 1, F-3). No dependency: Express 5 does not
 * parse cookies, and the session cookie has a strict, opaque format that is easier to validate
 * by hand than to trust a general parser with.
 */

/** Opaque token alphabet (base64url) and the longest value ever accepted. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

export type SessionCookieRead =
  | { state: "absent" }
  | { state: "invalid" }
  | { state: "valid"; value: string };

export interface SessionCookieConfig {
  name: string;
  secure: boolean;
}

/** `Secure` only in production: development runs on plain http://localhost (§2.4). */
export const sessionCookieSecure = (nodeEnv: string): boolean => nodeEnv === "production";

export const defaultSessionCookieConfig = (): SessionCookieConfig => ({
  name: env.SESSION_COOKIE_NAME,
  secure: sessionCookieSecure(env.NODE_ENV),
});

/**
 * Returns every `name=value` pair of a Cookie header. Pairs without `=` or with an empty name are
 * ignored. Never throws and never decodes values.
 */
function cookiePairs(header: string | undefined): Array<[name: string, value: string]> {
  if (!header) return [];
  const pairs: Array<[string, string]> = [];
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name === "") continue;
    pairs.push([name, part.slice(separator + 1).trim()]);
  }
  return pairs;
}

/**
 * Reads the session cookie strictly:
 * - header missing or the name not present → `absent`
 * - name present exactly once with a 1–512 character value from `A–Z a–z 0–9 _ -` → `valid`
 * - present more than once, empty, too long, or with other characters → `invalid`
 * Names are case-sensitive; other cookies are ignored. The value is not percent-decoded.
 */
export function readSessionCookie(
  req: Pick<IncomingMessage, "headers">,
  name: string = env.SESSION_COOKIE_NAME,
): SessionCookieRead {
  const matches = cookiePairs(req.headers.cookie).filter(([cookieName]) => cookieName === name);
  if (matches.length === 0) return { state: "absent" };
  const [first] = matches;
  if (matches.length > 1 || first === undefined || !TOKEN_PATTERN.test(first[1])) {
    return { state: "invalid" };
  }
  return { state: "valid", value: first[1] };
}

/** True when the Cookie header carries the session cookie name at all, valid or not (§2.11.2). */
export const hasSessionCookie = (
  req: Pick<IncomingMessage, "headers">,
  name: string = env.SESSION_COOKIE_NAME,
): boolean => readSessionCookie(req, name).state !== "absent";

/** `Set-Cookie` header value that stores the session token. */
export function serializeSessionCookie(
  value: string,
  maxAgeSeconds: number,
  config: SessionCookieConfig = defaultSessionCookieConfig(),
): string {
  // Programming error, not user input: refuse anything that could break out of the header.
  if (!TOKEN_PATTERN.test(value)) throw new Error("Session cookie value has an invalid format");
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  return `${config.name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.secure ? "; Secure" : ""}`;
}

/** `Set-Cookie` header value that deletes the session cookie (same attributes, `Max-Age=0`). */
export function serializeClearedSessionCookie(
  config: SessionCookieConfig = defaultSessionCookieConfig(),
): string {
  return `${config.name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${config.secure ? "; Secure" : ""}`;
}

export function setSessionCookie(res: Response, value: string, maxAgeSeconds: number): void {
  res.append("Set-Cookie", serializeSessionCookie(value, maxAgeSeconds));
}

export function clearSessionCookie(res: Response): void {
  res.append("Set-Cookie", serializeClearedSessionCookie());
}

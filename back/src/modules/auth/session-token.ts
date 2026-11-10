import { createHash, randomBytes } from "node:crypto";

/**
 * Session tokens (contract S-1, S-2).
 *
 * The token is 32 bytes from the operating system's CSPRNG, base64url encoded (43 characters, alphabet
 * `A-Z a-z 0-9 _ -`, which is exactly what the cookie reader accepts). It is never derived from user data,
 * time or a counter. Only its SHA-256 hash (lower-case hex) is stored.
 */

export const SESSION_TOKEN_BYTES = 32;

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

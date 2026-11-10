import { generateSessionToken, hashSessionToken } from "./session-token.js";

/**
 * Email-verification tokens (contract §2.5, §6.1, AC-VER-05): the same construction as session tokens — 32 bytes
 * from the operating system's CSPRNG, base64url — and only the SHA-256 (hex) is stored. The raw token exists in
 * the emailed link and nowhere else: not in the database, not in a response, not in a log line.
 */
export const generateVerificationToken: () => string = generateSessionToken;
export const hashVerificationToken: (token: string) => string = hashSessionToken;

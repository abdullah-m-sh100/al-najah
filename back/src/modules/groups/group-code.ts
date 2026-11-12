import { randomBytes } from "node:crypto";

import { GROUP_CODE_ALPHABET, GROUP_CODE_LENGTH } from "./group.constants.js";

/**
 * Group invitation codes (Sprint 3 contract §B, decision G-D-03).
 *
 * Generated on the server from `crypto.randomBytes` only — never `Math.random`, a timestamp, a counter, an ObjectId
 * or a teacher id. Each of the 8 symbols comes from one random byte masked to 5 bits (`& 31`), which indexes the
 * 32-symbol alphabet uniformly. Uniqueness is NOT promised by the generator: the unique index on `groups.code` is
 * the guarantee, and a collision is answered with a fresh code (bounded retries, see the service).
 */

/** A fresh random code, e.g. `K7M3QX9P`. Injectable `random` for deterministic tests only. */
export function generateGroupCode(random: (size: number) => Buffer = randomBytes): string {
  const bytes = random(GROUP_CODE_LENGTH);
  if (bytes.length < GROUP_CODE_LENGTH) throw new Error("Not enough random bytes for a group code");
  let code = "";
  for (let i = 0; i < GROUP_CODE_LENGTH; i += 1) code += GROUP_CODE_ALPHABET[(bytes[i] as number) & 31];
  return code;
}

const CODE_PATTERN = new RegExp(`^[${GROUP_CODE_ALPHABET}]{${GROUP_CODE_LENGTH}}$`);

/** Is this exactly a stored code (normalised form)? */
export const isGroupCode = (value: string): boolean => CODE_PATTERN.test(value);

/**
 * The normalisation every future code INPUT will use (student join, contract §E — not exposed yet): trim, drop spaces
 * and hyphens (so `k7m3-qx9p` and `K7M3 QX9P` are accepted), upper-case. Returns `null` when the result is not a valid
 * code. Look-alike characters are NOT silently mapped (an `O` is not turned into a `0`, which is not in the alphabet
 * anyway): an invalid symbol is an invalid code.
 */
export function normalizeGroupCode(raw: string): string | null {
  const value = raw.trim().replace(/[\s-]+/g, "").toUpperCase();
  return isGroupCode(value) ? value : null;
}

/** For display only: `K7M3-QX9P`. Never stored. */
export const formatGroupCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

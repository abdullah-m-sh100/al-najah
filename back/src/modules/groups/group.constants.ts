/**
 * Teacher groups — constants of the Sprint 3 groups & membership contract (§B, §C). Plain data, no Mongoose.
 */

export const GROUP_COLLECTION = "groups";

/** Documents written by this module carry it; every query filters on it (same rule as Sprint 1 §6.5). */
export const GROUP_SCHEMA_VERSION = 1;

/**
 * Invitation-code alphabet: 32 symbols = upper-case letters and digits WITHOUT the easily confused 0, O, 1, I.
 * 32 divides 256, so mapping a random byte with `& 31` is exactly uniform (no modulo bias).
 */
export const GROUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 8 symbols × 5 bits = 40 bits of entropy (≈ 1.1 × 10^12 codes). Stored without separators. */
export const GROUP_CODE_LENGTH = 8;

/** A fresh code is drawn after a duplicate-key collision on the code index, at most this many times in total. */
export const GROUP_CODE_MAX_ATTEMPTS = 5;

export const GROUP_LIMITS = {
  name: { min: 3, max: 80 },
  description: { max: 500 },
} as const;

export const GROUP_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 50, maxPage: 1000 } as const;

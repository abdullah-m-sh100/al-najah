import { randomBytes } from "node:crypto";

/**
 * Password hashing (contract §2.7, decision D-14). Argon2id through the pinned `argon2` package; there is
 * no fallback algorithm anywhere in this file.
 */

/**
 * The hashing parameters. Constants on purpose: there is no environment override, so configuration can never
 * weaken them (AC-PWD-09). They may be raised after measuring on the target hardware, never lowered below the
 * OWASP Password Storage Cheat Sheet minimum for Argon2id.
 */
export const PASSWORD_HASH_PARAMS = Object.freeze({
  memoryCost: 19_456, // KiB (19 MiB)
  timeCost: 2,
  parallelism: 1,
  hashLength: 32, // bytes
});

/** The OWASP floor the constants above must never fall below (asserted by a test). */
export const OWASP_MINIMUM = Object.freeze({ memoryCost: 19_456, timeCost: 2, parallelism: 1 });

/** Every hash made by this module starts with this (`argon2id`, version 19, the current parameters). */
export const PASSWORD_HASH_PREFIX =
  `$argon2id$v=19$m=${PASSWORD_HASH_PARAMS.memoryCost},t=${PASSWORD_HASH_PARAMS.timeCost},p=${PASSWORD_HASH_PARAMS.parallelism}$` as const;

/** Longest password (after NFKC) the hasher will process. Validation limits input to 128 characters long before. */
const MAX_NORMALISED_LENGTH = 4_096;

/**
 * Bounds applied to a stored hash before it is verified: a malformed or hostile (legacy) value must not be
 * able to make the server allocate gigabytes. Far above anything this application produces.
 */
const VERIFY_LIMITS = Object.freeze({ memoryCost: 262_144, timeCost: 20, parallelism: 16 });

export interface PasswordHasher {
  /** Hashes a password (after NFKC normalisation) with the current parameters. Returns the PHC string. */
  hash(plain: string): Promise<string>;

  /**
   * True only if `plain` (after NFKC normalisation) matches `encodedHash`.
   * Wrong password → false. A malformed, empty or non-Argon2id hash (legacy data) → false.
   * Never throws for bad input and never includes the password or the hash in an error.
   */
  verify(encodedHash: string, plain: string): Promise<boolean>;

  /** True when the stored hash was made with weaker parameters (or another type) than the current ones. */
  needsRehash(encodedHash: string): boolean;

  /**
   * Burns the same work as a real verification against a fixed dummy hash and returns nothing.
   * Used when the email is unknown, so response time does not reveal which emails exist.
   */
  verifyDummy(plain: string): Promise<void>;
}

/** The slice of the `argon2` package this module uses (kept small so tests can observe or replace it). */
export interface Argon2Module {
  argon2id: number;
  hash(password: string, options: { type: number; memoryCost: number; timeCost: number; parallelism: number; hashLength: number }): Promise<string>;
  verify(digest: string, password: string): Promise<boolean>;
}

/** The native module could not be loaded or does not work. Start-up must stop; nothing else is used instead. */
export class PasswordHasherUnavailableError extends Error {
  constructor() {
    super(
      "The Argon2id password hashing module (argon2@0.45.2) could not be loaded or failed its self-test. " +
        "Run `npm install` in back/ (a prebuilt binary or a C/C++ toolchain is required). " +
        "The server will not start: no other hashing algorithm is used.",
    );
    this.name = "PasswordHasherUnavailableError";
  }
}

const ARGON2ID_PHC =
  /^\$argon2id\$v=(\d{1,3})\$m=(\d{1,9}),t=(\d{1,4}),p=(\d{1,4})\$([A-Za-z0-9+/]{8,})\$([A-Za-z0-9+/]{16,})$/;

interface ParsedHash {
  version: number;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
  /** Decoded output length in bytes (unpadded base64). */
  hashBytes: number;
}

/** Parses a strict Argon2id PHC string; `null` for anything else (another Argon2 type, another algorithm, garbage, non-strings). */
function parseHash(encoded: unknown): ParsedHash | null {
  if (typeof encoded !== "string" || encoded.length > 512) return null;
  const match = ARGON2ID_PHC.exec(encoded);
  if (!match) return null;
  const [, version, memory, time, lanes, , output] = match;
  return {
    version: Number(version),
    memoryCost: Number(memory),
    timeCost: Number(time),
    parallelism: Number(lanes),
    hashBytes: Math.floor(((output as string).length * 3) / 4),
  };
}

/** NFKC makes visually identical Arabic (and Latin) text hash identically (§2.7.3). */
const normalise = (plain: string): string => plain.normalize("NFKC");

function acceptable(plain: unknown): plain is string {
  return typeof plain === "string" && plain.length > 0 && normalise(plain).length <= MAX_NORMALISED_LENGTH;
}

/** True when `encodedHash` was made with weaker parameters than the current ones, or is not a usable hash. */
export function hashNeedsRehash(encodedHash: string): boolean {
  const parsed = parseHash(encodedHash);
  if (parsed === null) return true;
  return (
    parsed.version !== 19 ||
    parsed.memoryCost < PASSWORD_HASH_PARAMS.memoryCost ||
    parsed.timeCost < PASSWORD_HASH_PARAMS.timeCost ||
    parsed.parallelism !== PASSWORD_HASH_PARAMS.parallelism ||
    parsed.hashBytes < PASSWORD_HASH_PARAMS.hashLength
  );
}

function withinVerifyLimits(parsed: ParsedHash): boolean {
  return (
    parsed.memoryCost <= VERIFY_LIMITS.memoryCost &&
    parsed.timeCost <= VERIFY_LIMITS.timeCost &&
    parsed.parallelism <= VERIFY_LIMITS.parallelism
  );
}

/**
 * Builds the hasher. Loads the native module (a dynamic import, so a failure becomes a clear
 * {@link PasswordHasherUnavailableError} and not a stack trace at module load) and proves it works by
 * computing the dummy hash. `loader` exists for tests.
 */
export async function createPasswordHasher(
  loader: () => Promise<Argon2Module> = () => import("argon2") as Promise<Argon2Module>,
): Promise<PasswordHasher> {
  let argon2: Argon2Module;
  let dummyHash: string;

  const options = (): Parameters<Argon2Module["hash"]>[1] => ({ type: argon2.argon2id, ...PASSWORD_HASH_PARAMS });

  try {
    argon2 = await loader();
    // Random bytes, computed once, never leaves memory (§2.7.3). Also the start-up self-test.
    dummyHash = await argon2.hash(randomBytes(16).toString("hex"), options());
  } catch {
    // The cause is deliberately not chained: it is native-loader text, never useful to a client or a log line.
    throw new PasswordHasherUnavailableError();
  }

  return {
    async hash(plain) {
      if (!acceptable(plain)) {
        // The message names no value: it is shown in logs.
        throw new RangeError("Password must be a non-empty string of reasonable length");
      }
      return argon2.hash(normalise(plain), options());
    },

    async verify(encodedHash, plain) {
      const parsed = parseHash(encodedHash);
      if (parsed === null || !withinVerifyLimits(parsed) || !acceptable(plain)) return false;
      try {
        return await argon2.verify(encodedHash, normalise(plain));
      } catch {
        return false;
      }
    },

    needsRehash: hashNeedsRehash,

    async verifyDummy(plain) {
      try {
        // A real verification, whatever the input: the work done must not depend on it.
        await argon2.verify(dummyHash, typeof plain === "string" ? normalise(plain).slice(0, MAX_NORMALISED_LENGTH) : "");
      } catch {
        // Nothing to report: the only purpose is to spend the time.
      }
    },
  };
}

let shared: Promise<PasswordHasher> | null = null;

/**
 * The process-wide hasher. The first call loads and tests the module; call it at start-up so a broken install
 * stops the server immediately (AC-PWD-10). A failure is not cached: the next call tries again.
 */
export function getPasswordHasher(): Promise<PasswordHasher> {
  shared ??= createPasswordHasher().catch((error: unknown) => {
    shared = null;
    throw error;
  });
  return shared;
}

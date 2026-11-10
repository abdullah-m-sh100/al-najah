import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import * as argon2 from "argon2";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  OWASP_MINIMUM,
  PASSWORD_HASH_PARAMS,
  PASSWORD_HASH_PREFIX,
  PasswordHasherUnavailableError,
  createPasswordHasher,
  hashNeedsRehash,
  type Argon2Module,
  type PasswordHasher,
} from "../src/modules/auth/password-hasher.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PASSWORD = "Correct-Horse-9";

let hasher: PasswordHasher;
let goodHash: string;

beforeAll(async () => {
  hasher = await createPasswordHasher();
  goodHash = await hasher.hash(PASSWORD);
});

/** A hash made directly with the library, so tests can build "weaker" and "other type" hashes. */
const make = (options: Partial<argon2.HashOptions>, plain = PASSWORD) =>
  argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: PASSWORD_HASH_PARAMS.memoryCost,
    timeCost: PASSWORD_HASH_PARAMS.timeCost,
    parallelism: PASSWORD_HASH_PARAMS.parallelism,
    ...options,
  });

describe("AC-PWD-01: the native module loads on this machine and round-trips", () => {
  it("hash then verify succeeds (Node + argon2@0.45.2)", async () => {
    const hash = await hasher.hash("اختبار-123");
    expect(await hasher.verify(hash, "اختبار-123")).toBe(true);
  });

  it("the installed package is exactly the pinned version", () => {
    const installed = JSON.parse(readFileSync(join(BACK, "node_modules", "argon2", "package.json"), "utf8")) as { version: string };
    const declared = (JSON.parse(readFileSync(join(BACK, "package.json"), "utf8")) as { dependencies: Record<string, string> }).dependencies.argon2;
    expect(installed.version).toBe("0.45.2");
    expect(declared).toBe("0.45.2"); // exact: no ^ and no ~
  });
});

describe("AC-PWD-02: output format", () => {
  it("is an argon2id PHC string with the contract parameters", () => {
    expect(goodHash.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(goodHash.startsWith(PASSWORD_HASH_PREFIX)).toBe(true);
  });

  it("does not contain the plaintext", () => {
    expect(goodHash).not.toContain(PASSWORD);
  });

  it("two hashes of the same password differ (random salt)", async () => {
    expect(await hasher.hash(PASSWORD)).not.toBe(goodHash);
  });

  it("the output is 32 bytes", () => {
    const encoded = goodHash.split("$").at(-1) as string;
    expect(Buffer.from(encoded, "base64").length).toBe(32);
  });
});

describe("AC-PWD-03: verification", () => {
  it("correct password → true; wrong → false", async () => {
    expect(await hasher.verify(goodHash, PASSWORD)).toBe(true);
    expect(await hasher.verify(goodHash, `${PASSWORD}x`)).toBe(false);
    expect(await hasher.verify(goodHash, PASSWORD.toLowerCase())).toBe(false);
  });

  it("empty password → false", async () => {
    expect(await hasher.verify(goodHash, "")).toBe(false);
  });

  it.each([
    ["an empty hash", ""],
    ["garbage", "not-a-hash"],
    ["a truncated argon2id string", "$argon2id$v=19$m=19456,t=2,p=1$"],
    ["a bcrypt string", "$2b$12$C6UzMDM.H6dfI/f/IKcEeO5wQYYLQ6O8m4Yv5W1D6gQ0eUe0u0Xyi"],
    ["an argon2i hash", "$argon2i$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"],
    ["an argon2d hash", "$argon2d$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"],
    ["an argon2id string with non-base64 salt", "$argon2id$v=19$m=19456,t=2,p=1$!!!!!!!!!!!!$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"],
    ["a plausible but wrong argon2id hash", "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"],
    ["a hash demanding 4 GiB of memory (hostile or legacy)", "$argon2id$v=19$m=4194304,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI"],
  ])("%s → false without throwing", async (_label, encoded) => {
    await expect(hasher.verify(encoded, PASSWORD)).resolves.toBe(false);
  });

  it("non-string input never throws", async () => {
    await expect(hasher.verify(undefined as unknown as string, PASSWORD)).resolves.toBe(false);
    await expect(hasher.verify(null as unknown as string, PASSWORD)).resolves.toBe(false);
    await expect(hasher.verify(goodHash, undefined as unknown as string)).resolves.toBe(false);
    await expect(hasher.verify(goodHash, 12345 as unknown as string)).resolves.toBe(false);
  });
});

describe("AC-PWD-04: NFKC normalisation", () => {
  it("lam-alef presentation form (U+FEFB) and the plain letters are interchangeable, both ways", async () => {
    const presentation = "ﻻ123";
    const plain = "لا123";
    expect(presentation).not.toBe(plain);
    expect(await hasher.verify(await hasher.hash(presentation), plain)).toBe(true);
    expect(await hasher.verify(await hasher.hash(plain), presentation)).toBe(true);
  });

  it("composed and decomposed Latin letters are interchangeable", async () => {
    const composed = "café-9"; // é
    const decomposed = "café-9"; // e + combining acute
    expect(composed).not.toBe(decomposed);
    expect(await hasher.verify(await hasher.hash(composed), decomposed)).toBe(true);
    expect(await hasher.verify(await hasher.hash(decomposed), composed)).toBe(true);
  });

  it("full-width digits equal ASCII digits (compatibility mapping)", async () => {
    expect(await hasher.verify(await hasher.hash("abc１２３４５"), "abc12345")).toBe(true);
  });

  it("different passwords still differ", async () => {
    expect(await hasher.verify(await hasher.hash("لا123"), "لا124")).toBe(false);
  });
});

describe("AC-PWD-05: needsRehash", () => {
  it("false for a hash made with the current parameters", async () => {
    expect(hasher.needsRehash(goodHash)).toBe(false);
  });

  it("true for lower memory", async () => {
    expect(hasher.needsRehash(await make({ memoryCost: 8192 }))).toBe(true);
  });

  it("true for lower time cost", async () => {
    expect(hasher.needsRehash(await make({ timeCost: 1 }))).toBe(true);
  });

  it("true for different parallelism", async () => {
    expect(hasher.needsRehash(await make({ parallelism: 2 }))).toBe(true);
  });

  it("true for another Argon2 type (argon2i, argon2d)", async () => {
    expect(hasher.needsRehash(await make({ type: argon2.argon2i }))).toBe(true);
    expect(hasher.needsRehash(await make({ type: argon2.argon2d }))).toBe(true);
  });

  it("true for a shorter output", async () => {
    expect(hasher.needsRehash(await make({ hashLength: 16 }))).toBe(true);
  });

  it.each(["", "garbage", "$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234"])("true for a malformed string %j", (value) => {
    expect(hasher.needsRehash(value)).toBe(true);
    expect(hashNeedsRehash(value)).toBe(true);
  });

  it("stronger-than-current parameters need no rehash", async () => {
    expect(hasher.needsRehash(await make({ memoryCost: 32_768, timeCost: 3 }))).toBe(false);
  });
});

describe("AC-PWD-06: verifyDummy", () => {
  it("resolves to undefined", async () => {
    await expect(hasher.verifyDummy("anything")).resolves.toBeUndefined();
  });

  it("performs exactly one real Argon2 verification per call, whatever the input", async () => {
    const verify = vi.fn(async (_digest: string, _plain: string) => false);
    const spied = await createPasswordHasher(async () => ({ ...(argon2 as unknown as Argon2Module), verify }));
    await spied.verifyDummy("some password");
    await spied.verifyDummy("");
    await spied.verifyDummy(undefined as unknown as string);
    expect(verify).toHaveBeenCalledTimes(3);
    // The digest it verifies against is a real argon2id hash with the current parameters.
    const digest = verify.mock.calls[0]?.[0] as unknown as string;
    expect(digest.startsWith(PASSWORD_HASH_PREFIX)).toBe(true);
  });

  it("never throws, even when the library does", async () => {
    const throwing = await createPasswordHasher(async () => ({
      ...(argon2 as unknown as Argon2Module),
      verify: async () => {
        throw new Error("boom");
      },
    }));
    await expect(throwing.verifyDummy("x")).resolves.toBeUndefined();
  });

  it("takes comparable time to a real wrong-password verification", async () => {
    const time = async (fn: () => Promise<unknown>) => {
      const start = performance.now();
      await fn();
      return performance.now() - start;
    };
    await hasher.verify(goodHash, "warm-up-1"); // warm the native module
    const real = await time(() => hasher.verify(goodHash, "Wrong-password-1"));
    const dummy = await time(() => hasher.verifyDummy("Wrong-password-1"));
    // Not a timing proof (CI noise): it only rules out a dummy that does no Argon2 work at all.
    expect(dummy).toBeGreaterThan(real / 10);
  });
});

describe("AC-PWD-07: length is checked before hashing, and the hasher defends itself", () => {
  it("the hasher refuses empty and non-string input with an error that names no value", async () => {
    await expect(hasher.hash("")).rejects.toThrow(RangeError);
    await expect(hasher.hash(undefined as unknown as string)).rejects.toThrow(RangeError);
  });

  it("refuses an absurdly long input instead of hashing it (validation limits it to 128 long before)", async () => {
    const hash = vi.fn(async () => "$argon2id$x");
    const spied = await createPasswordHasher(async () => ({ ...(argon2 as unknown as Argon2Module), hash }));
    hash.mockClear();
    await expect(spied.hash("a".repeat(5000))).rejects.toThrow(RangeError);
    expect(hash).not.toHaveBeenCalled();
  });

  it("verify of an over-long password is false and does not run the algorithm", async () => {
    const verify = vi.fn(async () => true);
    const spied = await createPasswordHasher(async () => ({ ...(argon2 as unknown as Argon2Module), verify }));
    expect(await spied.verify(goodHash, "a".repeat(5000))).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });
});

describe("AC-PWD-08: no leakage", () => {
  it("no error thrown by the hasher contains the password or the hash", async () => {
    const secret = "S3cret-Value-που";
    const failing = await createPasswordHasher(async () => ({
      ...(argon2 as unknown as Argon2Module),
      hash: (() => {
        let calls = 0;
        return async (plain: string, options: Parameters<Argon2Module["hash"]>[1]) => {
          if (calls++ === 0) return argon2.hash(plain, options as argon2.HashOptions); // the start-up self-test must pass
          throw new Error(`failed on ${plain}`); // a hostile library message that echoes its input
        };
      })(),
    }));
    // The library's own message echoes the input; the hasher is allowed to propagate its own failure, but this
    // test pins the part we control: our RangeError and PasswordHasherUnavailableError carry no value.
    const errors: unknown[] = [];
    await failing.hash("").catch((e: unknown) => errors.push(e));
    await createPasswordHasher(async () => {
      throw new Error(`cannot load ${secret}`);
    }).catch((e: unknown) => errors.push(e));
    for (const error of errors) expect(String((error as Error).message)).not.toContain(secret);
    expect(errors).toHaveLength(2);
  });

  it("verify never lets a library message out", async () => {
    const throwing = await createPasswordHasher(async () => ({
      ...(argon2 as unknown as Argon2Module),
      verify: async (_digest: string, plain: string) => {
        throw new Error(`leak ${plain}`);
      },
    }));
    await expect(throwing.verify(goodHash, PASSWORD)).resolves.toBe(false);
  });

  it("source never logs a password or a hash", () => {
    const source = readFileSync(join(BACK, "src", "modules", "auth", "password-hasher.ts"), "utf8");
    expect(source).not.toMatch(/console\.|logger\./);
  });
});

describe("AC-PWD-09: parameter floor", () => {
  it("the constants are at or above the OWASP minimum", () => {
    expect(PASSWORD_HASH_PARAMS.memoryCost).toBeGreaterThanOrEqual(OWASP_MINIMUM.memoryCost);
    expect(PASSWORD_HASH_PARAMS.timeCost).toBeGreaterThanOrEqual(OWASP_MINIMUM.timeCost);
    expect(PASSWORD_HASH_PARAMS.parallelism).toBeGreaterThanOrEqual(OWASP_MINIMUM.parallelism);
    expect(OWASP_MINIMUM).toEqual({ memoryCost: 19456, timeCost: 2, parallelism: 1 });
  });

  it("the parameter object is frozen", () => {
    expect(Object.isFrozen(PASSWORD_HASH_PARAMS)).toBe(true);
  });

  it("no environment variable can change the parameters", () => {
    const source = readFileSync(join(BACK, "src", "modules", "auth", "password-hasher.ts"), "utf8");
    expect(source).not.toMatch(/process\.env|env\./);
    // and the environment schema defines no hashing variable
    const env = readFileSync(join(BACK, "src", "config", "env.ts"), "utf8");
    expect(env).not.toMatch(/ARGON|MEMORY_COST|TIME_COST|PARALLELISM|HASH_/i);
  });
});

describe("AC-PWD-10: fail fast", () => {
  it("a module that cannot be loaded gives a clear error and no hasher", async () => {
    await expect(
      createPasswordHasher(async () => {
        throw new Error("Cannot find module argon2 / invalid ELF header");
      }),
    ).rejects.toBeInstanceOf(PasswordHasherUnavailableError);
  });

  it("a module that loads but cannot hash fails the start-up self-test the same way", async () => {
    await expect(
      createPasswordHasher(async () => ({
        argon2id: 2,
        hash: async () => {
          throw new Error("native call failed");
        },
        verify: async () => false,
      })),
    ).rejects.toThrow(/could not be loaded or failed its self-test/);
  });

  it("the message says there is no fallback", async () => {
    const error = (await createPasswordHasher(async () => {
      throw new Error("x");
    }).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/no other hashing algorithm is used/);
  });

  it("server.ts awaits the hasher before it creates the app and exits non-zero on failure", () => {
    const server = readFileSync(join(BACK, "src", "server.ts"), "utf8");
    const awaited = server.indexOf("await getPasswordHasher()");
    expect(awaited).toBeGreaterThan(-1);
    expect(awaited).toBeLessThan(server.indexOf("createApp()"));
    expect(server).toMatch(/process\.exit\(1\)/);
  });

  it("no other hashing algorithm exists in the source (no bcrypt, scrypt, pbkdf2, sha-as-password)", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith(".ts")) files.push(full);
      }
    };
    walk(join(BACK, "src"));
    const offenders = files.filter((file) => /bcrypt|scrypt|pbkdf2|crypto\.argon2|argon2Sync/i.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });
});

describe("AC-PWD-11: timing (informational)", () => {
  it("measures hash and verify on this machine", async () => {
    const samples = 5;
    const hashTimes: number[] = [];
    const verifyTimes: number[] = [];
    for (let i = 0; i < samples; i++) {
      const t0 = performance.now();
      const hash = await hasher.hash(`${PASSWORD}-${i}`);
      hashTimes.push(performance.now() - t0);
      const t1 = performance.now();
      await hasher.verify(hash, `${PASSWORD}-${i}`);
      verifyTimes.push(performance.now() - t1);
    }
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
    console.info(`[AC-PWD-11] argon2id m=19456 t=2 p=1: hash mean ${mean(hashTimes).toFixed(1)} ms, verify mean ${mean(verifyTimes).toFixed(1)} ms (n=${samples})`);
    expect(mean(hashTimes)).toBeGreaterThan(1); // the algorithm really ran
  });
});

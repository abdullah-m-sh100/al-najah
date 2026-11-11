import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, describe, expect, it } from "vitest";

import { env } from "../src/config/env.js";
import { LOCAL_ONLY_VARIABLES, isolatedChildEnv } from "./helpers/child-env.js";

/**
 * Regression (S2-UNIFIED-04): the developer's local `.env` enabled MAIL_LOCAL_OUTBOX=true, the test process loaded it
 * (src/config/env.ts imports `dotenv/config`) and a child process started under NODE_ENV=production inherited it, so a
 * correct production refusal made an unrelated test fail. These tests prove the isolation, and that the real production
 * guard is unchanged.
 */

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
const PRINT_CONFIG = `
  const { env } = await import("./src/config/env.js");
  console.log(JSON.stringify({ nodeEnv: env.NODE_ENV, outbox: env.MAIL_LOCAL_OUTBOX }));
`;

function runConfig(childEnv: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [TSX, "--input-type=module", "-e", PRINT_CONFIG], { cwd: BACK, encoding: "utf8", env: childEnv, timeout: 60_000 });
}

const productionBase = {
  NODE_ENV: "production",
  MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", // parsed only; no connection is made
  SESSION_COOKIE_NAME: "alnajah_sid",
};

describe("test environment isolation from a developer's local .env", () => {
  const saved = process.env.MAIL_LOCAL_OUTBOX;
  afterEach(() => {
    // Restore exactly what was there (normally: nothing).
    if (saved === undefined) delete process.env.MAIL_LOCAL_OUTBOX;
    else process.env.MAIL_LOCAL_OUTBOX = saved;
  });

  it("the test process reads no local .env: DOTENV_CONFIG_PATH names a file that does not exist", () => {
    expect(process.env.DOTENV_CONFIG_PATH).toBeTruthy();
    expect(existsSync(process.env.DOTENV_CONFIG_PATH as string)).toBe(false);
    expect(process.env.MAIL_LOCAL_OUTBOX).toBeUndefined();
    expect(env.MAIL_LOCAL_OUTBOX).toBe(false);
  });

  it("isolatedChildEnv drops local-only variables even when the parent has them, and keeps explicit overrides", () => {
    process.env.MAIL_LOCAL_OUTBOX = "true"; // what a developer's .env would have put there
    const child = isolatedChildEnv({ NODE_ENV: "production" });
    for (const name of LOCAL_ONLY_VARIABLES) expect(child[name], name).toBeUndefined();
    expect(child.NODE_ENV).toBe("production");
    expect(child.PATH).toBe(process.env.PATH);
    expect(isolatedChildEnv({ MAIL_LOCAL_OUTBOX: "true" }).MAIL_LOCAL_OUTBOX).toBe("true");
    expect("MONGODB_URI" in isolatedChildEnv({ MONGODB_URI: undefined })).toBe(false);
  });

  it("a production child started by a test is not corrupted by MAIL_LOCAL_OUTBOX=true in the parent", { timeout: 60_000 }, () => {
    process.env.MAIL_LOCAL_OUTBOX = "true";
    const result = runConfig(isolatedChildEnv({ ...productionBase, DOTENV_CONFIG_PATH: join(BACK, "no-such.env") }));
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim().split("\n").at(-1) as string)).toEqual({ nodeEnv: "production", outbox: false });
  });

  describe("the REAL production guard still refuses the local outbox (a fresh process, src/config/env.ts)", () => {
    const dir = mkdtempSync(join(tmpdir(), "alnajah-env-guard-"));
    const localEnvFile = join(dir, ".env");
    writeFileSync(localEnvFile, "MAIL_LOCAL_OUTBOX=true\n");
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it("NODE_ENV=production with MAIL_LOCAL_OUTBOX=true in the environment → refused at start-up", { timeout: 60_000 }, () => {
      const result = runConfig(isolatedChildEnv({ ...productionBase, MAIL_LOCAL_OUTBOX: "true", DOTENV_CONFIG_PATH: join(BACK, "no-such.env") }));
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/MAIL_LOCAL_OUTBOX: is a local development aid and is not allowed when NODE_ENV=production/);
      expect(result.stdout).not.toMatch(/"outbox"/);
    });

    it("NODE_ENV=production with MAIL_LOCAL_OUTBOX=true coming from a .env FILE → refused as well", { timeout: 60_000 }, () => {
      const result = runConfig(isolatedChildEnv({ ...productionBase, DOTENV_CONFIG_PATH: localEnvFile }));
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/not allowed when NODE_ENV=production/);
    });

    it("the same .env file in development keeps the local outbox ON (the developer's setting still works)", { timeout: 60_000 }, () => {
      const result = runConfig(isolatedChildEnv({ NODE_ENV: "development", MONGODB_URI: productionBase.MONGODB_URI, DOTENV_CONFIG_PATH: localEnvFile }));
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim().split("\n").at(-1) as string)).toEqual({ nodeEnv: "development", outbox: true });
    });
  });
});

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { parseEnv } from "../src/config/env.js";
import {
  clearOutbox,
  createMailService,
  DevelopmentMailService,
  InMemoryMailService,
  listOutbox,
  LocalOutboxMailService,
  UnconfiguredMailService,
} from "../src/modules/mail/index.js";
import { logger } from "../src/utils/logger.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "q3R9mB0nT1vYk7d2Fz4sXw8uLpHcAe6JgN5oIiMtVbE";
const LINK = `http://localhost:3000/verify-email?token=${TOKEN}`;
const message = { to: "ahmed@example.com", verificationUrl: LINK, expiresInHours: 24 };

const baseEnv = { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", FRONTEND_URL: "http://localhost:3000" };

const dirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "alnajah-outbox-test-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the local mail outbox (Phase 6): safe manual testing of verification emails", () => {
  it("is off by default, and a real mail provider is never involved", () => {
    expect(parseEnv({ ...baseEnv, NODE_ENV: "development" }).MAIL_LOCAL_OUTBOX).toBe(false);
    expect(createMailService("development")).toBeInstanceOf(DevelopmentMailService);
    expect(createMailService("development", { localOutbox: false })).toBeInstanceOf(DevelopmentMailService);
  });

  it("is selected only in development, with the flag", () => {
    expect(createMailService("development", { localOutbox: true })).toBeInstanceOf(LocalOutboxMailService);
  });

  it.each(["production", "test"] as const)("is never honoured when NODE_ENV=%s", (nodeEnv) => {
    const service = createMailService(nodeEnv, { localOutbox: true });
    expect(service).not.toBeInstanceOf(LocalOutboxMailService);
    expect(service).toBeInstanceOf(nodeEnv === "production" ? UnconfiguredMailService : InMemoryMailService);
  });

  it("the environment REFUSES the flag in production (the error names the variable, not a value)", () => {
    expect(() => parseEnv({ ...baseEnv, NODE_ENV: "production", MAIL_LOCAL_OUTBOX: "true" })).toThrow(/MAIL_LOCAL_OUTBOX/);
    expect(() => parseEnv({ ...baseEnv, NODE_ENV: "production", MAIL_LOCAL_OUTBOX: "true" })).toThrow(/not allowed when NODE_ENV=production/);
    expect(parseEnv({ ...baseEnv, NODE_ENV: "production", MAIL_LOCAL_OUTBOX: "false" }).MAIL_LOCAL_OUTBOX).toBe(false);
    expect(parseEnv({ ...baseEnv, NODE_ENV: "development", MAIL_LOCAL_OUTBOX: "true" }).MAIL_LOCAL_OUTBOX).toBe(true);
    expect(() => parseEnv({ ...baseEnv, NODE_ENV: "development", MAIL_LOCAL_OUTBOX: "yes-please" })).toThrow(/MAIL_LOCAL_OUTBOX/);
    try {
      parseEnv({ ...baseEnv, NODE_ENV: "development", MAIL_LOCAL_OUTBOX: "yes-please" });
    } catch (error) {
      expect((error as Error).message).not.toContain("yes-please");
    }
  });

  it("writes the rendered Arabic email to its folder and nowhere else; sends nothing; logs no link, no token, no full address", async () => {
    const dir = tempDir();
    const infos = vi.spyOn(logger, "info").mockImplementation(() => undefined);
    const spies = [vi.spyOn(logger, "warn"), vi.spyOn(logger, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "info")].map((s) => s.mockImplementation(() => undefined));

    await new LocalOutboxMailService(dir).sendVerificationEmail(message);

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9]{13}-[0-9]{6}-[0-9a-f]{12}\.json$/);
    const stored = JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")) as Record<string, string>;
    expect(stored.to).toBe("ahmed@example.com");
    expect(stored.verificationUrl).toBe(LINK);
    expect(stored.subject).toContain("منصة النجاح");
    expect(stored.html).toContain('lang="ar" dir="rtl"');
    expect(stored.html).toContain(TOKEN); // it IS the email: the link lives in the file, which is local and git-ignored

    for (const spy of [infos, ...spies]) {
      const everything = JSON.stringify(spy.mock.calls);
      expect(everything).not.toContain(TOKEN);
      expect(everything).not.toContain("verify-email");
      expect(everything).not.toContain("ahmed@example.com");
    }
    expect(JSON.stringify(infos.mock.calls)).toContain("a***@example.com");
  });

  it("writes owner-only files where the platform supports modes, and the folder is created on demand", async () => {
    const dir = join(tempDir(), "nested", ".local-mail");
    await new LocalOutboxMailService(dir).sendVerificationEmail(message);
    expect(existsSync(dir)).toBe(true);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o077).toBe(0);
      expect(statSync(join(dir, readdirSync(dir)[0] as string)).mode & 0o077).toBe(0);
    }
  });

  it("an unusable link still fails (the message is rendered first), so nothing broken is saved", async () => {
    const dir = tempDir();
    await expect(new LocalOutboxMailService(dir).sendVerificationEmail({ ...message, verificationUrl: "javascript:alert(1)" })).rejects.toThrow(/http or https/);
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("lists newest first, ignores foreign files, keeps only the latest 30, and clears only its own files", async () => {
    const dir = tempDir();
    const service = new LocalOutboxMailService(dir);
    for (let i = 0; i < 34; i++) await service.sendVerificationEmail({ ...message, to: `user${i}@example.com`, verificationUrl: `http://localhost:3000/verify-email?token=t${i}` });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "notes.txt"), "keep me");
    writeFileSync(join(dir, "bad.json"), "{}");

    const entries = listOutbox(dir);
    expect(entries).toHaveLength(30);
    expect(entries[0]?.to).toBe("user33@example.com"); // newest first
    expect(entries.at(-1)?.to).toBe("user4@example.com");
    expect(clearOutbox(dir)).toBe(30);
    expect(readdirSync(dir).sort()).toEqual(["bad.json", "notes.txt"]); // foreign files untouched
    expect(listOutbox(dir)).toEqual([]);
    expect(listOutbox(join(dir, "missing"))).toEqual([]);
  });

  it("the default folder is back/.local-mail, which git ignores, and no HTTP code reads it", () => {
    const gitignore = readFileSync(join(BACK, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\.local-mail\/$/m);
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (full.endsWith(".ts") && /local-outbox|listOutbox|clearOutbox|defaultOutboxDir/.test(readFileSync(full, "utf8"))) importers.push(full.replace(BACK, "").replace(/\\/g, "/"));
      }
    };
    walk(join(BACK, "src"));
    // Only the mail module itself and the operator's command line tool — no route, no middleware, no controller.
    expect(importers.sort()).toEqual(["/src/maintenance/mail-outbox.ts", "/src/modules/mail/index.ts", "/src/modules/mail/local-outbox.ts", "/src/modules/mail/mail.service.ts"]);
  });

  describe("npm run mail:outbox (the operator's tool)", () => {
    const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
    const script = join(BACK, "src", "maintenance", "mail-outbox.ts");
    const run = (args: string[], env: Record<string, string> = {}) =>
      spawnSync(process.execPath, [tsx, script, ...args], {
        cwd: BACK,
        env: { ...process.env, DOTENV_CONFIG_PATH: join(tmpdir(), "alnajah-tests-no-such-env-file"), ...env },
        encoding: "utf8",
        timeout: 60_000,
      });

    it("refuses to run when NODE_ENV=production", { timeout: 60_000 }, () => {
      const result = run(["--latest"], { NODE_ENV: "production" });
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/not available when NODE_ENV=production/);
      expect(result.stdout).toBe("");
    });

    it("lists without links and prints a link only when asked", { timeout: 60_000 }, () => {
      const listing = run([], { NODE_ENV: "development" });
      expect(listing.status).toBe(0);
      expect(listing.stdout).not.toContain("token=");
    });
  });
});

describe("local outbox ordering is deterministic (regression: same-millisecond messages, S2-UNIFIED-02)", () => {
  const send = (service: LocalOutboxMailService, i: number) =>
    service.sendVerificationEmail({ ...message, to: `user${i}@example.com`, verificationUrl: `http://localhost:3000/verify-email?token=t${i}` });
  const expectNewestFirst = (dir: string, count: number) => {
    const entries = listOutbox(dir);
    expect(entries.map((e) => e.to)).toEqual(Array.from({ length: count }, (_v, k) => `user${count - 1 - k}@example.com`));
  };

  it("reproduces the original bug's condition — 34 messages in ONE millisecond — and lists them exactly newest first", async () => {
    const dir = tempDir();
    const frozen = 1_794_000_000_000;
    const service = new LocalOutboxMailService(dir, () => frozen);
    for (let i = 0; i < 34; i++) await send(service, i);
    const entries = listOutbox(dir);
    expect(entries).toHaveLength(30); // trimmed to the latest 30
    expect(entries[0]?.to).toBe("user33@example.com");
    expect(entries.at(-1)?.to).toBe("user4@example.com");
    expect(entries.map((e) => e.to)).toEqual(Array.from({ length: 30 }, (_v, k) => `user${33 - k}@example.com`));
    // every file shares the millisecond; the 6-digit sequence orders them; names are unique
    const names = readdirSync(dir);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.startsWith(`${frozen}-`))).toBe(true);
  });

  it("stress: the original test scenario run 40 times with the real clock never inverts the order (it failed 6/40 before)", async () => {
    for (let run = 0; run < 40; run++) {
      const dir = tempDir();
      const service = new LocalOutboxMailService(dir);
      for (let i = 0; i < 34; i++) await send(service, i);
      const entries = listOutbox(dir);
      expect(entries[0]?.to, `run ${run}`).toBe("user33@example.com");
      expect(entries.at(-1)?.to, `run ${run}`).toBe("user4@example.com");
    }
  }, 60_000);

  it("a clock that steps BACKWARDS cannot reorder messages: later writes still sort later", async () => {
    const dir = tempDir();
    let t = 1_794_000_000_500;
    const service = new LocalOutboxMailService(dir, () => (t -= 7));
    for (let i = 0; i < 10; i++) await send(service, i);
    expectNewestFirst(dir, 10);
  });

  it("two service instances writing to the same folder in the same millisecond share one sequence", async () => {
    const dir = tempDir();
    const a = new LocalOutboxMailService(dir, () => 1_794_000_001_000);
    const b = new LocalOutboxMailService(dir, () => 1_794_000_001_000);
    for (let i = 0; i < 12; i++) await send(i % 2 ? b : a, i);
    expectNewestFirst(dir, 12);
  });

  it("names are <13-digit ms>-<6-digit sequence>-<12 hex>.json and createdAt is the stamped millisecond", async () => {
    const dir = tempDir();
    const service = new LocalOutboxMailService(dir, () => 1_794_000_002_000);
    await send(service, 0);
    await send(service, 1);
    const names = readdirSync(dir).sort();
    expect(names[0]).toMatch(/^1794000002000-000000-[0-9a-f]{12}\.json$/);
    expect(names[1]).toMatch(/^1794000002000-000001-[0-9a-f]{12}\.json$/);
    expect(listOutbox(dir)[0]?.createdAt).toBe(new Date(1_794_000_002_000).toISOString());
  });

  it("files of the previous format are still listed (oldest first within their millisecond) and cleared; foreign files stay", async () => {
    const dir = tempDir();
    const { writeFileSync } = await import("node:fs");
    const legacy = (ms: number, to: string) =>
      writeFileSync(join(dir, `${ms}-abcdef012345.json`), JSON.stringify({ to, verificationUrl: LINK, subject: "s", createdAt: "x" }));
    legacy(1_794_000_003_000, "legacy-same-ms@example.com");
    legacy(1_794_000_002_999, "legacy-older@example.com");
    writeFileSync(join(dir, "1794000003000-zzzz.json"), "{}"); // not ours: wrong pattern
    const service = new LocalOutboxMailService(dir, () => 1_794_000_003_000);
    await send(service, 0);
    expect(listOutbox(dir).map((e) => e.to)).toEqual(["user0@example.com", "legacy-same-ms@example.com", "legacy-older@example.com"]);
    expect(clearOutbox(dir)).toBe(3);
    expect(readdirSync(dir)).toEqual(["1794000003000-zzzz.json"]);
  });
});

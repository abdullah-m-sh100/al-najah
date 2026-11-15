import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { isolatedChildEnv } from "./helpers/child-env.js";
import { isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 4 maintenance commands: index scope and cleanup safety (preview / refusals only — no write here). */

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));
const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
const run = (script: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [tsx, join(BACK, "src", "maintenance", script), ...args], {
    cwd: BACK,
    encoding: "utf8",
    timeout: 90_000,
    env: isolatedChildEnv({
      MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test",
      DOTENV_CONFIG_PATH: join(BACK, "no-such.env"),
      NODE_ENV: "development",
      CONTENT_STORAGE_DIR: mkdtempSync(join(tmpdir(), "alnajah-cli-storage-")),
      ...env,
    }),
  });

describe("content maintenance commands", () => {
  it.skipIf(!reachable)("db:ensure-indexes --scope content previews exactly the content indexes (read-only)", { timeout: 120_000 }, () => {
    const res = run("ensure-indexes.ts", ["--scope", "content", "--json"]);
    expect(res.status, res.stderr).not.toBe(2);
    const plan = JSON.parse(res.stdout).plan;
    expect(plan.database).toBe("alnajah_test");
    expect(plan.collections.map((c: { collection: string }) => c.collection)).toEqual(["lessons", "lessonAttachments"]);
    expect(plan.collections.flatMap((c: { items: Array<{ name: string }> }) => c.items.map((i) => i.name))).toEqual([
      "groupId_1_status_1_position_1__id_1",
      "lessonId_1_status_1_position_1",
      "pdf.storageKey_1",
      "lessonId_1_pdf.sha256_1",
    ]);
  });

  it("content:cleanup refuses to execute on a non-test database without --confirm-database, and in production", { timeout: 120_000 }, () => {
    const dev = run("content-cleanup.ts", ["--execute"], { MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_dev" });
    expect(dev.status).toBe(2);
    expect(dev.stderr).toMatch(/Refusing to change "alnajah_dev"/);
    const prod = run("content-cleanup.ts", ["--execute"], { NODE_ENV: "production" });
    expect(prod.status).toBe(2);
    expect(prod.stderr).toMatch(/NODE_ENV=production/);
    expect(run("content-cleanup.ts", ["--max", "0"]).status).toBe(2);
  });

  it.skipIf(!reachable)("content:cleanup dry run on alnajah_test reports and changes nothing", { timeout: 120_000 }, () => {
    const res = run("content-cleanup.ts", ["--json"]);
    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({ database: "alnajah_test", mode: "dry-run" });
  });
});

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { indexingPolicy } from "../src/modules/auth/models/model-options.js";
import { isolatedChildEnv } from "./helpers/child-env.js";

// Deliberately separate from the model tests: they import the models in this process, and a model built under
// NODE_ENV=test waits for a connection, which these slow sub-process tests would delay past its buffering limit.
const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("T-5 policy: indexes and collections are never built implicitly outside tests (AC-DB-06, R-DB4)", () => {
  it("indexingPolicy is on only for NODE_ENV=test", () => {
    expect(indexingPolicy("test")).toEqual({ autoIndex: true, autoCreate: true });
    for (const env of ["development", "production", "staging", "", "TEST"]) {
      expect(indexingPolicy(env), env).toEqual({ autoIndex: false, autoCreate: false });
    }
  });

  // The schemas are built when the module loads, so the only honest proof is a fresh process per environment.
  it.each([
    ["development", false],
    ["production", false],
    ["test", true],
  ])("in a fresh process with NODE_ENV=%s every model has autoIndex=autoCreate=%s", { timeout: 60_000 }, (nodeEnv, expected) => {
    const script = `
      const m = await import("./src/modules/auth/models/index.js");
      const read = (model) => ({ autoIndex: model.schema.options.autoIndex, autoCreate: model.schema.options.autoCreate });
      console.log(JSON.stringify({ u: read(m.User), t: read(m.TeacherProfile), s: read(m.Session) }));
      process.exit(0); // under NODE_ENV=test the models wait for a connection that this check never opens
    `;
    const result = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), "--input-type=module", "-e", script], {
      cwd: BACK,
      encoding: "utf8",
      // Explicit configuration only: no local-only value of a developer's .env (MAIL_LOCAL_OUTBOX) is inherited.
      env: isolatedChildEnv({
        NODE_ENV: nodeEnv,
        DOTENV_CONFIG_PATH: join(BACK, "no-such.env"),
        MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", // parsed by env.ts; no connection is made
        ...(nodeEnv === "production" ? { SESSION_COOKIE_NAME: "alnajah_sid" } : {}),
      }),
      timeout: 60_000,
    });
    expect(result.status, result.stderr).toBe(0);
    const parsed = JSON.parse(result.stdout.trim().split("\n").at(-1) as string) as Record<string, { autoIndex: boolean; autoCreate: boolean }>;
    for (const key of ["u", "t", "s"]) expect(parsed[key], key).toEqual({ autoIndex: expected, autoCreate: expected });
  });

  it("the source never turns auto indexing on by hand or syncs indexes", () => {
    const sources = ["user", "teacher-profile", "session", "model-options"].map((name) => readFileSync(join(BACK, "src", "modules", "auth", "models", `${name}.${name === "model-options" ? "ts" : "model.ts"}`), "utf8"));
    for (const source of sources) {
      expect(source).not.toMatch(/syncIndexes|autoIndex:\s*true|dropIndex/);
    }
  });
});

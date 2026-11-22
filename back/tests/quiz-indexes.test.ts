import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { executePlan, planIndexes, type IndexWriter } from "../src/maintenance/index-management.js";
import { readOnlyFromConnection } from "../src/maintenance/readonly-db.js";
import { QuizAttempt } from "../src/modules/quizzes/models/quiz-attempt.model.js";
import { Quiz } from "../src/modules/quizzes/models/quiz.model.js";
import { QUIZ_ATTEMPT_INDEXES, QUIZ_INDEXES, QUIZ_INDEX_DEFINITIONS, REQUIRED_QUIZ_INDEXES } from "../src/modules/quizzes/quiz-indexes.js";
import { QUIZ_ATTEMPT_COLLECTION, QUIZ_COLLECTION } from "../src/modules/quizzes/quiz.constants.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 5 — index definitions, the maintenance scope and its safety (contract §12, Q-14). alnajah_test only. */

const reachable = await isTestDatabaseReachable();

describe("quiz index definitions (no database)", () => {
  it("define exactly the three justified indexes; only the attempt uniqueness is unique", () => {
    expect(QUIZ_INDEXES.map((i) => i.name)).toEqual(["groupId_1_status_1__id_-1"]);
    expect(QUIZ_ATTEMPT_INDEXES.map((i) => i.name)).toEqual(["quizId_1_studentId_1", "quizId_1__id_1"]);
    expect([...QUIZ_INDEXES, ...QUIZ_ATTEMPT_INDEXES].filter((i) => i.unique).map((i) => i.name)).toEqual(["quizId_1_studentId_1"]);
    expect(QUIZ_INDEX_DEFINITIONS.map((d) => d.collection)).toEqual([QUIZ_COLLECTION, QUIZ_ATTEMPT_COLLECTION]);
    for (const spec of [...QUIZ_INDEXES, ...QUIZ_ATTEMPT_INDEXES]) {
      expect(spec).not.toHaveProperty("partialFilterExpression");
      expect(spec).not.toHaveProperty("expireAfterSeconds"); // never a TTL: results are not auto-deleted
    }
  });

  it("the runtime guard requires exactly the indexes the writes depend on", () => {
    expect(REQUIRED_QUIZ_INDEXES.map((r) => `${r.collection}.${r.name}`)).toEqual(["quizzes.groupId_1_status_1__id_-1", "quizAttempts.quizId_1_studentId_1"]);
  });
});

describe.skipIf(!reachable)("quiz indexes on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });
  afterAll(async () => {
    await disconnectTestDatabase();
  });

  it("the Mongoose schemas build exactly the committed definitions (names, keys, uniqueness)", async () => {
    await Promise.all([Quiz.init(), QuizAttempt.init()]);
    await Promise.all([Quiz.createIndexes(), QuizAttempt.createIndexes()]);
    const check = async (collection: string, specs: typeof QUIZ_INDEXES) => {
      const real = await mongoose.connection.collection(collection).indexes();
      for (const spec of specs) {
        const found = real.find((i) => i.name === spec.name);
        expect(found, `${collection}.${spec.name}`).toBeDefined();
        expect(found?.key).toEqual(spec.key);
        expect(Boolean(found?.unique)).toBe(Boolean(spec.unique));
        expect(found?.expireAfterSeconds).toBeUndefined();
      }
      expect(real.map((i) => i.name).sort()).toEqual(["_id_", ...specs.map((s) => s.name)].sort()); // nothing unplanned
    };
    await check(QUIZ_COLLECTION, QUIZ_INDEXES);
    await check(QUIZ_ATTEMPT_COLLECTION, QUIZ_ATTEMPT_INDEXES);
  });

  it("the maintenance planner creates only what is missing, is idempotent, and refuses a conflicting index without changing anything", async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error("not connected");
    for (const name of [QUIZ_COLLECTION, QUIZ_ATTEMPT_COLLECTION]) await db.collection(name).drop().catch(() => undefined);

    const plan = await planIndexes(readOnlyFromConnection(mongoose.connection), QUIZ_INDEX_DEFINITIONS);
    expect(plan.counts).toEqual({ exists: 0, missing: 3, conflict: 0 });
    expect(plan.canExecute).toBe(true);
    const created: string[] = [];
    const writer: IndexWriter = {
      async createIndex(collection, key, options) {
        created.push(`${collection}.${String(options.name)}`);
        await db.collection(collection).createIndex(key, options);
      },
    };
    const result = await executePlan(plan, writer, QUIZ_INDEX_DEFINITIONS);
    expect(result.failed).toBeNull();
    expect(created.sort()).toEqual(["quizAttempts.quizId_1__id_1", "quizAttempts.quizId_1_studentId_1", "quizzes.groupId_1_status_1__id_-1"]);
    const again = await planIndexes(readOnlyFromConnection(mongoose.connection), QUIZ_INDEX_DEFINITIONS);
    expect(again.counts).toEqual({ exists: 3, missing: 0, conflict: 0 });

    // a same-named but NON-unique attempt index is a conflict: never replaced
    await db.collection(QUIZ_ATTEMPT_COLLECTION).dropIndex("quizId_1_studentId_1");
    await db.collection(QUIZ_ATTEMPT_COLLECTION).createIndex({ quizId: 1, studentId: 1 }, { name: "quizId_1_studentId_1" });
    const conflict = await planIndexes(readOnlyFromConnection(mongoose.connection), QUIZ_INDEX_DEFINITIONS);
    expect(conflict.counts.conflict).toBe(1);
    expect(conflict.canExecute).toBe(false);
    const idx = await db.collection(QUIZ_ATTEMPT_COLLECTION).indexes();
    expect(idx.find((i) => i.name === "quizId_1_studentId_1")?.unique).toBeUndefined(); // untouched

    // restore the real definition for the other test files
    await db.collection(QUIZ_ATTEMPT_COLLECTION).dropIndex("quizId_1_studentId_1");
    await QuizAttempt.createIndexes();
  });

  it("db:ensure-indexes --scope quizzes PREVIEWS the quiz indexes only and changes nothing (the default scope stays auth)", { timeout: 120_000 }, () => {
    const BACK = fileURLToPath(new URL("..", import.meta.url));
    const run = (args: string[]) =>
      spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), join(BACK, "src", "maintenance", "ensure-indexes.ts"), ...args], {
        cwd: BACK,
        encoding: "utf8",
        timeout: 60_000,
        env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development" }),
      });
    const preview = run(["--scope", "quizzes", "--json"]);
    expect(preview.status, preview.stderr).not.toBe(2);
    const parsed = JSON.parse(preview.stdout);
    expect(parsed.mode).toBe("preview"); // dry-run by default
    expect(parsed.plan.collections.map((c: { collection: string }) => c.collection)).toEqual(["quizzes", "quizAttempts"]);
    expect(parsed.plan.collections.flatMap((c: { items: Array<{ name: string }> }) => c.items.map((i) => i.name))).toEqual(["groupId_1_status_1__id_-1", "quizId_1_studentId_1", "quizId_1__id_1"]);
    const all = JSON.parse(run(["--scope", "all", "--json"]).stdout).plan;
    expect(all.collections.map((c: { collection: string }) => c.collection)).toEqual(expect.arrayContaining(["quizzes", "quizAttempts"]));
    const auth = JSON.parse(run(["--json"]).stdout).plan;
    expect(auth.collections.map((c: { collection: string }) => c.collection)).not.toContain("quizzes");
  });

  it("refuses --execute on a non-test database without the explicit confirmation (no development index can be created by accident)", { timeout: 60_000 }, () => {
    const BACK = fileURLToPath(new URL("..", import.meta.url));
    const res = spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), join(BACK, "src", "maintenance", "ensure-indexes.ts"), "--scope", "quizzes", "--execute"], {
      cwd: BACK,
      encoding: "utf8",
      timeout: 30_000,
      // an unreachable non-test name: the guard must refuse BEFORE any connection is attempted
      env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:1/some_database", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development" }),
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/Refusing to create indexes in "some_database"/);
  });
});

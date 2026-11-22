import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { executePlan, planIndexes, type IndexWriter } from "../src/maintenance/index-management.js";
import { readOnlyFromConnection } from "../src/maintenance/readonly-db.js";
import { ASSIGNMENT_COLLECTION, SUBMISSION_COLLECTION } from "../src/modules/assignments/assignment.constants.js";
import { ASSIGNMENT_INDEXES, ASSIGNMENT_INDEX_DEFINITIONS, SUBMISSION_INDEXES } from "../src/modules/assignments/assignment-indexes.js";
import { Assignment } from "../src/modules/assignments/models/assignment.model.js";
import { Submission } from "../src/modules/assignments/models/submission.model.js";
import { QaPost } from "../src/modules/qa/models/qa-post.model.js";
import { QaThread } from "../src/modules/qa/models/qa-thread.model.js";
import { QA_POST_COLLECTION, QA_THREAD_COLLECTION } from "../src/modules/qa/qa.constants.js";
import { QA_INDEX_DEFINITIONS, QA_POST_INDEXES, QA_THREAD_INDEXES } from "../src/modules/qa/qa-indexes.js";
import { isolatedChildEnv } from "./helpers/child-env.js";
import { connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/** Sprint 6 — index definitions, the `assignments` and `qa` maintenance scopes and their safety (contract §11). alnajah_test only. */

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));

describe.skipIf(!reachable)("Sprint 6 indexes on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });
  afterAll(async () => {
    await disconnectTestDatabase();
  });

  it("the Mongoose schemas build exactly the committed definitions (names, keys, uniqueness) and nothing else", async () => {
    await Promise.all([Assignment.init(), Submission.init(), QaThread.init(), QaPost.init()]);
    await Promise.all([Assignment.createIndexes(), Submission.createIndexes(), QaThread.createIndexes(), QaPost.createIndexes()]);
    const check = async (collection: string, specs: typeof ASSIGNMENT_INDEXES) => {
      const real = await mongoose.connection.collection(collection).indexes();
      for (const spec of specs) {
        const found = real.find((i) => i.name === spec.name);
        expect(found, `${collection}.${spec.name}`).toBeDefined();
        expect(found?.key).toEqual(spec.key);
        expect(Boolean(found?.unique)).toBe(Boolean(spec.unique));
        expect(found?.expireAfterSeconds).toBeUndefined();
        expect(found?.partialFilterExpression).toBeUndefined();
      }
      expect(real.map((i) => i.name).sort()).toEqual(["_id_", ...specs.map((s) => s.name)].sort());
    };
    await check(ASSIGNMENT_COLLECTION, ASSIGNMENT_INDEXES);
    await check(SUBMISSION_COLLECTION, SUBMISSION_INDEXES);
    await check(QA_THREAD_COLLECTION, QA_THREAD_INDEXES);
    await check(QA_POST_COLLECTION, QA_POST_INDEXES);
  });

  it.each([
    ["assignments", ASSIGNMENT_INDEX_DEFINITIONS, [ASSIGNMENT_COLLECTION, SUBMISSION_COLLECTION], 3],
    ["qa", QA_INDEX_DEFINITIONS, [QA_THREAD_COLLECTION, QA_POST_COLLECTION], 3],
  ] as const)("the %s planner creates only what is missing, is idempotent, and refuses a conflicting index without changing anything", async (_scope, definitions, collections, count) => {
    const db = mongoose.connection.db;
    if (!db) throw new Error("not connected");
    for (const name of collections) await db.collection(name).drop().catch(() => undefined);
    const plan = await planIndexes(readOnlyFromConnection(mongoose.connection), definitions);
    expect(plan.counts).toEqual({ exists: 0, missing: count, conflict: 0 });
    expect(plan.canExecute).toBe(true);
    const created: string[] = [];
    const writer: IndexWriter = {
      async createIndex(collection, key, options) {
        created.push(`${collection}.${String(options.name)}`);
        await db.collection(collection).createIndex(key, options);
      },
    };
    const result = await executePlan(plan, writer, definitions);
    expect(result.failed).toBeNull();
    expect(created).toHaveLength(count);
    expect((await planIndexes(readOnlyFromConnection(mongoose.connection), definitions)).counts).toEqual({ exists: count, missing: 0, conflict: 0 });

    // a same-named index with other options is a conflict: never replaced, nothing created
    const target = definitions.flatMap((d) => d.indexes.map((i) => ({ collection: d.collection, spec: i }))).find((x) => !x.spec.unique) as { collection: string; spec: { name: string; key: Record<string, 1 | -1> } };
    await db.collection(target.collection).dropIndex(target.spec.name);
    await db.collection(target.collection).createIndex(target.spec.key, { name: target.spec.name, sparse: true });
    const conflict = await planIndexes(readOnlyFromConnection(mongoose.connection), definitions);
    expect(conflict.counts.conflict).toBe(1);
    expect(conflict.canExecute).toBe(false);
    expect((await db.collection(target.collection).indexes()).find((i) => i.name === target.spec.name)?.sparse).toBe(true); // untouched

    // restore the real definitions for the other test files
    await db.collection(target.collection).dropIndex(target.spec.name);
    await Promise.all([Assignment.createIndexes(), Submission.createIndexes(), QaThread.createIndexes(), QaPost.createIndexes()]);
  });

  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [join(BACK, "node_modules", "tsx", "dist", "cli.mjs"), join(BACK, "src", "maintenance", "ensure-indexes.ts"), ...args], {
      cwd: BACK,
      encoding: "utf8",
      timeout: 60_000,
      env: isolatedChildEnv({ MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test", DOTENV_CONFIG_PATH: join(BACK, "no-such.env"), NODE_ENV: "development", ...env }),
    });

  it("db:ensure-indexes --scope assignments / qa PREVIEW only their collections and change nothing; `all` includes both; the default scope is unchanged", { timeout: 180_000 }, () => {
    const names = (plan: { collections: Array<{ collection: string; items: Array<{ name: string }> }> }) => plan.collections.flatMap((c) => c.items.map((i) => `${c.collection}.${i.name}`));
    const assignments = JSON.parse(run(["--scope", "assignments", "--json"]).stdout);
    expect(assignments.mode).toBe("preview"); // dry-run by default
    expect(names(assignments.plan)).toEqual(["assignments.groupId_1_status_1__id_-1", "assignmentSubmissions.assignmentId_1_studentId_1", "assignmentSubmissions.assignmentId_1__id_1"]);
    const qa = JSON.parse(run(["--scope", "qa", "--json"]).stdout);
    expect(qa.mode).toBe("preview");
    expect(names(qa.plan)).toEqual(["qaThreads.groupId_1_lastPostAt_-1__id_-1", "qaThreads.groupId_1_studentId_1_lastPostAt_-1__id_-1", "qaPosts.threadId_1__id_1"]);
    const all = names(JSON.parse(run(["--scope", "all", "--json"]).stdout).plan);
    for (const wanted of ["assignmentSubmissions.assignmentId_1_studentId_1", "qaPosts.threadId_1__id_1"]) expect(all).toContain(wanted);
    const auth = JSON.parse(run(["--json"]).stdout).plan.collections.map((c: { collection: string }) => c.collection);
    expect(auth).not.toContain("assignments");
    expect(auth).not.toContain("qaThreads");
  });

  it("--execute is refused on a non-test database without the explicit confirmation, for both scopes", { timeout: 120_000 }, () => {
    for (const scope of ["assignments", "qa"]) {
      const res = run(["--scope", scope, "--execute"], { MONGODB_URI: "mongodb://127.0.0.1:1/some_database" });
      expect(res.status, scope).toBe(2);
      expect(res.stderr, scope).toMatch(/Refusing to create indexes in "some_database"/);
    }
  });
});

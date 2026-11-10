import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  classifyIndex,
  describeIndexMismatch,
  executePlan,
  formatPlan,
  planIndexes,
  type IndexWriter,
} from "../src/maintenance/index-management.js";
import { readOnlyFromConnection, type RawIndex } from "../src/maintenance/readonly-db.js";
import { AUTH_INDEXES, USER_INDEXES, toSchemaIndexArgs } from "../src/modules/auth/auth-indexes.js";
import { assertTestDatabase, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const reachable = await isTestDatabaseReachable();
const emailSpec = USER_INDEXES[0]!;
const tokenSpec = USER_INDEXES[1]!;

const raw = (spec: (typeof USER_INDEXES)[number], extra: Record<string, unknown> = {}): RawIndex => ({
  v: 2,
  name: spec.name,
  key: { ...spec.key },
  ...(spec.unique ? { unique: true } : {}),
  ...(spec.partialFilterExpression ? { partialFilterExpression: spec.partialFilterExpression } : {}),
  ...(spec.expireAfterSeconds !== undefined ? { expireAfterSeconds: spec.expireAfterSeconds } : {}),
  ...extra,
});

describe("describeIndexMismatch / classifyIndex (pure)", () => {
  it("an index equal to the spec is not a mismatch (and key order inside the partial filter does not matter)", () => {
    for (const { indexes } of AUTH_INDEXES) for (const spec of indexes) expect(describeIndexMismatch(raw(spec), spec)).toBeNull();
    const reordered = raw(tokenSpec, { partialFilterExpression: { "emailVerification.tokenHash": { $type: "string" } } });
    expect(describeIndexMismatch(reordered, tokenSpec)).toBeNull();
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["not unique", { unique: undefined }, /unique/],
    ["sparse", { sparse: true }, /sparse/],
    ["a collation", { collation: { locale: "en", strength: 2 } }, /collation/],
    ["hidden", { hidden: true }, /hidden/],
    ["a TTL", { expireAfterSeconds: 60 }, /expireAfterSeconds/],
    ["a partial filter", { partialFilterExpression: { email: { $exists: true } } }, /partialFilterExpression/],
    ["a weights option", { weights: { email: 1 } }, /weights/],
  ])("email_1 with %s differs", (_label, extra, expected) => {
    const existing = { ...raw(emailSpec), ...extra } as RawIndex;
    if ("unique" in extra && extra.unique === undefined) delete existing.unique;
    expect(describeIndexMismatch(existing, emailSpec)).toMatch(expected);
  });

  it("the partial filter must match exactly", () => {
    expect(describeIndexMismatch(raw(tokenSpec, { partialFilterExpression: { "emailVerification.tokenHash": { $exists: true } } }), tokenSpec)).toMatch(/partialFilterExpression/);
    expect(describeIndexMismatch(raw(tokenSpec, { partialFilterExpression: undefined }), tokenSpec)).toMatch(/partialFilterExpression/);
  });

  it("classify: missing, exists, conflict (other name / other keys / other options)", () => {
    expect(classifyIndex([], emailSpec).state).toBe("missing");
    expect(classifyIndex([raw(emailSpec)], emailSpec).state).toBe("exists");
    expect(classifyIndex([{ ...raw(emailSpec), name: "my_email" }], emailSpec)).toMatchObject({ state: "conflict", reason: expect.stringMatching(/another name/) });
    expect(classifyIndex([{ ...raw(emailSpec), key: { phone: 1 } }], emailSpec)).toMatchObject({ state: "conflict", reason: expect.stringMatching(/other keys/) });
    expect(classifyIndex([{ ...raw(emailSpec), unique: false }], emailSpec).state).toBe("conflict");
  });

  it("conflict reasons contain names and option names only, never values", () => {
    const reason = classifyIndex([raw(tokenSpec, { partialFilterExpression: { "emailVerification.tokenHash": { $eq: "SECRET-VALUE" } } })], tokenSpec).reason;
    expect(reason).not.toContain("SECRET-VALUE");
  });
});

describe("the writer interface can only create (R-DB2)", () => {
  it("IndexWriter has no way to drop or alter an index", () => {
    const writer: IndexWriter = { createIndex: async () => undefined };
    expect(Object.keys(writer)).toEqual(["createIndex"]);
  });
});

describe.skipIf(!reachable)("db:ensure-indexes on alnajah_test", () => {
  const COLLECTIONS = ["users", "teacherProfiles", "sessions", "pendingRegistrations"];
  const db = () => mongoose.connection.db!;
  const indexDump = async () =>
    JSON.stringify(
      Object.fromEntries(
        await Promise.all(
          COLLECTIONS.map(async (name) => [name, (await db().listCollections({ name }).toArray()).length === 0 ? null : await db().collection(name).indexes()] as const),
        ),
      ),
    );

  /** Test-only reset of the four collections, in the guarded test database. */
  async function resetCollections() {
    assertTestDatabase(`mongodb://localhost/${mongoose.connection.name}`);
    for (const name of COLLECTIONS) {
      if ((await db().listCollections({ name }).toArray()).length > 0) await db().collection(name).drop();
    }
  }

  const plan = () => planIndexes(readOnlyFromConnection(mongoose.connection));
  const writer = (): IndexWriter => ({
    createIndex: async (collection, key, options) => void (await db().collection(collection).createIndex(key, options)),
  });

  beforeAll(async () => {
    await connectTestDatabase();
  });
  beforeEach(resetCollections);
  afterAll(async () => {
    await resetCollections();
    await disconnectTestDatabase();
  });

  it("the target is alnajah_test", () => {
    expect(mongoose.connection.name).toBe("alnajah_test");
  });

  it("PREVIEW on a clean database: four collections absent, every index 'missing', canExecute — and NOTHING is created", async () => {
    const before = await indexDump();
    const result = await plan();
    expect(result.database).toBe("alnajah_test");
    expect(result.counts).toEqual({ exists: 0, missing: 10, conflict: 0 });
    expect(result.canExecute).toBe(true);
    expect(result.collections.every((c) => !c.exists)).toBe(true);
    expect(await indexDump()).toBe(before);
    expect((await db().listCollections().toArray()).map((c) => c.name)).not.toEqual(expect.arrayContaining(COLLECTIONS));
    expect(formatPlan(result, "preview")).toMatch(/PREVIEW, read-only[\s\S]*Preview only: nothing was changed/);
  });

  it("AC-DB-03 creates exactly the contract's indexes on a clean database", async () => {
    const result = await executePlan(await plan(), writer());
    expect(result.failed).toBeNull();
    expect(result.created).toHaveLength(10);
    expect(result.alreadyPresent).toEqual([]);

    for (const { collection, indexes } of AUTH_INDEXES) {
      const existing = (await db().collection(collection).indexes()) as RawIndex[];
      expect(existing.map((i) => i.name).sort()).toEqual(["_id_", ...indexes.map((i) => i.name)].sort());
      for (const spec of indexes) expect(describeIndexMismatch(existing.find((i) => i.name === spec.name)!, spec), spec.name).toBeNull();
    }
    const ttl = ((await db().collection("sessions").indexes()) as RawIndex[]).find((i) => i.name === "expiresAt_1");
    expect(ttl?.expireAfterSeconds).toBe(86_400);
  });

  it("AC-DB-03 is idempotent: a second run creates nothing and changes no index", async () => {
    await executePlan(await plan(), writer());
    const afterFirst = await indexDump();
    const again = await plan();
    expect(again.counts).toEqual({ exists: 10, missing: 0, conflict: 0 });
    const result = await executePlan(again, writer());
    expect(result.created).toEqual([]);
    expect(result.alreadyPresent).toHaveLength(10);
    expect(await indexDump()).toBe(afterFirst);
    expect(formatPlan(again, "preview")).toMatch(/Nothing to do/);
  });

  it("creates only what is missing when part of the set already exists", async () => {
    const [key, options] = toSchemaIndexArgs(emailSpec);
    await db().collection("users").createIndex(key, options);
    const result = await executePlan(await plan(), writer());
    expect(result.alreadyPresent).toEqual(["users.email_1"]);
    expect(result.created).toHaveLength(9);
  });

  it("never removes an index it does not know about", async () => {
    await db().collection("users").createIndex({ nickname: 1 }, { name: "nickname_1" });
    await executePlan(await plan(), writer());
    const names = ((await db().collection("users").indexes()) as RawIndex[]).map((i) => i.name);
    expect(names).toContain("nickname_1");
    expect(names).toContain("email_1");
  });

  describe("AC-DB-02: conflicts abort without changing anything", () => {
    const seedConflict = (collection: string, key: Record<string, 1 | -1>, options: Record<string, unknown>) => db().collection(collection).createIndex(key, options);

    it.each([
      ["email_1 with other options (sparse)", () => seedConflict("users", { email: 1 }, { name: "email_1", unique: true, sparse: true }), /users\.email_1.*sparse/],
      ["email_1 with a collation", () => seedConflict("users", { email: 1 }, { name: "email_1", unique: true, collation: { locale: "en", strength: 2 } }), /users\.email_1.*collation/],
      ["the email key under another name", () => seedConflict("users", { email: 1 }, { name: "uniq_email", unique: true }), /users\.email_1.*another name/],
      ["a TTL on sessions.expiresAt with another lifetime", () => seedConflict("sessions", { expiresAt: 1 }, { name: "expiresAt_1", expireAfterSeconds: 60 }), /sessions\.expiresAt_1.*expireAfterSeconds/],
      ["a non-unique tokenHash index on sessions", () => seedConflict("sessions", { tokenHash: 1 }, { name: "tokenHash_1" }), /sessions\.tokenHash_1.*unique/],
    ])("%s", async (_label, seed, expected) => {
      await seed();
      const before = await indexDump();
      const result = await plan();
      expect(result.canExecute).toBe(false);
      expect(result.blockers.join("\n")).toMatch(expected);
      await expect(executePlan(result, writer())).rejects.toThrow(/nothing was created/);
      expect(await indexDump()).toBe(before); // byte-identical: no index created anywhere, none changed
      expect(formatPlan(result, "execute")).toMatch(/BLOCKERS \(nothing will be created\)/);
    });

    it("a unique index on another field of users (the classic null collision) blocks, and nothing is created", async () => {
      await db().collection("users").insertMany([{ legacyId: 1 }, { legacyId: 2 }]);
      await seedConflict("users", { legacyId: 1 }, { name: "legacyId_1", unique: true });
      const before = await indexDump();
      const result = await plan();
      expect(result.canExecute).toBe(false);
      await expect(executePlan(result, writer())).rejects.toThrow();
      expect(await indexDump()).toBe(before);
    });

    it("duplicate emails in users block the unique index; the data is not touched", async () => {
      await db().collection("users").insertMany([{ email: "same@example.com" }, { email: "same@example.com" }]);
      const docsBefore = JSON.stringify(await db().collection("users").find({}).sort({ _id: 1 }).toArray());
      const before = await indexDump();
      const result = await plan();
      expect(result.canExecute).toBe(false);
      expect(result.blockers.join("\n")).toMatch(/EMAIL_DUPLICATES/);
      expect(result.blockers.join("\n")).not.toContain("same@example.com"); // values never leave the database
      await expect(executePlan(result, writer())).rejects.toThrow();
      expect(await indexDump()).toBe(before);
      expect(JSON.stringify(await db().collection("users").find({}).sort({ _id: 1 }).toArray())).toBe(docsBefore);
    });

    it("a view or capped collection named like ours blocks", async () => {
      await db().createCollection("sessions", { capped: true, size: 4096 });
      const result = await plan();
      expect(result.canExecute).toBe(false);
    });
  });

  it("AC-DB-05: legacy documents are never touched, and their presence makes the plan demand the owner's review", async () => {
    await db().collection("users").insertMany([
      { _id: new mongoose.Types.ObjectId(), email: "a@example.com", legacy: true },
      { _id: new mongoose.Types.ObjectId(), email: "b@example.com", legacy: true },
    ]);
    const before = JSON.stringify(await db().collection("users").find({}).sort({ _id: 1 }).toArray());
    const planned = await plan();
    expect(planned.blockers.join("\n")).toMatch(/users inspection/); // legacy data needs the owner's review first
    expect(JSON.stringify(await db().collection("users").find({}).sort({ _id: 1 }).toArray())).toBe(before);
  });

  it("a failure part-way stops the run, reports what was created, and removes nothing", async () => {
    let calls = 0;
    const flaky: IndexWriter = {
      createIndex: async (collection, key, options) => {
        if (++calls === 3) throw new Error("simulated server error");
        await db().collection(collection).createIndex(key, options);
      },
    };
    const result = await executePlan(await plan(), flaky);
    expect(result.created).toHaveLength(2);
    expect(result.failed).toEqual({ index: "users.role_1_status_1_createdAt_-1", reason: "simulated server error" });
    const names = ((await db().collection("users").indexes()) as RawIndex[]).map((i) => i.name);
    expect(names).toEqual(expect.arrayContaining(["email_1", "emailVerification.tokenHash_1"]));
    // a later run completes the work
    const finish = await executePlan(await plan(), writer());
    expect(finish.failed).toBeNull();
    expect((await plan()).counts).toEqual({ exists: 10, missing: 0, conflict: 0 });
  });

  describe("the command (CLI)", { timeout: 60_000 }, () => {
    const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
    const script = join(BACK, "src", "maintenance", "ensure-indexes.ts");
    const NO_ENV_FILE = join(tmpdir(), "alnajah-tests-no-such-env-file");
    const run = (uri: string | undefined, args: string[] = []) =>
      spawnSync(process.execPath, [tsx, script, ...args], {
        cwd: BACK,
        env: { ...process.env, MONGODB_URI: uri, DOTENV_CONFIG_PATH: NO_ENV_FILE },
        encoding: "utf8",
        timeout: 60_000,
      });
    const TEST_URI = "mongodb://127.0.0.1:27017/alnajah_test";

    it("refuses to run without MONGODB_URI", () => {
      const result = run(undefined);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/MONGODB_URI is missing/);
    });

    it("refuses a connection string with no database name", () => {
      expect(run("mongodb://127.0.0.1:27017").status).toBe(2);
      expect(run("mongodb://127.0.0.1:27017/").status).toBe(2);
    });

    // These use a database that does not exist and an unreachable-by-design name: the command must refuse
    // BEFORE any connection is made, so they are safe to run anywhere.
    it("--execute on a database that is not '*_test' refuses without --confirm-database", () => {
      const result = run("mongodb://127.0.0.1:27017/alnajah_dev", ["--execute"]);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/Refusing to create indexes in "alnajah_dev"/);
      expect(result.stdout).toBe("");
    });

    it("--execute with a confirmation naming another database refuses", () => {
      const result = run("mongodb://127.0.0.1:27017/alnajah_dev", ["--execute", "--confirm-database", "alnajah_prod"]);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/Refusing/);
    });

    it("--execute refuses under NODE_ENV=production without --allow-production (even on a test database)", () => {
      const result = spawnSync(process.execPath, [tsx, script, "--execute"], {
        cwd: BACK,
        env: { ...process.env, MONGODB_URI: TEST_URI, DOTENV_CONFIG_PATH: NO_ENV_FILE, NODE_ENV: "production" },
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/NODE_ENV=production/);
    });

    it("PREVIEW (the default) prints the database first, reads only, and exits 0", async () => {
      const before = await indexDump();
      const result = run(TEST_URI);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout.split("\n")[0]).toContain('"alnajah_test"');
      expect(result.stdout).toContain("PREVIEW, read-only");
      expect(await indexDump()).toBe(before);
    });

    it("PREVIEW --json is valid JSON with the plan", () => {
      const result = run(TEST_URI, ["--json"]);
      expect(result.status, result.stderr).toBe(0);
      const parsed = JSON.parse(result.stdout) as { mode: string; plan: { database: string; canExecute: boolean } };
      expect(parsed).toMatchObject({ mode: "preview", plan: { database: "alnajah_test", canExecute: true } });
    });

    it("--execute on alnajah_test creates the indexes; a second run reports nothing created", async () => {
      const first = run(TEST_URI, ["--execute", "--json"]);
      expect(first.status, first.stderr).toBe(0);
      const a = JSON.parse(first.stdout) as { result: { created: string[]; failed: unknown }; after: { counts: Record<string, number> } };
      expect(a.result.created).toHaveLength(10);
      expect(a.result.failed).toBeNull();
      expect(a.after.counts).toEqual({ exists: 10, missing: 0, conflict: 0 });

      const second = run(TEST_URI, ["--execute", "--json"]);
      expect(second.status, second.stderr).toBe(0);
      expect((JSON.parse(second.stdout) as { result: { created: string[] } }).result.created).toEqual([]);
    });

    it("--execute with a blocking conflict exits 3 and changes nothing", async () => {
      await db().collection("users").createIndex({ email: 1 }, { name: "email_1", unique: true, sparse: true });
      const before = await indexDump();
      const result = run(TEST_URI, ["--execute"]);
      expect(result.status).toBe(3);
      expect(result.stderr).toMatch(/Aborted: nothing was created/);
      expect(await indexDump()).toBe(before);
    });

    it("the source contains no destructive index call (also enforced repository-wide by AC-DB-04)", async () => {
      const { readFileSync } = await import("node:fs");
      for (const file of ["ensure-indexes.ts", "index-management.ts"]) {
        expect(readFileSync(join(BACK, "src", "maintenance", file), "utf8"), file).not.toMatch(/dropIndex|dropIndexes|dropCollection|dropDatabase|\.drop\s*\(|syncIndexes|deleteMany|updateMany|insert/);
      }
    });
  });
});

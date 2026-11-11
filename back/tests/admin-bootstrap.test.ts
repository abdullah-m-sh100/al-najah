import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import express from "express";
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BootstrapRefusal, decideTarget } from "../src/maintenance/admin-target.js";
import {
  AdminBootstrapError,
  checkReadiness,
  createFirstAdmin,
  createMongoAdminBootstrapStore,
  FIRST_ADMIN_ID,
  validateIdentity,
  type AdminBootstrapStore,
} from "../src/maintenance/admin-bootstrap.js";
import { HiddenInputAborted, HiddenInputUnavailable, readHidden } from "../src/maintenance/hidden-input.js";
import { createAuthMiddleware } from "../src/modules/auth/auth.middleware.js";
import { PendingRegistration, Session, TeacherProfile, User } from "../src/modules/auth/models/index.js";
import { PASSWORD_HASH_PREFIX } from "../src/modules/auth/password-hasher.js";
import { serviceWithClock } from "./helpers/auth-fixtures.js";
import { LOGIN, LOGOUT, ME, ORIGIN, REGISTER, cookieHeader, createHarness, rawProfiles, rawUsers, realHasher, tokenOf } from "./helpers/auth-api.js";
import { clearCollections, connectTestDatabase, disconnectTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

/**
 * T-11 — the first-admin bootstrap (contract §2.8, D-15). Every write goes to `alnajah_test` (the suite refuses any
 * other database). Command-line runs get an explicit connection string and never read a developer's .env.
 */

const reachable = await isTestDatabaseReachable();
const BACK = fileURLToPath(new URL("..", import.meta.url));
const PASSWORD = "Admin-Bootstrap-77";
const input = (overrides: Record<string, unknown> = {}) => ({ email: "Owner@Example.com ", fullName: "مدير المنصة الأول", password: PASSWORD, confirmPassword: PASSWORD, ...overrides });
const deps = { getPasswordHasher: realHasher };
const store = () => createMongoAdminBootstrapStore(mongoose.connection);
const rawAdmins = () => mongoose.connection.collection("users").find({ role: "admin" }).toArray();
const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "OK";
  } catch (error) {
    return error instanceof AdminBootstrapError ? error.code : `UNEXPECTED ${String(error)}`;
  }
};

describe.skipIf(!reachable)("T-11 first-admin bootstrap on alnajah_test", () => {
  beforeAll(async () => {
    await connectTestDatabase();
    await Promise.all([User.init(), TeacherProfile.init(), Session.init(), PendingRegistration.init()]);
  });
  beforeEach(async () => {
    await clearCollections();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await clearCollections();
    await disconnectTestDatabase();
  });

  describe("creation", () => {
    it("creates exactly the contract's admin: role admin, approved, verified, schemaVersion 1, Argon2id hash, no phone, no teacher profile", async () => {
      const before = Date.now();
      const created = await createFirstAdmin(store(), input(), deps);
      expect(created).toEqual({ id: FIRST_ADMIN_ID.toString(), email: "owner@example.com" });

      const [doc] = await rawAdmins();
      expect(doc).toMatchObject({ _id: FIRST_ADMIN_ID, email: "owner@example.com", fullName: "مدير المنصة الأول", role: "admin", status: "approved", phone: null, statusReason: null, schemaVersion: 1 });
      expect(String(doc?.passwordHash)).toMatch(new RegExp(`^${PASSWORD_HASH_PREFIX.replace(/[$]/g, "\\$")}`));
      expect(String(doc?.passwordHash)).not.toContain(PASSWORD);
      expect((doc?.emailVerifiedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
      expect((doc?.passwordChangedAt as Date).getTime()).toBe((doc?.emailVerifiedAt as Date).getTime());
      expect(await rawProfiles()).toHaveLength(0);
      expect(await rawUsers()).toHaveLength(1);
      expect(JSON.stringify(created)).not.toContain(PASSWORD);
    });

    it("the stored hash verifies with the application's hasher", async () => {
      await createFirstAdmin(store(), input(), deps);
      const doc = await User.findById(FIRST_ADMIN_ID).select("+passwordHash");
      expect(await (await realHasher()).verify(doc?.passwordHash as string, PASSWORD)).toBe(true);
    });

    it("dry-run readiness only reads: ready on an empty database, nothing written", async () => {
      const readiness = await checkReadiness(store(), "owner@example.com");
      expect(readiness).toMatchObject({ ready: true, problems: [], admins: 0, database: "alnajah_test" });
      expect(await rawUsers()).toHaveLength(0);
    });
  });

  describe("refusals change nothing", () => {
    it.each([
      ["an invalid email", { email: "not-an-email" }, "email"],
      ["a one-word name", { fullName: "مدير" }, "fullName"],
      ["a password without a digit", { password: "OnlyLettersHere", confirmPassword: "OnlyLettersHere" }, "password"],
      ["a short password", { password: "Ab1", confirmPassword: "Ab1" }, "password"],
      ["a password over 128 characters", { password: `A1${"x".repeat(130)}`, confirmPassword: `A1${"x".repeat(130)}` }, "password"],
      ["a password equal to the email's local part", { email: "boss123@example.com", password: "boss123", confirmPassword: "boss123" }, "password"],
      ["a password equal to the local part (8+ chars)", { email: "chief2026x@example.com", password: "Chief2026X", confirmPassword: "Chief2026X" }, "password"],
    ])("%s → INVALID_INPUT naming the field, never the value; no hashing, no write", async (_label, overrides, field) => {
      const hashSpy = vi.fn();
      const spyDeps = { getPasswordHasher: async () => ({ ...(await realHasher()), hash: async (p: string) => (hashSpy(), (await realHasher()).hash(p)) }) };
      let error: AdminBootstrapError | null = null;
      try {
        await createFirstAdmin(store(), input(overrides), spyDeps);
      } catch (e) {
        error = e as AdminBootstrapError;
      }
      expect(error?.code).toBe("INVALID_INPUT");
      expect(error?.issues.some((i) => i.field === field)).toBe(true);
      expect(JSON.stringify(error?.issues) + error?.message).not.toContain(String((overrides as { password?: string }).password ?? "§"));
      expect(hashSpy).not.toHaveBeenCalled();
      expect(await rawUsers()).toHaveLength(0);
    });

    it("password confirmation mismatch → PASSWORD_MISMATCH, nothing written", async () => {
      expect(await codeOf(createFirstAdmin(store(), input({ confirmPassword: "Different-Pass-1" }), deps))).toBe("PASSWORD_MISMATCH");
      expect(await codeOf(createFirstAdmin(store(), input({ confirmPassword: undefined }), deps))).toBe("PASSWORD_MISMATCH");
      expect(await rawUsers()).toHaveLength(0);
    });

    it("the email of an existing user (any role, any letter case, legacy included) → EMAIL_ALREADY_REGISTERED, that user is byte-identical", async () => {
      await mongoose.connection.collection("users").insertOne({ email: "OWNER@example.com", fullName: "legacy", role: "teacher" }); // legacy, no marker
      const before = JSON.stringify(await rawUsers());
      expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("EMAIL_ALREADY_REGISTERED");
      expect(JSON.stringify(await rawUsers())).toBe(before);
      expect(await rawAdmins()).toHaveLength(0);
    });

    it("an existing admin (fixture, random id) → ADMIN_ALREADY_EXISTS; so does a legacy admin without a marker", async () => {
      await mongoose.connection.collection("users").insertOne({ _id: new Types.ObjectId(), email: "first@example.com", fullName: "x y", role: "admin", status: "approved", schemaVersion: 1 });
      expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("ADMIN_ALREADY_EXISTS");
      await clearCollections();
      await mongoose.connection.collection("users").insertOne({ email: "legacy-admin@example.com", role: "admin" });
      expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("ADMIN_ALREADY_EXISTS");
      expect(await rawAdmins()).toHaveLength(1);
    });

    it("running it again → ADMIN_ALREADY_EXISTS; still exactly one admin, unchanged", async () => {
      await createFirstAdmin(store(), input(), deps);
      const first = JSON.stringify(await rawAdmins());
      expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("ADMIN_ALREADY_EXISTS");
      expect(await codeOf(createFirstAdmin(store(), input({ email: "second@example.com" }), deps))).toBe("ADMIN_ALREADY_EXISTS");
      expect(JSON.stringify(await rawAdmins())).toBe(first);
    });

    it("missing required indexes (users.email_1 dropped in alnajah_test) → INDEXES_NOT_READY, nothing written", async () => {
      const users = mongoose.connection.collection("users");
      await users.dropIndex("email_1");
      try {
        const readiness = await checkReadiness(store(), "owner@example.com");
        expect(readiness.indexProblems.missing).toContain("users.email_1");
        expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("INDEXES_NOT_READY");
        expect(await rawUsers()).toHaveLength(0);
      } finally {
        await users.createIndex({ email: 1 }, { name: "email_1", unique: true });
      }
    });

    it("a database failure while reading → DATABASE_ERROR, no hashing, nothing written", async () => {
      const broken: AdminBootstrapStore = { ...store(), countAdmins: async () => { throw new Error("connection reset mongodb://u:TOPSECRET@h/db"); } };
      let error: AdminBootstrapError | null = null;
      try {
        await createFirstAdmin(broken, input(), deps);
      } catch (e) {
        error = e as AdminBootstrapError;
      }
      expect(error?.code).toBe("DATABASE_ERROR");
      expect(error?.message).not.toContain("TOPSECRET");
      expect(await rawUsers()).toHaveLength(0);
    });
  });

  describe("partial failure and retry", () => {
    it("the hasher fails → nothing written; a retry succeeds", async () => {
      const failing = { getPasswordHasher: async () => { throw new Error("native module missing"); } };
      expect(await codeOf(createFirstAdmin(store(), input(), failing))).toBe("DATABASE_ERROR");
      expect(await rawUsers()).toHaveLength(0);
      expect(await codeOf(createFirstAdmin(store(), input(), deps))).toBe("OK");
    });

    it("the insert fails (not a duplicate) → nothing written; a retry succeeds; no admin is ever deleted to retry", async () => {
      const real = store();
      const flaky: AdminBootstrapStore = { ...real, insertAdmin: async () => { throw new Error("write concern timeout"); } };
      expect(await codeOf(createFirstAdmin(flaky, input(), deps))).toBe("DATABASE_ERROR");
      expect(await rawUsers()).toHaveLength(0);
      expect(await codeOf(createFirstAdmin(real, input(), deps))).toBe("OK");
      const source = readFileSync(join(BACK, "src", "maintenance", "admin-bootstrap.ts"), "utf8");
      expect(source).not.toMatch(/deleteOne|deleteMany|findOneAndDelete|updateOne|updateMany|replaceOne|findOneAndUpdate/);
    });
  });

  describe("concurrency: two first admins can never exist", () => {
    it("12 concurrent bootstraps with DIFFERENT emails → exactly one succeeds, 11 ADMIN_ALREADY_EXISTS", async () => {
      const results = await Promise.all(Array.from({ length: 12 }, (_v, i) => codeOf(createFirstAdmin(store(), input({ email: `admin${i}@example.com` }), deps))));
      expect(results.filter((r) => r === "OK")).toHaveLength(1);
      expect(results.filter((r) => r === "ADMIN_ALREADY_EXISTS")).toHaveLength(11);
      expect(await rawAdmins()).toHaveLength(1);
    });

    it("the guarantee does not depend on the pre-checks: with the checks blinded, the reserved _id still lets only one insert win", async () => {
      const real = store();
      const blind: AdminBootstrapStore = { ...real, countAdmins: async () => 0, firstAdminSlotTaken: async () => false };
      const results = await Promise.all(Array.from({ length: 8 }, (_v, i) => codeOf(createFirstAdmin(blind, input({ email: `race${i}@example.com` }), deps))));
      expect(results.filter((r) => r === "OK")).toHaveLength(1);
      expect(results.filter((r) => r === "ADMIN_ALREADY_EXISTS")).toHaveLength(7);
      expect(await rawAdmins()).toHaveLength(1);
    });

    it("a race on the SAME email reports the email (unique index) or the admin slot, never creates two", async () => {
      const real = store();
      const blind: AdminBootstrapStore = { ...real, countAdmins: async () => 0, firstAdminSlotTaken: async () => false, emailTaken: async () => false };
      const results = await Promise.all(Array.from({ length: 5 }, () => codeOf(createFirstAdmin(blind, input(), deps))));
      expect(results.filter((r) => r === "OK")).toHaveLength(1);
      expect(await rawAdmins()).toHaveLength(1);
    });
  });

  describe("the admin uses the existing authentication unchanged", () => {
    it("login → safe AuthUser (no teacherProfile, no secret) + HttpOnly cookie → /auth/me → logout → /auth/me 401", async () => {
      await createFirstAdmin(store(), input(), deps);
      const h = await createHarness();
      const login = await h.post(LOGIN, { email: "owner@example.com", password: PASSWORD });
      expect(login.status).toBe(200);
      expect(login.body.data.user).toMatchObject({ id: FIRST_ADMIN_ID.toString(), role: "admin", status: "approved", emailVerified: true, phone: null });
      expect(login.body.data.user.teacherProfile ?? null).toBeNull();
      const text = JSON.stringify(login.body);
      for (const secret of ["passwordHash", "argon2", "schemaVersion", "tokenHash", "statusReason", "passwordChangedAt", PASSWORD]) expect(text).not.toContain(secret);
      const cookie = String(login.headers["set-cookie"]);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      const token = tokenOf(login) as string;

      const me = await h.get(ME, { Cookie: cookieHeader(token), Origin: ORIGIN });
      expect(me.status).toBe(200);
      expect(me.body.data.user.role).toBe("admin");
      expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|argon2/);

      expect((await h.post(LOGOUT, {}).set("Cookie", cookieHeader(token))).status).toBe(200);
      expect((await h.get(ME, { Cookie: cookieHeader(token), Origin: ORIGIN })).status).toBe(401);
    });

    it("a wrong password for the admin is the same generic 401 as for anyone", async () => {
      await createFirstAdmin(store(), input(), deps);
      const h = await createHarness();
      const wrong = await h.post(LOGIN, { email: "owner@example.com", password: "Wrong-Pass-123" });
      const unknown = await h.post(LOGIN, { email: "nobody@example.com", password: "Wrong-Pass-123" });
      expect(wrong.status).toBe(401);
      expect(wrong.body).toEqual(unknown.body);
    });

    it("roles: the admin passes requireRole('admin') and is FORBIDDEN on teacher-only and student-only routes", async () => {
      await createFirstAdmin(store(), input(), deps);
      const h = await createHarness();
      const token = tokenOf(await h.post(LOGIN, { email: "owner@example.com", password: PASSWORD })) as string;
      const auth = createAuthMiddleware(serviceWithClock({ now: h.clock.now }));
      const app = express();
      app.get("/admin-only", auth.requireAuth, auth.requireRole("admin"), auth.requireApproved, (_req, res) => void res.json({ ok: true }));
      app.get("/teacher-only", auth.requireAuth, auth.requireRole("teacher"), auth.requireApproved, (_req, res) => void res.json({ ok: true }));
      app.get("/student-only", auth.requireAuth, auth.requireRole("student"), (_req, res) => void res.json({ ok: true }));
      const as = (path: string) => request(app).get(path).set("Cookie", cookieHeader(token)).set("Origin", ORIGIN);
      expect((await as("/admin-only")).status).toBe(200);
      const teacher = await as("/teacher-only");
      expect(teacher.status).toBe(403);
      expect(teacher.body.error.code).toBe("FORBIDDEN");
      expect((await as("/student-only")).status).toBe(403);
    });

    it("a session of an earlier holder of the reserved id cannot be replayed after a later bootstrap (passwordChangedAt)", async () => {
      await createFirstAdmin(store(), input(), { ...deps, now: () => new Date("2030-01-01T00:00:00Z") });
      const h = await createHarness(); // sessions at 2031 (the harness clock)
      const token = tokenOf(await h.post(LOGIN, { email: "owner@example.com", password: PASSWORD })) as string;
      expect((await h.get(ME, { Cookie: cookieHeader(token), Origin: ORIGIN })).status).toBe(200);
      // An operator removes that account by hand (test database), then bootstraps again later.
      await mongoose.connection.collection("users").deleteOne({ _id: FIRST_ADMIN_ID });
      await createFirstAdmin(store(), input({ email: "new-owner@example.com" }), { ...deps, now: () => new Date("2032-01-01T00:00:00Z") });
      h.clock.set(new Date("2032-06-01T00:00:00Z"));
      const replay = await h.get(ME, { Cookie: cookieHeader(token), Origin: ORIGIN });
      expect(replay.status).toBe(401);
    });

    it("the public registration still rejects role and status injection (AC-REG-08)", async () => {
      const h = await createHarness();
      for (const extra of [{ role: "admin" }, { status: "approved" }]) {
        const res = await h.post(REGISTER, { email: "sneaky@example.com", ...extra });
        expect(res.status).toBe(400);
        expect(JSON.stringify(res.body.error.details)).toContain("unrecognized_key");
      }
      expect(await rawAdmins()).toHaveLength(0);
    });
  });
});

describe("no admin is ever created by the application itself", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : [];
    });

  it("only the maintenance command references the bootstrap; the server, the app and the routes do not", () => {
    const users = files(join(BACK, "src"))
      .filter((path) => /admin-bootstrap|FIRST_ADMIN_ID|createFirstAdmin/.test(readFileSync(path, "utf8")))
      .map((path) => path.replace(/\\/g, "/").split("/src/")[1])
      .sort();
    expect(users).toEqual(["maintenance/admin-bootstrap.ts", "maintenance/admin-create.ts"]);
  });

  it("no non-maintenance source writes role 'admin' (no public or start-up path creates an admin)", () => {
    const offenders = files(join(BACK, "src"))
      .filter((path) => !/[\\/]maintenance[\\/]/.test(path))
      .filter((path) => /role:\s*["']admin["']/.test(readFileSync(path, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("the new schemas are strict: role and status cannot be supplied to the bootstrap input either", () => {
    expect(() => validateIdentity({ email: "a@example.com", fullName: "اسم كامل", role: "teacher" } as never)).toThrow(AdminBootstrapError);
  });
});

describe("hidden password input (simulated terminal)", () => {
  class FakeTty extends EventEmitter {
    isTTY = true;
    raw: boolean[] = [];
    paused = false;
    setRawMode(mode: boolean) {
      this.raw.push(mode);
      return this;
    }
    resume() {
      this.paused = false;
      return this;
    }
    pause() {
      this.paused = true;
      return this;
    }
    setEncoding() {
      return this;
    }
  }
  const sink = () => {
    const written: string[] = [];
    return { written, write: (text: string) => void written.push(text) };
  };

  it("returns what was typed, echoes NOTHING of it (no characters, no mask), and restores the terminal", async () => {
    const tty = new FakeTty();
    const out = sink();
    const reading = readHidden("Password: ", tty, out);
    tty.emit("data", "Sec");
    tty.emit("data", "ret-9X");
    tty.emit("data", "\r");
    expect(await reading).toBe("Secret-9X");
    expect(out.written.join("")).toBe("Password: \n");
    expect(tty.raw).toEqual([true, false]);
    expect(tty.paused).toBe(true);
  });

  it("handles Backspace, ignores escape and control characters, keeps Arabic letters", async () => {
    const tty = new FakeTty();
    const reading = readHidden("p: ", tty, sink());
    tty.emit("data", "كلمةx\u007f1\u001b\u0001\n");
    expect(await reading).toBe("كلمة1");
  });

  it("Ctrl+C aborts without returning the partial secret and restores the terminal", async () => {
    const tty = new FakeTty();
    const reading = readHidden("p: ", tty, sink());
    tty.emit("data", "half\u0003");
    await expect(reading).rejects.toBeInstanceOf(HiddenInputAborted);
    expect(tty.raw.at(-1)).toBe(false);
  });

  it("refuses a non-terminal input (a pipe could carry the secret into a log)", async () => {
    const pipe = new FakeTty();
    pipe.isTTY = false;
    await expect(readHidden("p: ", pipe, sink())).rejects.toBeInstanceOf(HiddenInputUnavailable);
  });

  it("refuses a terminal that cannot switch to raw mode", async () => {
    const tty = new FakeTty();
    tty.setRawMode = () => {
      throw new Error("not supported");
    };
    await expect(readHidden("p: ", tty, sink())).rejects.toBeInstanceOf(HiddenInputUnavailable);
  });
});

describe("target guard", () => {
  const base = { confirmDatabase: null, allowProduction: false, nodeEnv: "development" as string | undefined };

  it("a dry run is allowed on any valid database name", () => {
    expect(decideTarget({ ...base, databaseName: "alnajah_dev", execute: false }).databaseName).toBe("alnajah_dev");
  });

  it("an execution on *_test needs no confirmation and may take the password from the one-time variables", () => {
    expect(decideTarget({ ...base, databaseName: "alnajah_test", execute: true })).toEqual({ databaseName: "alnajah_test", needsTypedConfirmation: false, allowEnvPassword: true });
  });

  it("an execution elsewhere needs the exact --confirm-database AND a typed confirmation, and never the env password", () => {
    expect(() => decideTarget({ ...base, databaseName: "alnajah_dev", execute: true })).toThrow(BootstrapRefusal);
    expect(() => decideTarget({ ...base, databaseName: "alnajah_dev", execute: true, confirmDatabase: "ALNAJAH_DEV" })).toThrow(BootstrapRefusal);
    expect(decideTarget({ ...base, databaseName: "alnajah_dev", execute: true, confirmDatabase: "alnajah_dev" })).toEqual({ databaseName: "alnajah_dev", needsTypedConfirmation: true, allowEnvPassword: false });
  });

  it("production needs --allow-production (contract §2.8) and then still a typed confirmation", () => {
    expect(() => decideTarget({ ...base, nodeEnv: "production", databaseName: "alnajah_test", execute: true })).toThrow(/allow-production/);
    expect(decideTarget({ ...base, nodeEnv: "production", allowProduction: true, databaseName: "alnajah_test", execute: true })).toMatchObject({ needsTypedConfirmation: true, allowEnvPassword: false });
  });

  it.each([null, "", "bad name", "a/b"])("an invalid database name (%s) is refused", (databaseName) => {
    expect(() => decideTarget({ ...base, databaseName, execute: false })).toThrow(BootstrapRefusal);
  });
});

describe("the command line", () => {
  const entry = join(BACK, "src", "maintenance", "admin-create.ts");
  const childEnv = (env: Record<string, string>) => ({
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    DOTENV_CONFIG_PATH: "__no_such_env_file__",
    NODE_ENV: "development",
    FRONTEND_URL: "http://localhost:3000",
    ...env,
  });
  const cli = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", entry, ...args], { encoding: "utf8", timeout: 60_000, env: childEnv(env), cwd: BACK });
  const ID = ["--email", "owner@example.com", "--full-name", "مدير المنصة الأول"];
  const DEV_CLOSED = "mongodb://127.0.0.1:1/alnajah_dev";
  const TEST_CLOSED = "mongodb://127.0.0.1:1/alnajah_test";

  it("a password given as an argument is refused before anything else", () => {
    const result = cli([...ID, "--execute", "--password", "Leak-Me-123"], { MONGODB_URI: TEST_CLOSED });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("never accepted as an argument");
    expect(result.stdout + result.stderr).not.toContain("Leak-Me-123");
  }, 30_000);

  it("--execute on alnajah_dev without confirmation is refused BEFORE connecting (exit 2)", () => {
    const result = cli([...ID, "--execute"], { MONGODB_URI: DEV_CLOSED });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Refusing to write to "alnajah_dev"');
    expect(result.stderr).not.toContain("Could not connect");
  }, 30_000);

  it("a confirmation flag alone is not enough: without a terminal to type the name, nothing is written (exit 2)", () => {
    // The port is closed on purpose; the refusal must come from the missing typed confirmation or before.
    const result = cli([...ID, "--execute", "--confirm-database", "alnajah_dev"], { MONGODB_URI: DEV_CLOSED, ADMIN_BOOTSTRAP_PASSWORD: "Admin-Bootstrap-77", ADMIN_BOOTSTRAP_PASSWORD_CONFIRM: "Admin-Bootstrap-77" });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/accepted on a "\*_test" database only/);
    expect(result.stdout + result.stderr).not.toContain("Admin-Bootstrap-77");
  }, 30_000);

  it("--confirm-database with no terminal to type the name → exit 2 before connecting (a flag is not an approval)", () => {
    const result = cli([...ID, "--execute", "--confirm-database", "alnajah_dev"], { MONGODB_URI: DEV_CLOSED });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("must be typed at an interactive terminal");
    expect(result.stderr).not.toContain("Could not connect");
  }, 30_000);

  it("production without --allow-production is refused (exit 2)", () => {
    const result = cli([...ID, "--execute"], { MONGODB_URI: TEST_CLOSED, NODE_ENV: "production" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("--allow-production");
  }, 30_000);

  it.each([[["--execute"]], [["--email", "a@b.co"]], [[...ID, "--bogus"]], [[...ID, "stray"]]])("bad arguments %j → exit 2", (args) => {
    expect(cli(args, { MONGODB_URI: TEST_CLOSED }).status).toBe(2);
  }, 30_000);

  it("an unreachable server → exit 1, and the connection-string credentials are never printed", () => {
    const result = cli(ID, { MONGODB_URI: "mongodb://root:TOPSECRET-PW@127.0.0.1:1/alnajah_test?serverSelectionTimeoutMS=500" });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain("TOPSECRET-PW");
  }, 30_000);

  describe.skipIf(!reachable)("against alnajah_test", () => {
    beforeAll(async () => {
      await connectTestDatabase();
      await User.init();
    });
    beforeEach(async () => {
      await clearCollections();
    });
    afterAll(async () => {
      await clearCollections();
      await disconnectTestDatabase();
    });
    const TEST = () => process.env.MONGODB_URI as string;
    const lastJson = (stdout: string) => JSON.parse(stdout.trim().split(/\r?\n/).filter((l) => l.startsWith("{")).at(-1) as string);

    it("the default dry run writes nothing and reports readiness (exit 0)", async () => {
      const result = cli(ID, { MONGODB_URI: TEST() });
      expect(result.status).toBe(0);
      expect(lastJson(result.stdout)).toMatchObject({ mode: "dry-run", database: "alnajah_test", ready: true });
      expect(await rawUsers()).toHaveLength(0);
    }, 60_000);

    it("--execute with the one-time variables creates the admin, prints only id and email, and never the password", async () => {
      const result = cli([...ID, "--execute"], { MONGODB_URI: TEST(), ADMIN_BOOTSTRAP_PASSWORD: PASSWORD, ADMIN_BOOTSTRAP_PASSWORD_CONFIRM: PASSWORD });
      expect(result.status).toBe(0);
      expect(lastJson(result.stdout)).toEqual({ created: true, id: FIRST_ADMIN_ID.toString(), email: "owner@example.com" });
      expect(result.stdout + result.stderr).not.toContain(PASSWORD);
      expect(await rawAdmins()).toHaveLength(1);
      // then the dry run reports it is no longer ready, and a second execution is refused
      expect(cli(ID, { MONGODB_URI: TEST() }).status).toBe(3);
      expect(cli([...ID, "--execute"], { MONGODB_URI: TEST(), ADMIN_BOOTSTRAP_PASSWORD: PASSWORD, ADMIN_BOOTSTRAP_PASSWORD_CONFIRM: PASSWORD }).status).toBe(2);
      expect(await rawAdmins()).toHaveLength(1);
    }, 120_000);

    it("a confirmation mismatch → exit 2, nothing written", async () => {
      const result = cli([...ID, "--execute"], { MONGODB_URI: TEST(), ADMIN_BOOTSTRAP_PASSWORD: PASSWORD, ADMIN_BOOTSTRAP_PASSWORD_CONFIRM: "Other-Pass-999" });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("PASSWORD_MISMATCH");
      expect(await rawUsers()).toHaveLength(0);
    }, 60_000);

    it("without the variables and without a terminal, no password can be read → exit 2, nothing written", async () => {
      const result = cli([...ID, "--execute"], { MONGODB_URI: TEST() });
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/interactive terminal/);
      expect(await rawUsers()).toHaveLength(0);
    }, 60_000);

    it("4 separate PROCESSES started at once with different emails → exactly one admin", async () => {
      const run = (i: number) =>
        new Promise<number | null>((resolve) => {
          const child = spawn(process.execPath, ["--import", "tsx", entry, "--email", `proc${i}@example.com`, "--full-name", "مدير متزامن", "--execute"], {
            env: childEnv({ MONGODB_URI: TEST(), ADMIN_BOOTSTRAP_PASSWORD: PASSWORD, ADMIN_BOOTSTRAP_PASSWORD_CONFIRM: PASSWORD }),
            cwd: BACK,
            stdio: "ignore",
          });
          child.on("exit", (code) => resolve(code));
        });
      const codes = await Promise.all([0, 1, 2, 3].map(run));
      expect(codes.filter((c) => c === 0)).toHaveLength(1);
      expect(codes.filter((c) => c === 2)).toHaveLength(3);
      expect(await rawAdmins()).toHaveLength(1);
    }, 120_000);
  });
});

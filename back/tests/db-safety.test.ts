import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { isTestDatabaseReachable } from "./helpers/test-db.js";

const BACK = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(BACK, "..");

const SKIP_DIRS = new Set(["node_modules", "dist", ".next", ".git", "coverage"]);

// Evaluated once, at module level; the tests that need a database skip (visibly) when none answers.
const databaseReachable = await isTestDatabaseReachable();

// Every scanned file is read ONCE, here at module load (the collection phase, which has no per-test timeout), and the tests below
// only run their patterns over the text held in memory. Reading ~350 files inside a test made it hostage to the operating
// system's file cache: a cold first read measured 3.7 s (and 9 s once in a full run) against ~35 ms warm, past the 5 s test timeout,
// while the patterns themselves take ~2 ms. The files scanned and every pattern are unchanged.
const fileTexts = new Map<string, string>();
function textOf(file: string): string {
  let text = fileTexts.get(file);
  if (text === undefined) {
    text = readFileSync(file, "utf8");
    fileTexts.set(file, text);
  }
  return text;
}
function preload(files: readonly string[]): void {
  for (const file of files) textOf(file);
}

function filesUnder(root: string, accept: (file: string) => boolean): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (accept(full)) found.push(full);
    }
  };
  statSync(root).isDirectory() ? walk(root) : found.push(root);
  return found;
}

describe("AC-DB-04: application code never calls a destructive database operation (rule R-DB2)", () => {
  // Matched against non-test source only. Test code may reset its own `*_test` database.
  const FORBIDDEN: Array<[string, RegExp]> = [
    ["syncIndexes", /syncIndexes/],
    ["dropIndex / dropIndexes", /dropIndex(es)?\b/],
    ["dropCollection", /dropCollection/],
    ["dropDatabase", /dropDatabase/],
    [".drop(", /\.drop\s*\(/],
    ["deleteMany({}) with an empty filter", /deleteMany\(\s*\{\s*\}\s*[,)]/],
    ["Mongoose autoIndex enabled", /autoIndex:\s*true/],
  ];
  const sources = filesUnder(join(BACK, "src"), (f) => f.endsWith(".ts"));
  preload(sources);

  it("scans the source tree (and finds something to scan)", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it.each(FORBIDDEN)("src/ contains no %s", (_label, pattern) => {
    const offenders = sources
      .filter((file) => pattern.test(textOf(file)))
      .map((file) => relative(BACK, file));
    expect(offenders).toEqual([]);
  });
});

describe("AC-DB-07: identifiers contain no invisible or bidirectional-control characters (rule R-DB6)", () => {
  // Zero-width space/joiners, bidi marks and overrides/isolates, word joiner, BOM, soft hyphen, Arabic letter mark.
  const INVISIBLE = "\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\uFEFF\\u00AD\\u061C";
  const NEXT_TO_NAME = new RegExp(`alnajah_[A-Za-z0-9_]*[${INVISIBLE}]|[${INVISIBLE}]alnajah_`);

  const files = [
    ...filesUnder(join(BACK, "src"), () => true),
    ...filesUnder(join(BACK, "tests"), () => true),
    ...filesUnder(join(BACK, "docs"), () => true),
    ...filesUnder(join(BACK, "README.md"), () => true),
    ...filesUnder(join(BACK, ".env.example"), () => true),
    ...filesUnder(join(BACK, "vitest.config.ts"), () => true),
    ...filesUnder(join(REPO, "front", "src"), () => true),
    ...filesUnder(join(REPO, "front", ".env.example"), () => true),
  ];
  preload(files);

  it("scans back/ and front/src", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("no alnajah_* name has an invisible character inside or next to it", () => {
    const offenders = files
      .filter((file) => NEXT_TO_NAME.test(textOf(file)))
      .map((file) => relative(REPO, file));
    expect(offenders).toEqual([]);
  });

  it("every database name used by the project is plain ASCII", () => {
    const names = new Set<string>();
    for (const file of files) {
      for (const match of textOf(file).matchAll(/alnajah_[^\s"'`/?,;:)\]}<>]*/g)) names.add(match[0]);
    }
    expect(names.size).toBeGreaterThan(0);
    for (const name of names) expect(name, JSON.stringify(name)).toMatch(/^[\x21-\x7E]+$/);
  });
});

describe("the db:inspect-users command (task T-5a)", () => {
  const tsx = join(BACK, "node_modules", "tsx", "dist", "cli.mjs");
  const script = join(BACK, "src", "maintenance", "inspect-users.ts");
  // The command reads `.env` by default. Tests must never let a developer's real `.env` decide which database
  // is contacted (rule R-DB5), so they point dotenv at a file that does not exist.
  const NO_ENV_FILE = join(tmpdir(), "alnajah-tests-no-such-env-file");
  const run = (env: Record<string, string | undefined>, args: string[] = []) =>
    spawnSync(process.execPath, [tsx, script, ...args], {
      cwd: BACK,
      env: { ...process.env, MONGODB_URI: undefined, DOTENV_CONFIG_PATH: NO_ENV_FILE, ...env },
      encoding: "utf8",
      timeout: 60_000,
    });

  it("the test harness itself cannot see a real .env file", () => {
    expect(existsSync(NO_ENV_FILE)).toBe(false);
  });

  it("refuses to run without MONGODB_URI (and a developer's .env is not consulted)", () => {
    const result = run({ MONGODB_URI: undefined });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("MONGODB_URI is missing");
  });

  it("refuses a connection string with no database name instead of guessing one", () => {
    const result = run({ MONGODB_URI: "mongodb://admin:TOPSECRET-PW@127.0.0.1:27017" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("names no database");
    expect(result.stderr + result.stdout).not.toContain("TOPSECRET-PW");
  }, 60_000);

  it("a connection failure reports a redacted URI and no credentials", () => {
    const result = run({ MONGODB_URI: "mongodb://admin:TOPSECRET-PW@127.0.0.1:1/alnajah_test" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Could not connect to MongoDB (mongodb://***:***@127.0.0.1:1/alnajah_test)");
    expect(result.stderr + result.stdout).not.toContain("TOPSECRET-PW");
  }, 60_000);

  it.skipIf(!databaseReachable)("prints the database it inspected first, exits 0 and prints no credentials", () => {
    const uri = process.env.MONGODB_URI as string;
    const result = run({ MONGODB_URI: uri });

    expect(result.status).toBe(0);
    expect(result.stdout.split("\n")[0]).toMatch(/^Inspection of alnajah_test\.users \(read-only\)$/);
    expect(result.stdout).toContain("VERDICT:");
    expect(result.stdout + result.stderr).not.toMatch(/mongodb:\/\/[^*\s]*:[^*\s]*@/);
  }, 60_000);

  it.skipIf(!databaseReachable)("--json prints a parseable report", () => {
    const result = run({ MONGODB_URI: process.env.MONGODB_URI as string }, ["--json"]);

    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.database).toBe("alnajah_test");
    expect(["READY", "REVIEW_REQUIRED", "BLOCKED"]).toContain(report.verdict);
  }, 60_000);
});

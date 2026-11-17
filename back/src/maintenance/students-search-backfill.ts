import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";

/**
 * `npm run students:search-backfill` - indexes the NAME of every student registered before Sprint 4.5 so the Admin Student
 * directory can search by name (contract 03 section 7, reconciliation I12). Details and guarantees: the module it wraps,
 * `modules/admin/student-search-backfill.ts`.
 *
 *   npm run students:search-backfill                                  DRY RUN (default): reads, reports, changes nothing
 *   npm run students:search-backfill -- --execute                     test databases only ("*_test")
 *   npm run students:search-backfill -- --execute --confirm-database <name>   any other database (owner approval first)
 *   --max <n>   students per run (default 500, at most 100000); --json
 *
 * Refused with NODE_ENV=production. It prints the database name and COUNTS only - never a name, an email or an id.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const asJson = args.includes("--json");
const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};
const option = (name: string): string | null => {
  const at = args.indexOf(name);
  const next = at >= 0 ? args[at + 1] : undefined;
  return next !== undefined && !next.startsWith("--") ? next : null;
};

const uri = process.env.MONGODB_URI?.trim();
if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) fail("MONGODB_URI is missing or invalid.");
const databaseName = databaseNameFromUri(uri as string);
if (!databaseName || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(databaseName)) fail(`The connection string names no valid database (${redactMongoUri(uri as string)}).`);
if (execute) {
  if (process.env.NODE_ENV === "production") fail("Refusing to backfill while NODE_ENV=production.");
  if (!(databaseName as string).endsWith("_test") && option("--confirm-database") !== databaseName) {
    fail(`Refusing to change "${databaseName}": not a "*_test" database. Re-run with --confirm-database ${databaseName} after the owner approved it.`);
  }
}
const maxRaw = option("--max");
const max = maxRaw !== null ? Number(maxRaw) : undefined;
if (maxRaw !== null && (!Number.isInteger(max) || (max as number) < 1 || (max as number) > 100_000)) fail("--max must be a whole number between 1 and 100000.");

const { runSearchBackfill } = await import("../modules/admin/student-search-backfill.js");

await mongoose.connect(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false });
try {
  if (mongoose.connection.name !== databaseName) throw new Error("connected to an unexpected database");
  const report = await runSearchBackfill({ execute, ...(max !== undefined ? { maxActions: max } : {}) });
  if (asJson) console.log(JSON.stringify({ database: databaseName, ...report }, null, 2));
  else {
    console.log(`Student search backfill for database "${databaseName}" (${report.mode})`);
    console.log(`  students:                          ${report.studentsTotal}`);
    console.log(`  without current search tokens:     ${report.studentsWithoutSearchTokens}`);
    console.log(`  examined in this run:              ${report.examined}`);
    console.log(`  names with no searchable word:     ${report.unsearchableNames}`);
    console.log(`  updated:                           ${report.updated}${execute ? "" : " (execute only)"}`);
    if (execute) console.log(`  skipped (changed meanwhile):       ${report.skippedConcurrently}`);
    console.log(`  still without tokens afterwards:   ${report.remaining}`);
    if (report.truncated) console.log("  (stopped at --max; run again to continue)");
    if (!execute) console.log("Dry run: nothing was changed.");
    else if (report.remaining === 0) console.log("Complete: studentsWithoutSearchTokens = 0.");
  }
} catch (error) {
  console.error(`Student search backfill failed: ${error instanceof Error ? error.name : "unknown error"}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

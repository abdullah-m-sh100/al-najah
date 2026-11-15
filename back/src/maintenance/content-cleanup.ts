import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";

/**
 * `npm run content:cleanup` — Sprint 4 retention and repair (contract §10). There is NO scheduled job: the operator runs
 * this command.
 *
 *   npm run content:cleanup                                   DRY RUN (default): reads, reports, changes nothing
 *   npm run content:cleanup -- --execute                      test databases only ("*_test")
 *   npm run content:cleanup -- --execute --confirm-database <name>   any other database (owner approval first)
 *   --max <n>   actions per run (default 500); --json
 *
 * Refused with NODE_ENV=production. Storage: `CONTENT_STORAGE_DIR`, else `back/.local-storage`. It prints the database and
 * counts/ids only — never names, paths or keys.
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
if (!databaseName) fail(`The connection string names no database (${redactMongoUri(uri as string)}).`);
if (execute) {
  if (process.env.NODE_ENV === "production") fail("Refusing to clean up while NODE_ENV=production.");
  if (!(databaseName as string).endsWith("_test") && option("--confirm-database") !== databaseName) {
    fail(`Refusing to change "${databaseName}": not a "*_test" database. Re-run with --confirm-database ${databaseName} after the owner approved it.`);
  }
}
const max = option("--max") !== null ? Number(option("--max")) : 500;
if (!Number.isInteger(max) || max < 1 || max > 100_000) fail("--max must be a whole number between 1 and 100000.");

const { createContentModule } = await import("../modules/content/content.module.js");
const { runContentCleanup } = await import("../modules/content/content-cleanup.js");

await mongoose.connect(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false });
try {
  if (mongoose.connection.name !== databaseName) throw new Error("connected to an unexpected database");
  const { storage } = createContentModule();
  const report = await runContentCleanup({ storage, now: new Date(), execute, maxActions: max });
  if (asJson) console.log(JSON.stringify({ database: databaseName, ...report }, null, 2));
  else {
    console.log(`Content cleanup for database "${databaseName}" (${report.mode})`);
    console.log(`  stale uploads → failed:            ${report.staleUploads.length}`);
    console.log(`  ready attachments of old deleted lessons: ${report.orphanedReadyAttachments.length}`);
    console.log(`  expired files (retention 30 days): ${report.expiredFiles.length}`);
    console.log(`  orphan files / temp files:         ${report.orphanFiles} / ${report.orphanTempFiles}`);
    console.log(`  reclaimed quota slots:             ${report.reclaimedSlots}${execute ? "" : " (execute only)"}`);
    if (report.truncated) console.log("  (stopped at --max; run again to continue)");
    if (!execute) console.log("Dry run: nothing was changed.");
  }
} catch (error) {
  console.error(`Content cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}

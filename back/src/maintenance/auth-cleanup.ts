import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";
import {
  assertCleanupTarget,
  CleanupRefusal,
  createMongoCleanupStore,
  DEFAULT_MAX_DELETE,
  exitCodeFor,
  formatCleanupReport,
  runOrphanCleanup,
} from "./orphan-cleanup.js";

/**
 * `npm run auth:cleanup` — task T-10, the authentication maintenance sweep (contract v0.4 §2.9, AC-REG-12).
 *
 *   npm run auth:cleanup                                       DRY RUN (default): reads, reports, changes nothing
 *   npm run auth:cleanup -- --execute                          deletes orphan teacher profiles (test databases)
 *   npm run auth:cleanup -- --execute --confirm-database <name>
 *                                                              required when the database is not "*_test"
 *   --max-delete <n>   deletions per run (default 100); run again to continue
 *   --json             machine-readable output
 *
 * It prints the database first. Deleting is refused when NODE_ENV=production (there is no override). The only thing
 * it ever deletes is a Sprint 1 teacher profile whose user does not exist and that is strictly older than 24 hours.
 * Everything else it finds — teachers without a profile, malformed or legacy data, stale unverified users, expired
 * pending registrations — it only reports. Exit status: 0 clean · 1 error/race · 2 refused · 3 integrity findings.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

const args = process.argv.slice(2);
const VALUE_FLAGS = new Set(["--confirm-database", "--max-delete"]);
const KNOWN_FLAGS = new Set(["--execute", "--json", ...VALUE_FLAGS]);

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

function optionValue(name: string): string | null {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const at = args.indexOf(name);
  const next = at >= 0 ? args[at + 1] : undefined;
  return next !== undefined && !next.startsWith("--") ? next : null;
}

args.forEach((arg, index) => {
  if (arg.startsWith("--")) {
    const flag = arg.split("=")[0] as string;
    if (!KNOWN_FLAGS.has(flag)) fail(`Unknown option ${flag}. Known options: ${[...KNOWN_FLAGS].join(", ")}.`);
  } else if (!VALUE_FLAGS.has(args[index - 1] ?? "")) {
    fail(`Unexpected argument "${arg}".`); // a stray word is never silently ignored
  }
});

const asJson = args.includes("--json");
const execute = args.includes("--execute");

let maxDelete = DEFAULT_MAX_DELETE;
if (args.some((arg) => arg === "--max-delete" || arg.startsWith("--max-delete="))) {
  const raw = optionValue("--max-delete");
  if (raw === null || !/^[1-9][0-9]{0,5}$/.test(raw)) fail("--max-delete needs a whole number between 1 and 999999.");
  maxDelete = Number(raw);
}

const uri = process.env.MONGODB_URI?.trim();
if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) {
  fail("MONGODB_URI is missing or is not a mongodb:// or mongodb+srv:// connection string.");
}

const unverifiedRaw = process.env.UNVERIFIED_ACCOUNT_TTL_HOURS?.trim();
let unverifiedTtlHours = 72;
if (unverifiedRaw) {
  if (!/^[0-9]+$/.test(unverifiedRaw) || Number(unverifiedRaw) < 24 || Number(unverifiedRaw) > 720) {
    fail("UNVERIFIED_ACCOUNT_TTL_HOURS must be a whole number between 24 and 720.");
  }
  unverifiedTtlHours = Number(unverifiedRaw);
}

let databaseName: string;
try {
  databaseName = assertCleanupTarget({
    databaseName: databaseNameFromUri(uri as string),
    execute,
    confirmDatabase: optionValue("--confirm-database"),
    nodeEnv: process.env.NODE_ENV,
  });
} catch (error) {
  fail(error instanceof CleanupRefusal ? error.message : "Refused.");
  throw error; // unreachable: fail() exits
}

const safe = (message: string): string => message.split(uri as string).join(redactMongoUri(uri as string));

const connection = await mongoose
  .createConnection(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false })
  .asPromise()
  .catch((error: unknown) => fail(`Could not connect to MongoDB (${redactMongoUri(uri as string)}): ${safe(error instanceof Error ? error.message : String(error))}`, 1));

try {
  console.error(`Target database: ${databaseName} (${execute ? "EXECUTE" : "dry run"})`);
  const store = createMongoCleanupStore(connection, execute);
  const report = await runOrphanCleanup(store, { execute, now: new Date(), unverifiedTtlHours, maxDelete });
  console.log(asJson ? JSON.stringify(report, null, 2) : formatCleanupReport(report));
  process.exitCode = exitCodeFor(report);
} catch (error) {
  console.error(`Cleanup failed: ${safe(error instanceof Error ? error.message : String(error))}`);
  process.exitCode = 1;
} finally {
  await connection.close();
}

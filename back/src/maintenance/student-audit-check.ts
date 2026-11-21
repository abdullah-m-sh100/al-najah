import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import {
  STUDENT_AUDIT_CHECK,
  formatReport,
  inspectStudentAudit,
  parseCliArguments,
  parseCoverageStart,
  parseMax,
  type CliProblem,
  type CoverageStartProblem,
} from "../modules/audit/student-audit-consistency.js";
import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";
import { readOnlyFromConnection } from "./readonly-db.js";

/**
 * `npm run students:audit-check -- --since <UTC instant> [--max <n>] [--json]` (Sprint 4.5 P2-D, P2 contract section 12).
 *
 * READ ONLY: it connects with `autoIndex: false` and `autoCreate: false` and reads through the read-only window only. It has no
 * option that writes (`--execute`, `--fix` and `--repair` are refused). It prints the database it looked at, identifiers and
 * counts only: never a name, an email, a phone number, a reason, a token or a database error text.
 *
 *   --since   REQUIRED: the approved, documented UTC start of the student audit coverage (`YYYY-MM-DDTHH:mm:ss[.sss]Z`). It is
 *             never inferred: not from the oldest event, not from teacher events, not from anything else.
 *   --max     1-10000 (default 1000), applied separately to the student candidates and to the students referenced by
 *             memberships; a truncated scan is reported as incomplete.
 *   --json    one JSON document on stdout, nothing else; diagnostics go to stderr.
 *
 * Exit codes: 0 complete inspection, no confirmed anomaly, nothing unclassified (warnings may be listed); 1 at least one
 * confirmed missing_event, state_drift or orphan_membership (also when the inspection is incomplete); 2 a usage,
 * configuration, connection or index problem, or an inconclusive inspection without a confirmed anomaly.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

const argv = process.argv.slice(2);
const wantsJson = argv.includes("--json");

/** A failure before or instead of an inspection: a message on stderr; with --json also a minimal JSON document (no results). */
function fail(code: string, message: string, database: string | null = null): never {
  console.error(message);
  if (wantsJson) {
    console.log(JSON.stringify({ tool: STUDENT_AUDIT_CHECK.tool, reportVersion: STUDENT_AUDIT_CHECK.reportVersion, database, result: "failed", error: code, exitCode: 2 }, null, 2));
  }
  process.exit(2);
}

const CLI_MESSAGES: Record<CliProblem["kind"], (option?: string) => string> = {
  write_option: (option) => `${option} is refused: students:audit-check is a read-only tool. It never repairs, creates or changes anything.`,
  unknown_option: (option) => `Unknown option ${option}. Use --since <UTC instant> [--max <n>] [--json].`,
  repeated_option: (option) => `${option} was given more than once.`,
  missing_value: (option) => `${option} needs a value.`,
  unexpected_argument: () => "Unexpected argument. Use --since <UTC instant> [--max <n>] [--json].",
};

const SINCE_MESSAGES: Record<CoverageStartProblem, string> = {
  missing:
    "--since is required: the documented and approved UTC ISO-8601 instant at which the student audit coverage starts " +
    "(the moment the unique audit index dedupeKey_1 was complete on this database). It is never inferred.",
  invalid_format: "--since must be a UTC instant written as YYYY-MM-DDTHH:mm:ssZ or YYYY-MM-DDTHH:mm:ss.sssZ (Z required; no offset, no local time).",
  invalid_calendar: "--since is not a real calendar instant.",
  future: "--since is later than now: a coverage start cannot be in the future.",
};

const parsed = parseCliArguments(argv);
if (!parsed.ok) fail(`usage_${parsed.problem.kind}`, CLI_MESSAGES[parsed.problem.kind]("option" in parsed.problem ? parsed.problem.option : undefined));
const options = (parsed as Extract<typeof parsed, { ok: true }>).options;

const now = new Date();
const since = parseCoverageStart(options.since, now);
if (!since.ok) fail(`since_${since.problem}`, SINCE_MESSAGES[since.problem]);
const max = parseMax(options.max);
if (!max.ok) fail("max_invalid", `--max must be a whole number from 1 to ${STUDENT_AUDIT_CHECK.maxMax} (default ${STUDENT_AUDIT_CHECK.defaultMax}).`);

const uri = process.env.MONGODB_URI?.trim();
if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) fail("config_uri", "MONGODB_URI is missing or is not a mongodb:// or mongodb+srv:// connection string.");
const databaseName = databaseNameFromUri(uri as string);
if (databaseName === null || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(databaseName)) {
  fail("config_database", `The connection string does not name a valid database (${redactMongoUri(uri as string)}): refusing to guess one.`);
}

const connection = await mongoose
  .createConnection(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false })
  .asPromise()
  .catch((error: unknown) =>
    fail("connection_failed", `Could not connect to MongoDB (${redactMongoUri(uri as string)}): ${error instanceof Error ? error.name : "unknown error"}.`, databaseName),
  );

try {
  const outcome = await inspectStudentAudit(readOnlyFromConnection(connection), {
    since: (since as Extract<typeof since, { ok: true }>).value,
    max: (max as Extract<typeof max, { ok: true }>).value,
    now,
  });
  if (!outcome.ok) {
    const messages = {
      audit_index_missing: `The unique audit index dedupeKey_1 does not exist on "${outcome.database}": the student audit coverage is not established. Nothing was inspected.`,
      audit_index_invalid: `The audit index dedupeKey_1 on "${outcome.database}" is not the approved unique index (${outcome.detail}). Nothing was inspected.`,
      inspection_failed: `The inspection of "${outcome.database}" failed (${outcome.detail}). No result is reported.`,
    } as const;
    await connection.close();
    fail(outcome.failure, messages[outcome.failure], outcome.database);
  }
  const report = (outcome as Extract<typeof outcome, { ok: true }>).report;
  console.log(wantsJson ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.exitCode;
} finally {
  await connection.close().catch(() => undefined);
}

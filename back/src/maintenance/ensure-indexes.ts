import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";
import { AUTH_INDEXES } from "../modules/auth/auth-indexes.js";
import { GROUP_INDEX_DEFINITIONS } from "../modules/groups/group-indexes.js";
import { MEMBERSHIP_INDEX_DEFINITIONS } from "../modules/memberships/membership-indexes.js";
import { USER_DIRECTORY_INDEX_DEFINITIONS } from "../modules/auth/user-directory-indexes.js";
import { CONTENT_INDEX_DEFINITIONS } from "../modules/content/content-indexes.js";
import { ADMIN_AUDIT_INDEX_DEFINITIONS } from "../modules/audit/audit-indexes.js";
import { ASSIGNMENT_INDEX_DEFINITIONS } from "../modules/assignments/assignment-indexes.js";
import { QA_INDEX_DEFINITIONS } from "../modules/qa/qa-indexes.js";
import { QUIZ_INDEX_DEFINITIONS } from "../modules/quizzes/quiz-indexes.js";
import { ANNOUNCEMENT_INDEX_DEFINITIONS } from "../modules/announcements/announcement-indexes.js";
import { NOTIFICATION_INDEX_DEFINITIONS } from "../modules/notifications/notification-indexes.js";
import { executePlan, formatPlan, planIndexes, type IndexWriter } from "./index-management.js";
import { readOnlyFromConnection } from "./readonly-db.js";

/**
 * `npm run db:ensure-indexes` — the only way the authentication indexes are created (contract §6.5, R-DB4).
 *
 *   npm run db:ensure-indexes                                  PREVIEW: read-only, changes nothing
 *   npm run db:ensure-indexes -- --execute                     creates the missing indexes (test databases)
 *   npm run db:ensure-indexes -- --execute --confirm-database <name>
 *                                                              required when the database is not "*_test"
 *   add --json for machine-readable output
 *   add --scope groups for the Sprint 3 `groups` indexes only (default: --scope auth, the Sprint 1 set; --scope all)
 *   add --scope memberships for `studentProfiles` + `memberships` (Sprint 3 §P; owner approval before any non-test database)
 *   add --scope content for `lessons` + `lessonAttachments` (Sprint 4; a NEW owner approval before any non-test database)
 *   add --scope directory for the three `users` indexes of the Admin Student directory (Sprint 4.5 P1; a NEW owner approval
 *       before any non-test database)
 *   add --scope audit for the five `adminAuditLog` indexes (Sprint 4.5 P2; a NEW owner approval before any non-test database)
 *   add --scope quizzes for `quizzes` + `quizAttempts` (Sprint 5; a NEW owner approval / G-IDX before any non-test database)
 *   add --scope assignments for `assignments` + `assignmentSubmissions` (Sprint 6; a NEW owner approval / G-IDX before any non-test database)
 *   add --scope qa for `qaThreads` + `qaPosts` (Sprint 6; a NEW owner approval / G-IDX before any non-test database)
 *   add --scope announcements for `announcements` (Sprint 7; a NEW owner approval / G-IDX before any non-test database)
 *   add --scope notifications for `notifications` (Sprint 7; a NEW owner approval / G-IDX before any non-test database)
 *
 * It prints the database it looked at first. It only ever creates missing indexes: it never drops or alters
 * one, and it changes nothing when an existing index differs or the data would block a unique index.
 * Run it against a non-test database only after the owner has reviewed `npm run db:inspect-users`.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const execute = args.includes("--execute");

/** `users` is planned ONCE in `all`: the auth and directory definitions of one collection are merged. */
const ALL_DEFINITIONS = [
  ...AUTH_INDEXES.map((definition) =>
    definition.collection === "users"
      ? { ...definition, indexes: [...definition.indexes, ...USER_DIRECTORY_INDEX_DEFINITIONS.flatMap((extra) => extra.indexes)] }
      : definition,
  ),
  ...GROUP_INDEX_DEFINITIONS,
  ...MEMBERSHIP_INDEX_DEFINITIONS,
  ...CONTENT_INDEX_DEFINITIONS,
  ...ADMIN_AUDIT_INDEX_DEFINITIONS,
  ...QUIZ_INDEX_DEFINITIONS,
  ...ASSIGNMENT_INDEX_DEFINITIONS,
  ...QA_INDEX_DEFINITIONS,
  ...ANNOUNCEMENT_INDEX_DEFINITIONS,
  ...NOTIFICATION_INDEX_DEFINITIONS,
];

const SCOPES = {
  auth: AUTH_INDEXES,
  groups: GROUP_INDEX_DEFINITIONS,
  memberships: MEMBERSHIP_INDEX_DEFINITIONS,
  content: CONTENT_INDEX_DEFINITIONS,
  directory: USER_DIRECTORY_INDEX_DEFINITIONS,
  audit: ADMIN_AUDIT_INDEX_DEFINITIONS,
  quizzes: QUIZ_INDEX_DEFINITIONS,
  assignments: ASSIGNMENT_INDEX_DEFINITIONS,
  qa: QA_INDEX_DEFINITIONS,
  announcements: ANNOUNCEMENT_INDEX_DEFINITIONS,
  notifications: NOTIFICATION_INDEX_DEFINITIONS,
  all: ALL_DEFINITIONS,
} as const;

function optionValue(name: string): string | null {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const at = args.indexOf(name);
  const next = at >= 0 ? args[at + 1] : undefined;
  return next !== undefined && !next.startsWith("--") ? next : null;
}

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

const scopeName = optionValue("--scope") ?? "auth";
if (!(scopeName in SCOPES)) fail(`Unknown --scope ${scopeName}. Use auth (default), groups, memberships, content, directory, audit, quizzes, assignments, qa, announcements, notifications or all.`);
const definitions = SCOPES[scopeName as keyof typeof SCOPES];

const uri = process.env.MONGODB_URI?.trim();
if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) {
  fail("MONGODB_URI is missing or is not a mongodb:// or mongodb+srv:// connection string.");
}

const databaseName = databaseNameFromUri(uri as string);
if (databaseName === null || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(databaseName)) {
  fail(`The connection string does not name a valid database (${redactMongoUri(uri as string)}): refusing to guess one.`);
}

if (execute) {
  // The target must be unmistakable: a test database, or a name the operator typed in full.
  if (!(databaseName as string).endsWith("_test") && optionValue("--confirm-database") !== databaseName) {
    fail(
      `Refusing to create indexes in "${databaseName}": it is not a "*_test" database. ` +
        `Re-run with --confirm-database ${databaseName} once the inspection report has been reviewed.`,
    );
  }
  if (process.env.NODE_ENV === "production" && !args.includes("--allow-production")) {
    fail("Refusing to create indexes while NODE_ENV=production without --allow-production.");
  }
}

const connection = await mongoose
  .createConnection(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false })
  .asPromise()
  .catch((error: unknown) => {
    const reason = error instanceof Error ? error.message.split(uri as string).join(redactMongoUri(uri as string)) : String(error);
    return fail(`Could not connect to MongoDB (${redactMongoUri(uri as string)}): ${reason}`, 1);
  });

try {
  // Planning uses the read-only window only; the writer below is created solely for --execute.
  const plan = await planIndexes(readOnlyFromConnection(connection), definitions);

  if (!execute) {
    console.log(asJson ? JSON.stringify({ mode: "preview", plan }, null, 2) : formatPlan(plan, "preview"));
    process.exitCode = plan.canExecute ? 0 : 3;
  } else if (!plan.canExecute) {
    console.log(asJson ? JSON.stringify({ mode: "execute", plan, result: null }, null, 2) : formatPlan(plan, "execute"));
    console.error("Aborted: nothing was created.");
    process.exitCode = 3;
  } else {
    const db = connection.db;
    if (!db) throw new Error("The database connection is not open");
    const writer: IndexWriter = {
      async createIndex(collection, key, options) {
        await db.collection(collection).createIndex(key, options);
      },
    };
    const result = await executePlan(plan, writer, definitions);
    const after = await planIndexes(readOnlyFromConnection(connection), definitions);
    if (asJson) {
      console.log(JSON.stringify({ mode: "execute", plan, result, after }, null, 2));
    } else {
      console.log(formatPlan(plan, "execute"));
      console.log("");
      console.log(`Created: ${result.created.length === 0 ? "(none)" : result.created.join(", ")}`);
      console.log(`Already present: ${result.alreadyPresent.length === 0 ? "(none)" : result.alreadyPresent.join(", ")}`);
      if (result.failed) console.error(`FAILED at ${result.failed.index}: ${result.failed.reason}`);
      console.log(`After: ${after.counts.exists} present, ${after.counts.missing} missing, ${after.counts.conflict} conflicting`);
    }
    process.exitCode = result.failed ? 1 : 0;
  }
} catch (error) {
  console.error(`Index management failed: ${error instanceof Error ? error.message.split(uri as string).join(redactMongoUri(uri as string)) : String(error)}`);
  process.exitCode = 1;
} finally {
  await connection.close();
}

import { config as loadDotenv } from "dotenv";
import mongoose from "mongoose";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";
import { readOnlyFromConnection } from "./readonly-db.js";
import { formatReport, inspectUsersCollection } from "./users-inspection.js";

/**
 * `npm run db:inspect-users [-- --json]` — read-only inspection of the `users` collection (task T-5a).
 *
 * Connects with MONGODB_URI (from the environment or `.env`), changes nothing, and prints counts, names
 * and BSON type names only — never a document value and never credentials. The database it looked at is
 * always the first line of the output, so the operator can see which one it was.
 */

// `.env` is read quietly (dotenv's own banner would pollute `--json` output) and never overrides a variable
// that is already set. DOTENV_CONFIG_PATH may point elsewhere; tests point it at a file that does not exist
// so that a developer's real `.env` can never decide which database they touch.
loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

const asJson = process.argv.includes("--json");
const uri = process.env.MONGODB_URI?.trim();

if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) {
  console.error("MONGODB_URI is missing or is not a mongodb:// or mongodb+srv:// connection string.");
  process.exit(2);
}

const databaseName = databaseNameFromUri(uri);
if (databaseName === null) {
  console.error(`The connection string names no database (${redactMongoUri(uri)}): refusing to guess one.`);
  process.exit(2);
}

// No models exist, and the connection must never create collections or indexes by itself.
const connection = await mongoose
  .createConnection(uri, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false })
  .asPromise()
  .catch((error: unknown) => {
    const reason = error instanceof Error ? error.message.split(uri).join(redactMongoUri(uri)) : String(error);
    console.error(`Could not connect to MongoDB (${redactMongoUri(uri)}): ${reason}`);
    process.exit(1);
  });

try {
  const report = await inspectUsersCollection(readOnlyFromConnection(connection));
  console.log(asJson ? JSON.stringify(report, null, 2) : formatReport(report));
} catch (error) {
  console.error(`Inspection failed: ${error instanceof Error ? error.message.split(uri).join(redactMongoUri(uri)) : String(error)}`);
  process.exitCode = 1;
} finally {
  await connection.close();
}

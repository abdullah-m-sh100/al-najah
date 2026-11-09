import type { Connection } from "mongoose";
import mongoose from "mongoose";

import { connectDatabase, disconnectDatabase, redactMongoUri } from "../../src/config/database.js";

/**
 * Test database safety (task T-12, OD-17).
 *
 * Tests may only ever touch a database whose name ends in `_test`. The guard is applied three times:
 * when Vitest starts (tests/setup.ts), before every connection made through these helpers, and again
 * on the live connection before collections are wiped. A connection string without a database name is
 * refused as well, because the driver would silently fall back to a database called "test".
 */

const TEST_DB_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*_test$/;

/** Database name of a MongoDB connection string, or null when it has none. Never throws. */
export function databaseNameFromUri(uri: string): string | null {
  const match = /^mongodb(?:\+srv)?:\/\/([^/?#]*)(?:\/([^?#]*))?/.exec(uri.trim());
  const raw = match?.[2];
  if (!raw) return null;
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return null;
  }
}

/** Returns the database name when the URI points at a test database, otherwise throws. */
export function assertTestDatabase(uri: string | undefined): string {
  const name = uri ? databaseNameFromUri(uri) : null;
  if (name === null || !TEST_DB_NAME.test(name)) {
    // The URI may contain credentials: describe it only in redacted form.
    const shown = uri ? redactMongoUri(uri) : "(not set)";
    throw new Error(
      `Refusing to run: tests may only use a MongoDB database whose name ends in "_test" ` +
        `(got "${name ?? "none"}" from ${shown}).`,
    );
  }
  return name;
}

export async function connectTestDatabase(uri: string | undefined = process.env.MONGODB_URI): Promise<Connection> {
  assertTestDatabase(uri);
  await connectDatabase(uri);
  return mongoose.connection;
}

/** Empties every collection of the connected test database (the collections themselves stay). */
export async function clearCollections(connection: Connection = mongoose.connection): Promise<void> {
  assertTestDatabase(`mongodb://localhost/${connection.name}`);
  const db = connection.db;
  if (!db) throw new Error("The test database connection is not open");

  const collections = await db.listCollections({}, { nameOnly: true }).toArray();
  await Promise.all(
    collections
      .filter(({ name }) => !name.startsWith("system."))
      .map(({ name }) => db.collection(name).deleteMany({})),
  );
}

export const disconnectTestDatabase = disconnectDatabase;

/** True when a MongoDB server answers at the configured URI (used to skip DB tests, never to fake them). */
export async function isTestDatabaseReachable(uri: string | undefined = process.env.MONGODB_URI): Promise<boolean> {
  try {
    assertTestDatabase(uri);
    const probe = await mongoose.createConnection(uri as string, { serverSelectionTimeoutMS: 2_000 }).asPromise();
    await probe.close();
    return true;
  } catch {
    return false;
  }
}

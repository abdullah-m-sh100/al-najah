import mongoose from "mongoose";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  assertTestDatabase,
  clearCollections,
  connectTestDatabase,
  databaseNameFromUri,
  disconnectTestDatabase,
  isTestDatabaseReachable,
} from "./helpers/test-db.js";

describe("databaseNameFromUri", () => {
  it.each([
    ["mongodb://127.0.0.1:27017/alnajah_test", "alnajah_test"],
    ["mongodb://127.0.0.1:27017/alnajah_test?retryWrites=true&w=majority", "alnajah_test"],
    ["mongodb://user:p%40ss@db.local:27017/alnajah_test?authSource=admin", "alnajah_test"],
    ["mongodb://a:1,b:2,c:3/alnajah_test?replicaSet=rs0", "alnajah_test"],
    ["mongodb+srv://user:secret@cluster.example.net/alnajah_test", "alnajah_test"],
    ["  mongodb://127.0.0.1/alnajah_test  ", "alnajah_test"],
    ["mongodb://127.0.0.1:27017/my%5Fdb", "my_db"],
    ["mongodb://127.0.0.1:27017", null],
    ["mongodb://127.0.0.1:27017/", null],
    ["mongodb://127.0.0.1:27017/?retryWrites=true", null],
    ["not a uri", null],
    ["", null],
    ["mongodb://127.0.0.1/%E0%A4%A", null], // malformed percent-encoding must not throw
  ])("%s → %s", (uri, expected) => {
    expect(databaseNameFromUri(uri)).toBe(expected);
  });
});

describe("assertTestDatabase (T-12 guard)", () => {
  it.each([
    "mongodb://127.0.0.1:27017/alnajah_test",
    "mongodb://127.0.0.1:27017/other_test?authSource=admin",
    "mongodb://u:p@h:1,h2:2/some-db_test",
  ])("accepts %s", (uri) => {
    expect(() => assertTestDatabase(uri)).not.toThrow();
  });

  it.each([
    ["the development database", "mongodb://127.0.0.1:27017/alnajah_dev"],
    ["a production-looking database", "mongodb://127.0.0.1:27017/alnajah"],
    ["a name that merely contains test", "mongodb://127.0.0.1:27017/test_alnajah"],
    ["a name ending in test without the underscore", "mongodb://127.0.0.1:27017/alnajahtest"],
    ["the bare name _test", "mongodb://127.0.0.1:27017/_test"],
    ["the driver's implicit default (no database name)", "mongodb://127.0.0.1:27017"],
    ["the literal default database 'test'", "mongodb://127.0.0.1:27017/test"],
    ["a name with uppercase suffix", "mongodb://127.0.0.1:27017/alnajah_TEST"],
    ["a name with a path trick", "mongodb://127.0.0.1:27017/alnajah_dev/_test"],
    ["an SRV (remote-style) string without a test name", "mongodb+srv://u:p@cluster.example.net/alnajah"],
    ["an empty string", ""],
    ["undefined", undefined],
  ])("refuses %s", (_label, uri) => {
    expect(() => assertTestDatabase(uri)).toThrow(/Refusing to run/);
  });

  it("never prints credentials when it refuses", () => {
    let message = "";
    try {
      assertTestDatabase("mongodb://admin:TOPSECRET-PASSWORD@db.example.net:27017/alnajah");
    } catch (error) {
      message = String(error);
    }

    expect(message).toContain("Refusing to run");
    expect(message).not.toContain("TOPSECRET-PASSWORD");
    expect(message).toContain("***:***");
  });

  it("the Vitest configuration itself points at a test database (what tests/setup.ts enforces)", () => {
    expect(() => assertTestDatabase(process.env.MONGODB_URI)).not.toThrow();
    expect(process.env.NODE_ENV).toBe("test");
  });
});

describe("connection helpers refuse before connecting", () => {
  it("connectTestDatabase rejects a development URI and opens no connection", async () => {
    await expect(connectTestDatabase("mongodb://127.0.0.1:27017/alnajah_dev")).rejects.toThrow(/Refusing to run/);
    expect(mongoose.connection.readyState).toBe(0);
  });

  it("clearCollections refuses a connection whose database is not a test database", async () => {
    const fake = { name: "alnajah_dev", db: undefined } as unknown as mongoose.Connection;
    await expect(clearCollections(fake)).rejects.toThrow(/Refusing to run/);
  });
});

// The remaining tests need a MongoDB server at the test URI. They are skipped (and shown as skipped)
// when none answers; they are never faked.
const reachable = await isTestDatabaseReachable();

describe.skipIf(!reachable)("against the local test database", () => {
  const probeCollection = "__test_db_helper_selftest";

  beforeEach(async () => {
    await connectTestDatabase();
  });
  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db?.collection(probeCollection).drop().catch(() => undefined);
    }
    await disconnectTestDatabase();
  });

  it("connects to a database named *_test", async () => {
    const connection = await connectTestDatabase();
    expect(connection.name.endsWith("_test")).toBe(true);
    expect(connection.readyState).toBe(1);
  });

  it("clearCollections empties collections but keeps them", async () => {
    const connection = await connectTestDatabase();
    const collection = connection.db!.collection(probeCollection);
    await collection.insertMany([{ a: 1 }, { a: 2 }]);
    expect(await collection.countDocuments()).toBe(2);

    await clearCollections(connection);

    expect(await collection.countDocuments()).toBe(0);
    const names = (await connection.db!.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    expect(names).toContain(probeCollection);
  });

  it("is idempotent and safe to repeat", async () => {
    await clearCollections();
    await expect(clearCollections()).resolves.toBeUndefined();
  });
});

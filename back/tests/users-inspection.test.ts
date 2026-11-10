import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  assertReadOnlyPipeline,
  readOnlyFromConnection,
  type InspectableDb,
} from "../src/maintenance/readonly-db.js";
import {
  assessCollection,
  assessData,
  assessFields,
  assessIndexes,
  deriveVerdict,
  formatReport,
  inspectUsersCollection,
  sanitizeFilter,
  type DataChecks,
  type Finding,
  type InspectionReport,
} from "../src/maintenance/users-inspection.js";
import { assertTestDatabase, isTestDatabaseReachable } from "./helpers/test-db.js";

const codes = (findings: readonly Finding[]) => findings.map((f) => f.code);
const severities = (findings: readonly Finding[]) => new Set(findings.map((f) => f.severity));

describe("assertReadOnlyPipeline", () => {
  it("accepts the stages the inspection uses", () => {
    expect(() =>
      assertReadOnlyPipeline([
        { $match: { email: { $type: "string" } } },
        { $group: { _id: "$email", n: { $sum: 1 } } },
        { $limit: 5 },
        { $project: { x: 1 } },
        { $unwind: "$x" },
        { $count: "n" },
        { $sort: { n: 1 } },
        { $addFields: { y: 1 } },
      ]),
    ).not.toThrow();
  });

  it.each([
    ["$out", { $out: "somewhere" }],
    ["$merge", { $merge: { into: "somewhere" } }],
    ["$lookup", { $lookup: { from: "x", localField: "a", foreignField: "b", as: "c" } }],
    ["$unionWith", { $unionWith: "x" }],
    ["$set", { $set: { a: 1 } }],
    ["$replaceRoot", { $replaceRoot: { newRoot: "$a" } }],
    ["an empty stage", {}],
    ["a two-key stage", { $match: {}, $limit: 1 }],
  ])("refuses %s", (_label, stage) => {
    expect(() => assertReadOnlyPipeline([stage as Record<string, unknown>])).toThrow(/Read-only inspection refuses/);
  });

  it.each(["$function", "$accumulator", "$where", "$out", "$merge"])("refuses %s hidden inside an allowed stage", (operator) => {
    expect(() => assertReadOnlyPipeline([{ $match: { nested: [{ deep: { [operator]: {} } }] } }])).toThrow(operator);
  });
});

describe("sanitizeFilter", () => {
  it("replaces literals but keeps the operands of $type and $exists", () => {
    expect(
      sanitizeFilter({ status: "SECRET-VALUE", n: { $gt: 5 }, "a.b": { $type: "string" }, c: { $exists: true }, d: ["x", "y"] }),
    ).toEqual({ status: "<value>", n: { $gt: "<value>" }, "a.b": { $type: "string" }, c: { $exists: true }, d: ["<value>", "<value>"] });
  });
});

describe("assessIndexes", () => {
  const id = { v: 2, key: { _id: 1 }, name: "_id_" };
  const email = { v: 2, key: { email: 1 }, name: "email_1", unique: true };
  const token = {
    v: 2,
    key: { "emailVerification.tokenHash": 1 },
    name: "emailVerification.tokenHash_1",
    unique: true,
    partialFilterExpression: { "emailVerification.tokenHash": { $type: "string" } },
  };
  const compound = { v: 2, key: { role: 1, status: 1, createdAt: -1 }, name: "role_1_status_1_createdAt_-1" };

  it("only _id: every required index is missing, nothing else to say", () => {
    const result = assessIndexes([id]);
    expect(result.requiredStatus.map((r) => r.status)).toEqual(["missing", "missing", "missing"]);
    expect(severities(result.findings)).toEqual(new Set(["info"]));
  });

  it("the exact required indexes are compatible", () => {
    const result = assessIndexes([id, email, token, compound]);
    expect(result.requiredStatus.map((r) => r.status)).toEqual(["present-compatible", "present-compatible", "present-compatible"]);
    expect(result.findings).toEqual([]);
  });

  it("an email index that is not unique conflicts", () => {
    const result = assessIndexes([id, { v: 2, key: { email: 1 }, name: "email_1" }]);
    expect(codes(result.findings)).toContain("INDEX_CONFLICT");
    expect(result.requiredStatus[0]?.status).toBe("conflict");
    expect(result.findings.find((f) => f.code === "INDEX_CONFLICT")?.message).toContain("unique");
  });

  it("the same keys under another name conflict (creating the required one would fail)", () => {
    const result = assessIndexes([id, { v: 2, key: { email: 1 }, name: "my_email_index", unique: true }]);
    expect(codes(result.findings)).toContain("INDEX_CONFLICT");
    expect(result.findings.find((f) => f.code === "INDEX_CONFLICT")?.message).toContain("name");
  });

  it("an email index with a collation, or sparse, conflicts", () => {
    expect(codes(assessIndexes([id, { ...email, collation: { locale: "en" } }]).findings)).toContain("INDEX_CONFLICT");
    expect(codes(assessIndexes([id, { ...email, sparse: true }]).findings)).toContain("INDEX_CONFLICT");
  });

  it("a token-hash index without the partial filter conflicts", () => {
    const result = assessIndexes([id, { v: 2, key: { "emailVerification.tokenHash": 1 }, name: "emailVerification.tokenHash_1", unique: true }]);
    expect(codes(result.findings)).toContain("INDEX_CONFLICT");
  });

  it("a TTL index on another field is blocking: it would delete users", () => {
    const result = assessIndexes([id, { v: 2, key: { createdAt: 1 }, name: "createdAt_1", expireAfterSeconds: 3600 }]);
    expect(result.findings.find((f) => f.code === "INDEX_TTL_ON_USERS")?.severity).toBe("blocking");
  });

  it("a plain unique index on another field is blocking; a partial or sparse one needs review", () => {
    const plain = assessIndexes([id, { v: 2, key: { username: 1 }, name: "username_1", unique: true }]);
    expect(plain.findings.find((f) => f.code === "INDEX_UNIQUE_OTHER")?.severity).toBe("blocking");

    const sparse = assessIndexes([id, { v: 2, key: { username: 1 }, name: "username_1", unique: true, sparse: true }]);
    expect(sparse.findings.find((f) => f.code === "INDEX_UNIQUE_OTHER_PARTIAL")?.severity).toBe("review");

    const partial = assessIndexes([id, { v: 2, key: { username: 1 }, name: "username_1", unique: true, partialFilterExpression: { active: true } }]);
    expect(partial.findings.find((f) => f.code === "INDEX_UNIQUE_OTHER_PARTIAL")?.severity).toBe("review");
  });

  it("an unrelated non-unique index is only informational", () => {
    const result = assessIndexes([id, { v: 2, key: { lastSeen: -1 }, name: "lastSeen_-1" }]);
    expect(codes(result.findings)).toContain("INDEX_EXTRA");
    expect(severities(result.findings).has("blocking")).toBe(false);
  });

  it("never prints partial-filter literals", () => {
    const result = assessIndexes([id, { v: 2, key: { username: 1 }, name: "username_1", unique: true, partialFilterExpression: { owner: "PERSONAL-NAME" } }]);
    expect(JSON.stringify(result)).not.toContain("PERSONAL-NAME");
  });
});

describe("assessFields", () => {
  it("empty collection: no findings", () => {
    expect(assessFields([], 0)).toEqual({ fields: [], findings: [] });
  });

  it("flags type mismatches, unknown legacy fields and absent contract fields by NAME only", () => {
    const { fields, findings } = assessFields(
      [
        { field: "_id", type: "objectId", documents: 3 },
        { field: "email", type: "string", documents: 3 },
        { field: "role", type: "int", documents: 3 },
        { field: "username", type: "string", documents: 3 },
      ],
      3,
    );

    expect(fields.map((f) => f.name)).toEqual(["_id", "email", "role", "username"]);
    expect(fields.find((f) => f.name === "role")?.typesMatch).toBe(false);
    expect(fields.find((f) => f.name === "username")?.expected).toBe(false);
    expect(codes(findings)).toEqual(expect.arrayContaining(["FIELD_TYPE_MISMATCH", "FIELD_UNKNOWN", "FIELD_EXPECTED_ABSENT"]));
    expect(findings.find((f) => f.code === "FIELD_TYPE_MISMATCH")?.message).toContain("role");
  });

  it("a field with mixed types is a mismatch when any type is unexpected", () => {
    const { fields } = assessFields(
      [
        { field: "email", type: "string", documents: 2 },
        { field: "email", type: "int", documents: 1 },
      ],
      3,
    );
    expect(fields[0]?.types).toEqual({ string: 2, int: 1 });
    expect(fields[0]?.typesMatch).toBe(false);
  });
});

describe("assessCollection", () => {
  const info = (options: Record<string, unknown>, type = "collection") => ({ name: "users", type, options });

  it("a plain collection has no findings", () => {
    expect(assessCollection(info({})).findings).toEqual([]);
  });

  it("a view and a capped collection are blocking", () => {
    expect(codes(assessCollection(info({}, "view")).findings)).toContain("COLLECTION_NOT_A_COLLECTION");
    expect(assessCollection(info({ capped: true, size: 100 })).findings.find((f) => f.code === "COLLECTION_CAPPED")?.severity).toBe("blocking");
  });

  it("a validator needs review and only field NAMES are reported, never enum values", () => {
    const result = assessCollection(
      info({
        validator: { $jsonSchema: { required: ["email"], properties: { email: { bsonType: "string" }, role: { enum: ["SECRET-ENUM-VALUE"] } } } },
        validationLevel: "strict",
        validationAction: "error",
      }),
    );

    expect(result.findings[0]?.code).toBe("COLLECTION_HAS_VALIDATOR");
    expect(result.options.validatorFieldNames).toEqual(["email", "role"]);
    expect(JSON.stringify(result)).not.toContain("SECRET-ENUM-VALUE");
  });

  it("a default collation needs review", () => {
    expect(codes(assessCollection(info({ collation: { locale: "en", strength: 2 } })).findings)).toContain("COLLECTION_HAS_COLLATION");
  });
});

describe("assessData", () => {
  const clean: DataChecks = {
    docsWithSchemaVersion: 0,
    docsWithSchemaVersionOne: 0,
    schemaVersionValues: [],
    role: { allowed: { admin: 0, teacher: 0, student: 0 }, other: 0 },
    status: { allowed: { approved: 0 }, other: 0 },
    emailAbsentOrNull: 0,
    emailNotString: 0,
    emailNotLowercase: 0,
    emailExactDuplicateGroups: 0,
    emailCaseInsensitiveDuplicateGroups: 0,
  };

  it("any existing document is legacy data that needs the owner's review", () => {
    const findings = assessData(clean, 5);
    expect(codes(findings)).toEqual(["LEGACY_DATA_PRESENT"]);
    expect(findings[0]?.severity).toBe("review");
    expect(findings[0]?.message).toContain("5 document(s)");
  });

  it("duplicate emails and several missing emails block the unique index", () => {
    expect(assessData({ ...clean, emailExactDuplicateGroups: 2 }, 5).find((f) => f.code === "EMAIL_DUPLICATES")?.severity).toBe("blocking");
    expect(assessData({ ...clean, emailAbsentOrNull: 2 }, 5).find((f) => f.code === "EMAIL_MISSING_MULTIPLE")?.severity).toBe("blocking");
    expect(assessData({ ...clean, emailAbsentOrNull: 1 }, 5).find((f) => f.code === "EMAIL_MISSING_ONE")?.severity).toBe("review");
  });

  it("case-only duplicates, upper-case emails, non-string emails and foreign enum values need review", () => {
    const findings = assessData(
      { ...clean, emailNotLowercase: 2, emailCaseInsensitiveDuplicateGroups: 1, emailNotString: 1, role: { allowed: {}, other: 3 }, status: { allowed: {}, other: 1 } },
      5,
    );
    expect(codes(findings)).toEqual(expect.arrayContaining(["EMAIL_NOT_LOWERCASE", "EMAIL_CASE_DUPLICATES", "EMAIL_NOT_STRING", "ROLE_OTHER_VALUES", "STATUS_OTHER_VALUES"]));
    expect(severities(findings).has("blocking")).toBe(false);
  });

  it("documents already carrying schemaVersion = 1 are called out", () => {
    expect(codes(assessData({ ...clean, docsWithSchemaVersion: 1, docsWithSchemaVersionOne: 1 }, 1))).toContain("SCHEMA_VERSION_PRESENT");
  });
});

describe("deriveVerdict", () => {
  const f = (severity: Finding["severity"]): Finding => ({ code: "X", severity, message: "" });

  it("is READY with only information, REVIEW_REQUIRED with a review item, BLOCKED with any blocking item", () => {
    expect(deriveVerdict([])).toBe("READY");
    expect(deriveVerdict([f("info")])).toBe("READY");
    expect(deriveVerdict([f("info"), f("review")])).toBe("REVIEW_REQUIRED");
    expect(deriveVerdict([f("review"), f("blocking"), f("info")])).toBe("BLOCKED");
  });
});

// ------------------------------------------------------------------ against a real database
// Only the local test database is ever used. The tests skip (visibly) when no server answers.

const reachable = await isTestDatabaseReachable();

describe.skipIf(!reachable)("inspection against alnajah_test (AC-DB-01, AC-DB-02)", () => {
  const MARKERS = ["MARKER-EMAIL", "MARKER-USERNAME", "MARKER-HASH", "MARKER-NOTE", "MARKER-ROLE", "MARKER-FILTER", "MARKER-ENUM"];
  const created: string[] = [];
  let connection: mongoose.Connection;
  let db: InspectableDb;

  const nativeDb = () => {
    const native = connection.db;
    if (!native) throw new Error("not connected");
    return native;
  };

  /** Every document and index of a collection, in a stable form: used to prove nothing changed. */
  async function snapshot(name: string): Promise<string> {
    const documents = await nativeDb().collection(name).find({}).sort({ _id: 1 }).toArray();
    const indexes = await nativeDb().collection(name).indexes();
    return JSON.stringify({ documents, indexes: indexes.sort((a, b) => String(a.name).localeCompare(String(b.name))) });
  }

  async function scenario(name: string, setup: (collection: mongoose.mongo.Collection) => Promise<void>, create = true) {
    const unique = `__t5a_${name}`;
    created.push(unique);
    await nativeDb().collection(unique).drop().catch(() => undefined);
    if (create) await nativeDb().createCollection(unique);
    await setup(nativeDb().collection(unique));
    return unique;
  }

  async function inspect(collection: string): Promise<{ report: InspectionReport; text: string; json: string }> {
    const before = await snapshot(collection).catch(() => "absent");
    const report = await inspectUsersCollection(db, collection);
    const after = await snapshot(collection).catch(() => "absent");
    expect(after, "the inspection must not change documents or indexes").toBe(before);
    return { report, text: formatReport(report), json: JSON.stringify(report) };
  }

  const notRelated = (report: InspectionReport) => report.findings.filter((f) => !f.code.startsWith("RELATED_"));
  const expectNoValues = (...outputs: string[]) => {
    for (const output of outputs) for (const marker of MARKERS) expect(output, marker).not.toContain(marker);
  };

  beforeAll(async () => {
    const uri = process.env.MONGODB_URI;
    assertTestDatabase(uri);
    connection = await mongoose.createConnection(uri as string, { serverSelectionTimeoutMS: 5_000, autoIndex: false, autoCreate: false }).asPromise();
    db = readOnlyFromConnection(connection);
  });

  afterAll(async () => {
    for (const name of created) await nativeDb().collection(name).drop().catch(() => undefined);
    await connection.close();
  });

  it("the adapter exposes read operations only", () => {
    expect(Object.keys(db).sort()).toEqual(["aggregate", "count", "databaseName", "indexes", "listCollections", "serverInfo"]);
    expect(db.databaseName.endsWith("_test")).toBe(true);
  });

  it("the adapter refuses a pipeline that could write", async () => {
    await expect(db.aggregate("anything", [{ $out: "stolen" }])).rejects.toThrow(/Read-only inspection refuses/);
    await expect(db.aggregate("anything", [{ $match: {} }, { $merge: { into: "x" } }])).rejects.toThrow(/Read-only inspection refuses/);
  });

  it("a collection that does not exist is reported as absent and ready", async () => {
    const name = await scenario("absent", async () => undefined, false);
    const { report } = await inspect(name);

    expect(report.collectionExists).toBe(false);
    expect(report.documentCount).toBe(0);
    expect(codes(report.findings)).toContain("COLLECTION_ABSENT");
    expect(notRelated(report).filter((f) => f.severity !== "info")).toEqual([]);
    // Inspecting must not have created it.
    expect((await nativeDb().listCollections({ name }).toArray()).length).toBe(0);
  });

  it("an empty collection: exists, 0 documents, only the _id index, nothing to review", async () => {
    const name = await scenario("empty", async () => undefined);
    const { report } = await inspect(name);

    expect(report.collectionExists).toBe(true);
    expect(report.documentCount).toBe(0);
    expect(report.indexes.map((i) => i.name)).toEqual(["_id_"]);
    expect(report.requiredIndexes.every((r) => r.status === "missing")).toBe(true);
    expect(report.sample.size).toBe(0);
    expect(report.dataChecks).toBeNull();
    expect(notRelated(report).filter((f) => f.severity !== "info")).toEqual([]);
  });

  it("AC-DB-01/02: legacy documents + conflicting indexes → BLOCKED, nothing changed, no value printed", async () => {
    const name = await scenario("legacy", async (collection) => {
      await collection.insertMany([
        { email: "MARKER-EMAIL-1@example.test", username: "MARKER-USERNAME-1", passwordHash: "MARKER-HASH-1", note: "MARKER-NOTE-1", role: "MARKER-ROLE", createdAt: new Date() },
        { email: "MARKER-EMAIL-2@example.test", username: "MARKER-USERNAME-2", passwordHash: "MARKER-HASH-2", note: "MARKER-NOTE-2", role: "admin", createdAt: new Date() },
      ]);
      await collection.createIndex({ username: 1 }, { unique: true });
      await collection.createIndex({ email: 1 }, { name: "email_1" }); // not unique: conflicts with the required one
      await collection.createIndex({ note: 1 }, { partialFilterExpression: { note: { $exists: true }, owner: "MARKER-FILTER" } });
    });

    const { report, text, json } = await inspect(name);

    expect(report.documentCount).toBe(2);
    expect(report.verdict).toBe("BLOCKED");
    expect(report.readyForModelCreation).toBe(false);
    expect(codes(report.findings)).toEqual(expect.arrayContaining(["LEGACY_DATA_PRESENT", "INDEX_UNIQUE_OTHER", "INDEX_CONFLICT", "FIELD_UNKNOWN"]));
    expect(report.requiredIndexes.find((r) => r.name === "email_1")?.status).toBe("conflict");

    // Field NAMES and BSON type names are reported...
    const names = report.sample.fields.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(["_id", "email", "username", "passwordHash", "note", "role", "createdAt"]));
    expect(report.sample.fields.find((f) => f.name === "email")?.types).toEqual({ string: 2 });
    expect(report.sample.fields.find((f) => f.name === "createdAt")?.types).toEqual({ date: 2 });
    expect(report.sample.fields.find((f) => f.name === "_id")?.types).toEqual({ objectId: 2 });
    // ...role has one foreign value and one allowed value, counted but never shown.
    expect(report.dataChecks?.role).toEqual({ allowed: { admin: 1, teacher: 0, student: 0 }, other: 1 });
    // ...but no value, in either output format.
    expectNoValues(text, json);
    expect(text).toContain("username");
    expect(text).toContain("string×2");
  });

  it("a TTL index on the collection is blocking", async () => {
    const name = await scenario("ttl", async (collection) => {
      await collection.insertOne({ email: "a@example.test", createdAt: new Date() });
      await collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: 86_400 });
    });
    const { report } = await inspect(name);

    expect(report.verdict).toBe("BLOCKED");
    expect(codes(report.findings)).toContain("INDEX_TTL_ON_USERS");
  });

  it("duplicate and upper-case emails are found by count, without showing any email", async () => {
    const name = await scenario("emails", async (collection) => {
      await collection.insertMany([
        { email: "MARKER-EMAIL-dup@example.test" },
        { email: "MARKER-EMAIL-dup@example.test" },
        { email: "MARKER-EMAIL-Case@example.test" },
        { email: "marker-email-case@example.test" },
        { name: "no email at all" },
        { email: 42 },
      ]);
    });
    const { report, text, json } = await inspect(name);
    const d = report.dataChecks!;

    expect(d.emailExactDuplicateGroups).toBe(1);
    expect(d.emailCaseInsensitiveDuplicateGroups).toBe(2);
    // Two "MARKER-EMAIL-dup" + one "MARKER-EMAIL-Case" contain upper-case letters; the all-lower-case one does not.
    expect(d.emailNotLowercase).toBe(3);
    expect(d.emailAbsentOrNull).toBe(1);
    expect(d.emailNotString).toBe(1);
    expect(codes(report.findings)).toEqual(expect.arrayContaining(["EMAIL_DUPLICATES", "EMAIL_NOT_LOWERCASE", "EMAIL_CASE_DUPLICATES", "EMAIL_NOT_STRING", "EMAIL_MISSING_ONE"]));
    expectNoValues(text, json);
  });

  it("type mismatches are reported by field name", async () => {
    const name = await scenario("types", async (collection) => {
      await collection.insertOne({ email: "a@example.test", role: 5, createdAt: "yesterday", status: "approved" });
    });
    const { report } = await inspect(name);

    const mismatch = report.findings.find((f) => f.code === "FIELD_TYPE_MISMATCH");
    expect(mismatch?.message).toContain("role");
    expect(mismatch?.message).toContain("createdAt");
    expect(mismatch?.message).not.toContain("status");
    expect(report.dataChecks?.status).toEqual({ allowed: expect.objectContaining({ approved: 1 }), other: 0 });
  });

  it("existing schemaVersion metadata is reported: numeric values only", async () => {
    const name = await scenario("version", async (collection) => {
      await collection.insertMany([
        { email: "a@example.test", schemaVersion: 1 },
        { email: "b@example.test", schemaVersion: 1 },
        { email: "c@example.test", schemaVersion: 2 },
        { email: "d@example.test", schemaVersion: "MARKER-ENUM-not-a-number" },
        { email: "e@example.test" },
      ]);
    });
    const { report, text, json } = await inspect(name);

    expect(report.dataChecks?.docsWithSchemaVersion).toBe(4);
    expect(report.dataChecks?.docsWithSchemaVersionOne).toBe(2);
    expect(report.dataChecks?.schemaVersionValues).toEqual([
      { value: 1, documents: 2 },
      { value: 2, documents: 1 },
    ]);
    expect(codes(report.findings)).toContain("SCHEMA_VERSION_PRESENT");
    expectNoValues(text, json);
  });

  it("a validator is flagged and only field names are shown", async () => {
    const name = await scenario("validator", async () => undefined, false);
    await nativeDb().createCollection(name, {
      validator: { $jsonSchema: { bsonType: "object", required: ["email"], properties: { email: { bsonType: "string" }, role: { enum: ["MARKER-ENUM-x"] } } } },
    });
    const { report, text, json } = await inspect(name);

    expect(codes(report.findings)).toContain("COLLECTION_HAS_VALIDATOR");
    expect(report.collectionOptions.validatorFieldNames).toEqual(["email", "role"]);
    expectNoValues(text, json);
  });

  it("the exact required indexes are recognised as compatible", async () => {
    const name = await scenario("compatible", async (collection) => {
      await collection.createIndex({ email: 1 }, { unique: true, name: "email_1" });
      await collection.createIndex({ "emailVerification.tokenHash": 1 }, { unique: true, name: "emailVerification.tokenHash_1", partialFilterExpression: { "emailVerification.tokenHash": { $type: "string" } } });
      await collection.createIndex({ role: 1, status: 1, createdAt: -1 }, { name: "role_1_status_1_createdAt_-1" });
    });
    const { report } = await inspect(name);

    expect(report.requiredIndexes.map((r) => r.status)).toEqual(["present-compatible", "present-compatible", "present-compatible"]);
    expect(codes(report.findings)).not.toContain("INDEX_CONFLICT");
    expect(notRelated(report).filter((f) => f.severity !== "info")).toEqual([]);
  });

  it("a sparse unique index on another field needs review but does not block", async () => {
    const name = await scenario("sparse", async (collection) => {
      await collection.createIndex({ username: 1 }, { unique: true, sparse: true });
    });
    const { report } = await inspect(name);

    expect(codes(report.findings)).toContain("INDEX_UNIQUE_OTHER_PARTIAL");
    expect(report.verdict).toBe("REVIEW_REQUIRED");
  });

  it("only the first 20 documents are sampled, but whole-collection counts cover everything", async () => {
    const name = await scenario("many", async (collection) => {
      await collection.insertMany(Array.from({ length: 30 }, (_, i) => ({ email: `user${i}@example.test`, ...(i === 29 ? { lateField: true } : {}) })));
    });
    const { report } = await inspect(name);

    expect(report.documentCount).toBe(30);
    expect(report.sample.size).toBe(20);
    expect(report.sample.fields.find((f) => f.name === "email")?.presentIn).toBe(20);
    expect(report.sample.fields.some((f) => f.name === "lateField")).toBe(false); // outside the bounded sample
    expect(report.dataChecks?.emailNotLowercase).toBe(0);
  });

  it("a related collection that already has data is flagged for review", async () => {
    const related = "sessions";
    const existed = (await nativeDb().listCollections({ name: related }).toArray()).length > 0;
    if (existed) return; // never touch a collection someone else created in the test database
    created.push(related);
    await nativeDb().collection(related).insertOne({ note: "MARKER-NOTE-sessions" });
    try {
      const name = await scenario("related", async () => undefined);
      const { report, text, json } = await inspect(name);
      expect(codes(report.findings)).toContain("RELATED_COLLECTION_HAS_DATA");
      expect(report.relatedCollections.find((r) => r.name === related)).toEqual({ name: related, exists: true, documentCount: 1 });
      expectNoValues(text, json);
    } finally {
      await nativeDb().collection(related).drop().catch(() => undefined);
    }
  });
});

describe("formatReport", () => {
  it("prints a complete report for a synthetic one, with counts, names and type names only", () => {
    const report: InspectionReport = {
      database: "alnajah_test",
      collection: "users",
      server: { version: "9.0.4", replicaSet: false },
      collectionExists: true,
      collectionType: "collection",
      collectionOptions: { capped: false, hasValidator: false, validatorFieldNames: [], validationLevel: null, validationAction: null, collationLocale: null },
      documentCount: 1,
      indexes: [{ name: "_id_", keys: "_id:1", unique: false, sparse: false, ttlSeconds: null, partialFilter: null, collationLocale: null, classification: "built-in" }],
      requiredIndexes: [{ name: "email_1", keys: "email:1", status: "missing" }],
      sample: { size: 1, basis: "first 20 documents in natural order; types computed by the server", fields: [{ name: "email", types: { string: 1 }, presentIn: 1, expected: true, expectedTypes: ["string"], typesMatch: true }] },
      dataChecks: null,
      relatedCollections: [{ name: "sessions", exists: false, documentCount: null }],
      findings: [{ code: "LEGACY_DATA_PRESENT", severity: "review", message: "1 document(s) exist" }],
      verdict: "REVIEW_REQUIRED",
      readyForModelCreation: false,
    };

    const text = formatReport(report);

    expect(text.split("\n")[0]).toBe("Inspection of alnajah_test.users (read-only)");
    expect(text).toContain("Document count: 1");
    expect(text).toContain("email: string×1  (matches the contract)");
    expect(text).toContain("[REVIEW] LEGACY_DATA_PRESENT");
    expect(text).toContain("VERDICT: REVIEW_REQUIRED (owner review required before any model touches this collection)");
  });
});

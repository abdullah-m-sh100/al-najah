import type { CollectionInfo, InspectableDb, RawIndex } from "./readonly-db.js";
import {
  ENUM_FIELDS,
  EXPECTED_USER_FIELDS,
  RELATED_COLLECTIONS,
  REQUIRED_USER_INDEXES,
  USERS_COLLECTION,
  type RequiredIndex,
} from "./users-schema-spec.js";

/**
 * Read-only inspection of the existing `users` collection against contract v0.3 (task T-5a, rule R-DB1).
 *
 * Privacy by construction: the field census and the counts are computed by the database server, so
 * document values never reach this process; nothing printed ever contains a value. The only values
 * that are reported are counts, names (collections, fields, indexes) and BSON type names.
 */

/** Documents covered by the field census (contract R-DB1: at most 20). The first 20 in natural order. */
export const SAMPLE_SIZE = 20;
/** Whole-collection checks (duplicates, missing emails, ...) are skipped above this size. */
export const MAX_FULL_SCAN_DOCUMENTS = 100_000;

export type Severity = "info" | "review" | "blocking";
export type Verdict = "READY" | "REVIEW_REQUIRED" | "BLOCKED";

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
}

export interface IndexSummary {
  name: string;
  keys: string;
  unique: boolean;
  sparse: boolean;
  ttlSeconds: number | null;
  /** The partial filter with every literal replaced by `<value>` (only `$type` and `$exists` operands are kept). */
  partialFilter: unknown;
  collationLocale: string | null;
  classification: "built-in" | "required-compatible" | "required-conflict" | "extra";
}

export interface FieldSummary {
  name: string;
  /** BSON type name → number of sampled documents having that type. */
  types: Record<string, number>;
  presentIn: number;
  expected: boolean;
  expectedTypes: string[] | null;
  typesMatch: boolean | null;
}

export interface DataChecks {
  docsWithSchemaVersion: number;
  docsWithSchemaVersionOne: number;
  /** Numeric `schemaVersion` values and how many documents carry each (never other types of value). */
  schemaVersionValues: Array<{ value: number; documents: number }>;
  role: EnumDistribution;
  status: EnumDistribution;
  emailAbsentOrNull: number;
  emailNotString: number;
  emailNotLowercase: number;
  emailExactDuplicateGroups: number;
  emailCaseInsensitiveDuplicateGroups: number;
}

/** Counts per allowed value, plus how many documents hold anything else (never the other values). */
export interface EnumDistribution {
  allowed: Record<string, number>;
  other: number;
}

export interface InspectionReport {
  database: string;
  collection: string;
  server: { version: string; replicaSet: boolean };
  collectionExists: boolean;
  collectionType: string | null;
  collectionOptions: { capped: boolean; hasValidator: boolean; validatorFieldNames: string[]; validationLevel: string | null; validationAction: string | null; collationLocale: string | null };
  documentCount: number;
  indexes: IndexSummary[];
  requiredIndexes: Array<{ name: string; keys: string; status: "missing" | "present-compatible" | "conflict" }>;
  sample: { size: number; basis: string; fields: FieldSummary[] };
  dataChecks: DataChecks | null;
  relatedCollections: Array<{ name: string; exists: boolean; documentCount: number | null }>;
  findings: Finding[];
  verdict: Verdict;
  readyForModelCreation: boolean;
}

// ---------------------------------------------------------------- pure helpers

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Replaces every literal in a filter by `<value>`; keeps the operands of `$type` and `$exists`. */
export function sanitizeFilter(value: unknown, parentKey?: string): unknown {
  if (Array.isArray(value)) return value.map((item) => sanitizeFilter(item, parentKey));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, sanitizeFilter(inner, key)]));
  }
  return parentKey === "$type" || parentKey === "$exists" ? value : "<value>";
}

const formatKeys = (key: Record<string, unknown>): string =>
  Object.entries(key)
    .map(([field, direction]) => `${field}:${String(direction)}`)
    .join(", ");

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function collationLocale(raw: RawIndex): string | null {
  const collation = raw.collation;
  return isRecord(collation) && typeof collation.locale === "string" ? collation.locale : null;
}

/** Which aspects of an existing index differ from a required one (names only). */
function differences(existing: RawIndex, required: RequiredIndex): string[] {
  const diff: string[] = [];
  if (existing.name !== required.name) diff.push("name");
  if (!sameJson(existing.key, required.key)) diff.push("keys");
  if ((existing.unique === true) !== required.unique) diff.push("unique");
  if (existing.sparse === true) diff.push("sparse");
  if (typeof existing.expireAfterSeconds === "number") diff.push("ttl");
  if (collationLocale(existing) !== null) diff.push("collation");
  if (!sameJson(existing.partialFilterExpression ?? null, required.partialFilterExpression ?? null)) diff.push("partialFilter");
  return diff;
}

export interface IndexAssessment {
  summaries: IndexSummary[];
  requiredStatus: InspectionReport["requiredIndexes"];
  findings: Finding[];
}

/** Compares the existing indexes with the contract's required ones (§6.1). Never proposes dropping anything. */
export function assessIndexes(existing: readonly RawIndex[]): IndexAssessment {
  const findings: Finding[] = [];
  const summaries: IndexSummary[] = [];
  const matched = new Set<string>();

  for (const raw of existing) {
    const base = {
      name: raw.name,
      keys: formatKeys(raw.key),
      unique: raw.unique === true,
      sparse: raw.sparse === true,
      ttlSeconds: typeof raw.expireAfterSeconds === "number" ? raw.expireAfterSeconds : null,
      partialFilter: raw.partialFilterExpression === undefined ? null : sanitizeFilter(raw.partialFilterExpression),
      collationLocale: collationLocale(raw),
    };

    if (raw.name === "_id_") {
      summaries.push({ ...base, classification: "built-in" });
      continue;
    }

    const required = REQUIRED_USER_INDEXES.find((r) => r.name === raw.name || sameJson(r.key, raw.key));
    if (required) {
      const diff = differences(raw, required);
      if (diff.length === 0) {
        matched.add(required.name);
        summaries.push({ ...base, classification: "required-compatible" });
      } else {
        matched.add(required.name);
        summaries.push({ ...base, classification: "required-conflict" });
        findings.push({
          code: "INDEX_CONFLICT",
          severity: "blocking",
          message: `Index "${raw.name}" (${base.keys}) clashes with the required index "${required.name}": it differs in ${diff.join(", ")}. Creating the required index would fail.`,
        });
      }
      continue;
    }

    summaries.push({ ...base, classification: "extra" });
    if (base.ttlSeconds !== null) {
      findings.push({
        code: "INDEX_TTL_ON_USERS",
        severity: "blocking",
        message: `Index "${raw.name}" (${base.keys}) is a TTL index: MongoDB would delete matching users automatically, including new ones.`,
      });
    } else if (base.unique && !base.sparse && base.partialFilter === null) {
      findings.push({
        code: "INDEX_UNIQUE_OTHER",
        severity: "blocking",
        message: `Index "${raw.name}" (${base.keys}) is unique on a field the contract does not use: every new user lacking that field would collide on null after the first.`,
      });
    } else if (base.unique) {
      findings.push({
        code: "INDEX_UNIQUE_OTHER_PARTIAL",
        severity: "review",
        message: `Index "${raw.name}" (${base.keys}) is unique (sparse or partial) on a field the contract does not use; check that new users cannot violate it.`,
      });
    } else if (base.collationLocale !== null) {
      findings.push({
        code: "INDEX_COLLATION_OTHER",
        severity: "review",
        message: `Index "${raw.name}" (${base.keys}) uses a collation; it is unrelated to the contract's indexes but should be understood.`,
      });
    } else {
      findings.push({
        code: "INDEX_EXTRA",
        severity: "info",
        message: `Index "${raw.name}" (${base.keys}) is not part of the contract and does not conflict with it.`,
      });
    }
  }

  const requiredStatus = REQUIRED_USER_INDEXES.map((required) => {
    const summary = summaries.find((s) => s.classification !== "built-in" && (s.name === required.name || s.keys === formatKeys(required.key)));
    const status: "missing" | "present-compatible" | "conflict" = !summary
      ? "missing"
      : summary.classification === "required-compatible"
        ? "present-compatible"
        : "conflict";
    if (status === "missing") {
      findings.push({
        code: "INDEX_MISSING",
        severity: "info",
        message: `Required index "${required.name}" (${formatKeys(required.key)}) does not exist yet; it would be created by the later, explicit, create-only command.`,
      });
    }
    return { name: required.name, keys: formatKeys(required.key), status };
  });

  return { summaries, requiredStatus, findings };
}

export interface CensusRow {
  field: string;
  type: string;
  documents: number;
}

/** Turns the server-side census into per-field summaries and findings. */
export function assessFields(rows: readonly CensusRow[], documentCount: number): { fields: FieldSummary[]; findings: Finding[] } {
  const byField = new Map<string, Record<string, number>>();
  for (const { field, type, documents } of rows) {
    const types = byField.get(field) ?? {};
    types[type] = (types[type] ?? 0) + documents;
    byField.set(field, types);
  }

  const findings: Finding[] = [];
  const fields: FieldSummary[] = [...byField.entries()]
    .map(([name, types]) => {
      const expectedTypes = EXPECTED_USER_FIELDS[name] ?? null;
      const typesMatch = expectedTypes === null ? null : Object.keys(types).every((t) => expectedTypes.includes(t));
      return {
        name,
        types,
        presentIn: Object.values(types).reduce((sum, n) => sum + n, 0),
        expected: expectedTypes !== null,
        expectedTypes: expectedTypes === null ? null : [...expectedTypes],
        typesMatch,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  if (documentCount === 0) return { fields, findings };

  const mismatched = fields.filter((f) => f.typesMatch === false).map((f) => f.name);
  if (mismatched.length > 0) {
    findings.push({
      code: "FIELD_TYPE_MISMATCH",
      severity: "review",
      message: `Fields whose BSON type differs from the contract: ${mismatched.join(", ")}.`,
    });
  }
  const unknown = fields.filter((f) => !f.expected).map((f) => f.name);
  if (unknown.length > 0) {
    findings.push({
      code: "FIELD_UNKNOWN",
      severity: "info",
      message: `Fields the contract does not define (legacy fields): ${unknown.join(", ")}.`,
    });
  }
  const absent = Object.keys(EXPECTED_USER_FIELDS).filter((name) => !byField.has(name));
  if (absent.length > 0) {
    findings.push({
      code: "FIELD_EXPECTED_ABSENT",
      severity: "info",
      message: `Contract fields not present in the sampled documents: ${absent.join(", ")}.`,
    });
  }
  return { fields, findings };
}

export function assessCollection(info: CollectionInfo): { options: InspectionReport["collectionOptions"]; findings: Finding[] } {
  const findings: Finding[] = [];
  const validator = isRecord(info.options.validator) ? info.options.validator : null;
  const jsonSchema = validator && isRecord(validator.$jsonSchema) ? validator.$jsonSchema : null;
  const names = new Set<string>();
  if (jsonSchema) {
    if (Array.isArray(jsonSchema.required)) jsonSchema.required.forEach((n) => typeof n === "string" && names.add(n));
    if (isRecord(jsonSchema.properties)) Object.keys(jsonSchema.properties).forEach((n) => names.add(n));
  }
  const locale = isRecord(info.options.collation) && typeof info.options.collation.locale === "string" ? info.options.collation.locale : null;

  const options = {
    capped: info.options.capped === true,
    hasValidator: validator !== null,
    validatorFieldNames: [...names].sort(),
    validationLevel: typeof info.options.validationLevel === "string" ? info.options.validationLevel : null,
    validationAction: typeof info.options.validationAction === "string" ? info.options.validationAction : null,
    collationLocale: locale,
  };

  if (info.type !== "collection") {
    findings.push({ code: "COLLECTION_NOT_A_COLLECTION", severity: "blocking", message: `"${info.name}" is of type "${info.type}", not an ordinary collection: it cannot hold the new users.` });
  }
  if (options.capped) {
    findings.push({ code: "COLLECTION_CAPPED", severity: "blocking", message: "The collection is capped: documents cannot be removed or grown, and old ones are discarded automatically." });
  }
  if (options.hasValidator) {
    findings.push({
      code: "COLLECTION_HAS_VALIDATOR",
      severity: "review",
      message: `The collection enforces a document validator (level ${options.validationLevel ?? "default"}, action ${options.validationAction ?? "default"}); new users that do not satisfy it would be rejected. Fields it mentions: ${options.validatorFieldNames.join(", ") || "(none listed)"}.`,
    });
  }
  if (options.collationLocale !== null) {
    findings.push({ code: "COLLECTION_HAS_COLLATION", severity: "review", message: "The collection has a default collation; uniqueness and lookups on `email` would follow it." });
  }
  return { options, findings };
}

export function assessData(checks: DataChecks, documentCount: number): Finding[] {
  const findings: Finding[] = [];
  const withoutMarker = documentCount - checks.docsWithSchemaVersionOne;

  if (documentCount > 0) {
    findings.push({
      code: "LEGACY_DATA_PRESENT",
      severity: "review",
      message: `${documentCount} document(s) exist; ${withoutMarker} do not carry the Sprint 1 marker (schemaVersion = 1). Under rule R-DB3 they are legacy: never modified, deleted or returned. The owner must confirm they are meant to coexist with the new users.`,
    });
  }
  if (checks.docsWithSchemaVersionOne > 0) {
    findings.push({
      code: "SCHEMA_VERSION_PRESENT",
      severity: "review",
      message: `${checks.docsWithSchemaVersionOne} document(s) already carry schemaVersion = 1, the marker reserved for documents written by the Sprint 1 models; nothing of this project has written users yet.`,
    });
  }
  if (checks.emailExactDuplicateGroups > 0) {
    findings.push({ code: "EMAIL_DUPLICATES", severity: "blocking", message: `${checks.emailExactDuplicateGroups} email value(s) occur more than once: the required unique index on email cannot be created.` });
  }
  if (checks.emailAbsentOrNull > 1) {
    findings.push({ code: "EMAIL_MISSING_MULTIPLE", severity: "blocking", message: `${checks.emailAbsentOrNull} documents have no email: a unique index treats them all as null, so it cannot be created.` });
  } else if (checks.emailAbsentOrNull === 1) {
    findings.push({ code: "EMAIL_MISSING_ONE", severity: "review", message: "One document has no email: it would occupy the single null slot of the unique email index." });
  }
  if (checks.emailNotString > 0) {
    findings.push({ code: "EMAIL_NOT_STRING", severity: "review", message: `${checks.emailNotString} document(s) have an email that is not a string.` });
  }
  if (checks.emailNotLowercase > 0) {
    findings.push({ code: "EMAIL_NOT_LOWERCASE", severity: "review", message: `${checks.emailNotLowercase} email(s) contain upper-case letters; the contract stores lower-case emails, so the same address could exist twice.` });
  }
  if (checks.emailCaseInsensitiveDuplicateGroups > checks.emailExactDuplicateGroups) {
    findings.push({ code: "EMAIL_CASE_DUPLICATES", severity: "review", message: "Some emails differ only in letter case; after normalisation they would collide." });
  }
  for (const [field, distribution] of [["role", checks.role], ["status", checks.status]] as const) {
    if (distribution.other > 0) {
      findings.push({ code: `${field.toUpperCase()}_OTHER_VALUES`, severity: "review", message: `${distribution.other} document(s) hold a ${field} value outside the contract's allowed set.` });
    }
  }
  return findings;
}

export function deriveVerdict(findings: readonly Finding[]): Verdict {
  if (findings.some((f) => f.severity === "blocking")) return "BLOCKED";
  if (findings.some((f) => f.severity === "review")) return "REVIEW_REQUIRED";
  return "READY";
}

// ---------------------------------------------------------------- database-facing part

const bucketCounts = (rows: Array<Record<string, unknown>>, allowed: readonly string[]): EnumDistribution => {
  const distribution: EnumDistribution = { allowed: Object.fromEntries(allowed.map((v) => [v, 0])), other: 0 };
  for (const row of rows) {
    const value = row._id;
    const documents = Number(row.n ?? 0);
    if (typeof value === "string" && allowed.includes(value)) distribution.allowed[value] = (distribution.allowed[value] ?? 0) + documents;
    else distribution.other += documents;
  }
  return distribution;
};

async function runDataChecks(db: InspectableDb, collection: string): Promise<DataChecks> {
  const first = async (pipeline: Record<string, unknown>[], key: string): Promise<number> => {
    const rows = await db.aggregate(collection, pipeline);
    return Number(rows[0]?.[key] ?? 0);
  };

  const [docsWithSchemaVersion, docsWithSchemaVersionOne, versionRows, roleRows, statusRows] = await Promise.all([
    db.count(collection, { schemaVersion: { $exists: true } }),
    db.count(collection, { schemaVersion: 1 }),
    db.aggregate(collection, [
      { $match: { schemaVersion: { $type: ["int", "long", "double"] } } },
      { $group: { _id: "$schemaVersion", n: { $sum: 1 } } },
      { $limit: 10 },
    ]),
    db.aggregate(collection, [{ $group: { _id: "$role", n: { $sum: 1 } } }, { $limit: 1000 }]),
    db.aggregate(collection, [{ $group: { _id: "$status", n: { $sum: 1 } } }, { $limit: 1000 }]),
  ]);

  const [emailAbsentOrNull, emailNotString, emailNotLowercase, exactGroups, ciGroups] = await Promise.all([
    db.count(collection, { email: null }),
    db.count(collection, { email: { $exists: true, $ne: null, $not: { $type: "string" } } }),
    first(
      [
        { $match: { email: { $type: "string" } } },
        { $match: { $expr: { $ne: ["$email", { $toLower: "$email" }] } } },
        { $count: "n" },
      ],
      "n",
    ),
    first(
      [
        { $match: { email: { $type: "string" } } },
        { $group: { _id: "$email", n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: "n" },
      ],
      "n",
    ),
    first(
      [
        { $match: { email: { $type: "string" } } },
        { $group: { _id: { $toLower: "$email" }, n: { $sum: 1 } } },
        { $match: { n: { $gt: 1 } } },
        { $count: "n" },
      ],
      "n",
    ),
  ]);

  return {
    docsWithSchemaVersion,
    docsWithSchemaVersionOne,
    schemaVersionValues: versionRows
      .filter((row) => typeof row._id === "number")
      .map((row) => ({ value: row._id as number, documents: Number(row.n ?? 0) }))
      .sort((a, b) => a.value - b.value),
    role: bucketCounts(roleRows, ENUM_FIELDS.role ?? []),
    status: bucketCounts(statusRows, ENUM_FIELDS.status ?? []),
    emailAbsentOrNull,
    emailNotString,
    emailNotLowercase,
    emailExactDuplicateGroups: exactGroups,
    emailCaseInsensitiveDuplicateGroups: ciGroups,
  };
}

/** Runs the whole inspection. Read-only by construction (see `InspectableDb`). */
export async function inspectUsersCollection(
  db: InspectableDb,
  collection: string = USERS_COLLECTION,
): Promise<InspectionReport> {
  const findings: Finding[] = [];
  const [server, collections] = await Promise.all([db.serverInfo(), db.listCollections()]);
  const usersInfo = collections.find((c) => c.name === collection);

  if (!server.replicaSet) {
    findings.push({
      code: "NO_REPLICA_SET",
      severity: "info",
      message: "The server is standalone (no replica set): multi-document transactions are unavailable, which is what contract §2.9 already assumes.",
    });
  }

  const relatedCollections = await Promise.all(
    RELATED_COLLECTIONS.map(async (name) => {
      const exists = collections.some((c) => c.name === name);
      return { name, exists, documentCount: exists ? await db.count(name) : null };
    }),
  );
  for (const related of relatedCollections) {
    if (related.exists && (related.documentCount ?? 0) > 0) {
      findings.push({ code: "RELATED_COLLECTION_HAS_DATA", severity: "review", message: `Collection "${related.name}" already exists with ${related.documentCount} document(s); a Sprint 1 model would share it.` });
    } else if (related.exists) {
      findings.push({ code: "RELATED_COLLECTION_EXISTS", severity: "info", message: `Collection "${related.name}" already exists and is empty.` });
    }
  }

  if (!usersInfo) {
    findings.push({ code: "COLLECTION_ABSENT", severity: "info", message: `The collection "${collection}" does not exist in database "${db.databaseName}". Nothing can conflict; it would be created by the later, explicit step.` });
    const verdict = deriveVerdict(findings);
    return {
      database: db.databaseName,
      collection,
      server,
      collectionExists: false,
      collectionType: null,
      collectionOptions: { capped: false, hasValidator: false, validatorFieldNames: [], validationLevel: null, validationAction: null, collationLocale: null },
      documentCount: 0,
      indexes: [],
      requiredIndexes: REQUIRED_USER_INDEXES.map((r) => ({ name: r.name, keys: formatKeys(r.key), status: "missing" as const })),
      sample: { size: 0, basis: "no collection", fields: [] },
      dataChecks: null,
      relatedCollections,
      findings,
      verdict,
      readyForModelCreation: verdict === "READY",
    };
  }

  const collectionAssessment = assessCollection(usersInfo);
  findings.push(...collectionAssessment.findings);

  const documentCount = await db.count(collection);
  const indexAssessment = assessIndexes(await db.indexes(collection));
  findings.push(...indexAssessment.findings);

  let sampleSize = 0;
  let census: CensusRow[] = [];
  if (documentCount > 0) {
    sampleSize = Math.min(documentCount, SAMPLE_SIZE);
    const rows = await db.aggregate(collection, [
      { $limit: SAMPLE_SIZE },
      { $project: { fields: { $map: { input: { $objectToArray: "$$ROOT" }, as: "f", in: { k: "$$f.k", t: { $type: "$$f.v" } } } } } },
      { $unwind: "$fields" },
      { $group: { _id: { k: "$fields.k", t: "$fields.t" }, n: { $sum: 1 } } },
    ]);
    census = rows.map((row) => {
      const id = row._id as { k: string; t: string };
      return { field: id.k, type: id.t, documents: Number(row.n ?? 0) };
    });
  }
  const fieldAssessment = assessFields(census, documentCount);
  findings.push(...fieldAssessment.findings);

  let dataChecks: DataChecks | null = null;
  if (documentCount > 0 && documentCount <= MAX_FULL_SCAN_DOCUMENTS) {
    dataChecks = await runDataChecks(db, collection);
    findings.push(...assessData(dataChecks, documentCount));
  } else if (documentCount > MAX_FULL_SCAN_DOCUMENTS) {
    findings.push({ code: "DATA_CHECKS_SKIPPED_LARGE", severity: "review", message: `The collection has more than ${MAX_FULL_SCAN_DOCUMENTS} documents: whole-collection checks (duplicates, missing emails) were skipped and must be run deliberately.` });
  }

  const verdict = deriveVerdict(findings);
  return {
    database: db.databaseName,
    collection,
    server,
    collectionExists: true,
    collectionType: usersInfo.type,
    collectionOptions: collectionAssessment.options,
    documentCount,
    indexes: indexAssessment.summaries,
    requiredIndexes: indexAssessment.requiredStatus,
    sample: { size: sampleSize, basis: `first ${SAMPLE_SIZE} documents in natural order; types computed by the server`, fields: fieldAssessment.fields },
    dataChecks,
    relatedCollections,
    findings,
    verdict,
    readyForModelCreation: verdict === "READY",
  };
}

// ---------------------------------------------------------------- presentation

/** Plain-text report. Contains counts, names and type names only. */
export function formatReport(report: InspectionReport): string {
  const out: string[] = [];
  const line = (text = "") => out.push(text);

  line(`Inspection of ${report.database}.${report.collection} (read-only)`);
  line(`Server: MongoDB ${report.server.version}, ${report.server.replicaSet ? "replica set" : "standalone"}`);
  line();
  line(`Collection exists: ${report.collectionExists ? "yes" : "NO"}${report.collectionType ? ` (type: ${report.collectionType})` : ""}`);
  line(`Document count: ${report.documentCount}`);
  if (report.collectionExists) {
    const o = report.collectionOptions;
    line(`Options: capped=${o.capped}, validator=${o.hasValidator}${o.hasValidator ? ` (level ${o.validationLevel ?? "default"}, action ${o.validationAction ?? "default"}; fields: ${o.validatorFieldNames.join(", ") || "none listed"})` : ""}, collation=${o.collationLocale ?? "none"}`);
  }
  line();
  line("Indexes:");
  if (report.indexes.length === 0) line("  (none)");
  for (const index of report.indexes) {
    const flags = [index.unique && "unique", index.sparse && "sparse", index.ttlSeconds !== null && `ttl=${index.ttlSeconds}s`, index.partialFilter !== null && `partial=${JSON.stringify(index.partialFilter)}`, index.collationLocale && `collation=${index.collationLocale}`].filter(Boolean);
    line(`  - ${index.name}  [${index.keys}]  ${flags.join(" ") || "plain"}  => ${index.classification}`);
  }
  line("Required by the contract:");
  for (const required of report.requiredIndexes) line(`  - ${required.name}  [${required.keys}]  => ${required.status}`);
  line();
  line(`Field census (${report.sample.size} sampled document(s); ${report.sample.basis}):`);
  if (report.sample.fields.length === 0) line("  (no documents)");
  for (const field of report.sample.fields) {
    const types = Object.entries(field.types).map(([type, n]) => `${type}×${n}`).join(", ");
    const note = field.expected ? (field.typesMatch ? "matches the contract" : `CONTRACT EXPECTS ${field.expectedTypes?.join("|")}`) : "not in the contract";
    line(`  - ${field.name}: ${types}  (${note})`);
  }
  if (report.dataChecks) {
    const d = report.dataChecks;
    line();
    line("Whole-collection checks (counts only):");
    line(`  schemaVersion: present in ${d.docsWithSchemaVersion}, equal to 1 in ${d.docsWithSchemaVersionOne}${d.schemaVersionValues.length ? `; numeric values: ${d.schemaVersionValues.map((v) => `${v.value}×${v.documents}`).join(", ")}` : ""}`);
    line(`  role: ${Object.entries(d.role.allowed).map(([k, n]) => `${k}=${n}`).join(", ")}, other=${d.role.other}`);
    line(`  status: ${Object.entries(d.status.allowed).map(([k, n]) => `${k}=${n}`).join(", ")}, other=${d.status.other}`);
    line(`  email: absent/null=${d.emailAbsentOrNull}, not a string=${d.emailNotString}, not lower-case=${d.emailNotLowercase}, duplicated values=${d.emailExactDuplicateGroups}, duplicated ignoring case=${d.emailCaseInsensitiveDuplicateGroups}`);
  }
  line();
  line("Related collections the Sprint 1 models would use:");
  for (const related of report.relatedCollections) line(`  - ${related.name}: ${related.exists ? `exists, ${related.documentCount} document(s)` : "does not exist"}`);
  line();
  line("Findings:");
  if (report.findings.length === 0) line("  (none)");
  for (const finding of report.findings) line(`  [${finding.severity.toUpperCase()}] ${finding.code}: ${finding.message}`);
  line();
  line(`VERDICT: ${report.verdict}${report.readyForModelCreation ? " (safe to create models)" : " (owner review required before any model touches this collection)"}`);
  return out.join("\n");
}

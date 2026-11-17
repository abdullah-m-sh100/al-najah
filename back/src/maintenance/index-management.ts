import { AUTH_INDEXES, toSchemaIndexArgs, type CollectionIndexes, type IndexSpec } from "../modules/auth/auth-indexes.js";
import { inspectUsersCollection } from "./users-inspection.js";
import type { InspectableDb, RawIndex } from "./readonly-db.js";

/**
 * Safe, idempotent index management for the three authentication collections (contract §6.5, R-DB2, R-DB4).
 *
 * Planning is READ-ONLY (it only needs an {@link InspectableDb}). Execution only ever CREATES a missing index:
 * it has no code path that drops or alters one, and it changes nothing at all when a required index already
 * exists with different options or when the users data would block a unique index.
 */

export type IndexState = "exists" | "missing" | "conflict";

export interface IndexPlanItem {
  collection: string;
  name: string;
  keys: string;
  state: IndexState;
  /** Why the state is `conflict` (names and option names only, never values from documents). */
  reason?: string;
}

export interface CollectionPlan {
  collection: string;
  exists: boolean;
  documentCount: number;
  items: IndexPlanItem[];
}

export interface IndexPlan {
  database: string;
  collections: CollectionPlan[];
  counts: { exists: number; missing: number; conflict: number };
  /** Everything that forbids running the plan, in plain words. Empty when it can run. */
  blockers: string[];
  canExecute: boolean;
}

/** The single write operation this module can perform. */
export interface IndexWriter {
  createIndex(collection: string, key: Record<string, 1 | -1>, options: Record<string, unknown>): Promise<void>;
}

/** Index options MongoDB reports that need no comparison. Any other option makes an existing index "different". */
const NEUTRAL_OPTIONS = new Set(["v", "key", "name", "ns", "background"]);
const COMPARED_OPTIONS = new Set(["unique", "sparse", "partialFilterExpression", "expireAfterSeconds"]);

const keyText = (key: Record<string, unknown>): string =>
  Object.entries(key)
    .map(([field, direction]) => `${field}:${String(direction)}`)
    .join(", ");

const sameKey = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => keyText(a) === keyText(b);

/** Deterministic text for a filter, with object keys sorted, so equal filters compare equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

/** `null` when an existing index is exactly what the spec asks for, otherwise a description of the difference. */
export function describeIndexMismatch(existing: RawIndex, spec: IndexSpec): string | null {
  if (!sameKey(existing.key, spec.key)) return `an index named "${spec.name}" exists on other keys (${keyText(existing.key)})`;
  if (existing.name !== spec.name) return `the same keys are already indexed under another name ("${existing.name}")`;

  const differences: string[] = [];
  if (Boolean(existing.unique) !== Boolean(spec.unique)) differences.push("unique");
  if (existing.sparse) differences.push("sparse");
  if (canonical(existing.partialFilterExpression) !== canonical(spec.partialFilterExpression)) differences.push("partialFilterExpression");
  if (existing.expireAfterSeconds !== spec.expireAfterSeconds) differences.push("expireAfterSeconds");
  for (const option of Object.keys(existing)) {
    if (!NEUTRAL_OPTIONS.has(option) && !COMPARED_OPTIONS.has(option)) differences.push(option);
  }
  return differences.length === 0 ? null : `the existing index differs in: ${differences.join(", ")}`;
}

export function classifyIndex(existing: readonly RawIndex[], spec: IndexSpec): { state: IndexState; reason?: string } {
  const related = existing.find((index) => index.name === spec.name || sameKey(index.key, spec.key));
  if (!related) return { state: "missing" };
  const mismatch = describeIndexMismatch(related, spec);
  return mismatch === null ? { state: "exists" } : { state: "conflict", reason: mismatch };
}

/** Findings of the users inspection that are not about the users collection itself, or are not decisions. */
const IGNORED_FINDINGS = /^(RELATED_COLLECTION_|INDEX_MISSING|NO_REPLICA_SET)/;

/**
 * Builds the plan. Reads only: collection list, index lists, document counts, and the same read-only
 * inspection the owner reviews before any index is created (R-DB1).
 */
export async function planIndexes(db: InspectableDb, definitions: readonly CollectionIndexes[] = AUTH_INDEXES): Promise<IndexPlan> {
  const present = new Map((await db.listCollections()).map((info) => [info.name, info]));
  const collections: CollectionPlan[] = [];
  const blockers: string[] = [];

  for (const definition of definitions) {
    const info = present.get(definition.collection);
    if (info && info.type !== "collection") {
      blockers.push(`"${definition.collection}" exists but is a ${info.type}, not an ordinary collection.`);
    }
    // Options that silently change how the new documents or indexes behave: a capped collection discards
    // documents (sessions would vanish), a validator may reject them, a default collation changes uniqueness.
    if (info?.options.capped === true) blockers.push(`"${definition.collection}" is a capped collection.`);
    if (info && info.options.validator !== undefined) blockers.push(`"${definition.collection}" has a document validator.`);
    if (info && info.options.collation !== undefined) blockers.push(`"${definition.collection}" has a default collation.`);
    const existing = info ? await db.indexes(definition.collection) : [];
    const documentCount = info ? await db.count(definition.collection) : 0;

    collections.push({
      collection: definition.collection,
      exists: Boolean(info),
      documentCount,
      items: definition.indexes.map((spec) => ({
        collection: definition.collection,
        name: spec.name,
        keys: keyText(spec.key),
        ...classifyIndex(existing, spec),
      })),
    });
  }

  const items = collections.flatMap((collection) => collection.items);
  const counts = {
    exists: items.filter((item) => item.state === "exists").length,
    missing: items.filter((item) => item.state === "missing").length,
    conflict: items.filter((item) => item.state === "conflict").length,
  };
  for (const item of items.filter((candidate) => candidate.state === "conflict")) {
    blockers.push(`${item.collection}.${item.name}: ${item.reason ?? "conflict"}`);
  }

  // Data checks apply to `users` only (duplicate or missing emails would make the unique index impossible,
  // legacy-looking data needs the owner's review). Whatever is not "info" stops execution. They are about the UNIQUE
  // users indexes, so they run only when this plan contains one: a plan for another collection (e.g. `--scope groups`)
  // and a plan of non-unique users indexes only (`--scope directory`, Sprint 4.5 P1) are not blocked by findings about
  // user data they do not constrain (S3-UNIFIED-02).
  const plansUniqueUserIndex = definitions.some(
    (definition) => definition.collection === "users" && definition.indexes.some((spec) => spec.unique === true),
  );
  if (present.has("users") && plansUniqueUserIndex) {
    const inspection = await inspectUsersCollection(db);
    for (const finding of inspection.findings) {
      if (finding.severity !== "info" && !IGNORED_FINDINGS.test(finding.code)) {
        blockers.push(`users inspection ${finding.code} (${finding.severity}): ${finding.message}`);
      }
    }
  }

  return { database: db.databaseName, collections, counts, blockers, canExecute: blockers.length === 0 };
}

export interface ExecutionResult {
  created: string[];
  alreadyPresent: string[];
  failed: { index: string; reason: string } | null;
}

/**
 * Creates the missing indexes of a plan that can run. Existing indexes are never touched. A plan with any
 * blocker or conflict creates nothing. If one creation fails the run stops there and reports what it had
 * already created (an index is never removed).
 */
export async function executePlan(
  plan: IndexPlan,
  writer: IndexWriter,
  definitions: readonly CollectionIndexes[] = AUTH_INDEXES,
): Promise<ExecutionResult> {
  if (!plan.canExecute) throw new Error("The plan has blockers; nothing was created.");

  const result: ExecutionResult = { created: [], alreadyPresent: [], failed: null };
  for (const definition of definitions) {
    const collectionPlan = plan.collections.find((candidate) => candidate.collection === definition.collection);
    for (const spec of definition.indexes) {
      const label = `${definition.collection}.${spec.name}`;
      const state = collectionPlan?.items.find((item) => item.name === spec.name)?.state;
      if (state === "exists") {
        result.alreadyPresent.push(label);
        continue;
      }
      const [key, options] = toSchemaIndexArgs(spec);
      try {
        await writer.createIndex(definition.collection, key, options);
        result.created.push(label);
      } catch (error) {
        // The reason is the server's message about the index; it contains no document values.
        result.failed = { index: label, reason: error instanceof Error ? error.message : "unknown error" };
        return result;
      }
    }
  }
  return result;
}

export function formatPlan(plan: IndexPlan, mode: "preview" | "execute"): string {
  const lines: string[] = [];
  lines.push(`Index plan for database "${plan.database}" (${mode === "preview" ? "PREVIEW, read-only" : "EXECUTE"})`);
  for (const collection of plan.collections) {
    lines.push("");
    lines.push(`${collection.collection}: ${collection.exists ? `exists, ${collection.documentCount} document(s)` : "does not exist yet"}`);
    for (const item of collection.items) {
      lines.push(`  - ${item.name}  [${item.keys}]  => ${item.state.toUpperCase()}${item.reason ? ` (${item.reason})` : ""}`);
    }
  }
  lines.push("");
  lines.push(`Summary: ${plan.counts.exists} present, ${plan.counts.missing} to create, ${plan.counts.conflict} conflicting`);
  if (plan.blockers.length > 0) {
    lines.push("BLOCKERS (nothing will be created):");
    for (const blocker of plan.blockers) lines.push(`  ! ${blocker}`);
  } else if (plan.counts.missing === 0) {
    lines.push("Nothing to do: every required index already exists.");
  } else if (mode === "preview") {
    lines.push("Preview only: nothing was changed. Re-run with --execute to create the missing indexes.");
  }
  return lines.join("\n");
}

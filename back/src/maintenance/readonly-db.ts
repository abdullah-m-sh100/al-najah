import type { Connection } from "mongoose";

/**
 * A deliberately tiny, READ-ONLY window onto a database, used by the inspection tooling (task T-5a).
 *
 * The interface has no way to insert, update, delete, create or remove anything. The one open-ended
 * method, `aggregate`, only accepts pipelines that pass {@link assertReadOnlyPipeline}: a fixed list of
 * harmless stages, and none of the operators that can write or run server-side JavaScript.
 */

export interface CollectionInfo {
  name: string;
  type: string;
  options: Record<string, unknown>;
}

export interface RawIndex {
  name: string;
  key: Record<string, unknown>;
  [option: string]: unknown;
}

export interface InspectableDb {
  readonly databaseName: string;
  listCollections(): Promise<CollectionInfo[]>;
  count(collection: string, filter?: Record<string, unknown>): Promise<number>;
  indexes(collection: string): Promise<RawIndex[]>;
  aggregate(collection: string, pipeline: Record<string, unknown>[]): Promise<Record<string, unknown>[]>;
  serverInfo(): Promise<{ version: string; replicaSet: boolean }>;
}

const ALLOWED_STAGES = new Set(["$match", "$limit", "$project", "$group", "$unwind", "$count", "$sort", "$addFields"]);
/** Operators that can write, or execute JavaScript on the server, wherever they appear in a pipeline. */
const FORBIDDEN_OPERATORS = new Set(["$out", "$merge", "$function", "$accumulator", "$where"]);

function assertNoForbiddenOperator(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertNoForbiddenOperator);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (FORBIDDEN_OPERATORS.has(key)) throw new Error(`Read-only inspection refuses the operator ${key}`);
      assertNoForbiddenOperator(inner);
    }
  }
}

/** Throws unless every stage is on the allow-list and no forbidden operator appears anywhere. */
export function assertReadOnlyPipeline(pipeline: ReadonlyArray<Record<string, unknown>>): void {
  for (const stage of pipeline) {
    const names = Object.keys(stage);
    const [name] = names;
    if (names.length !== 1 || name === undefined || !ALLOWED_STAGES.has(name)) {
      throw new Error(`Read-only inspection refuses the pipeline stage ${names.join(",") || "(empty)"}`);
    }
    assertNoForbiddenOperator(stage);
  }
}

const COMMAND_TIME_LIMIT_MS = 30_000;

/** Wraps an open Mongoose connection. Nothing it exposes can change data. */
export function readOnlyFromConnection(connection: Connection): InspectableDb {
  const db = connection.db;
  if (!db) throw new Error("The database connection is not open");

  return {
    databaseName: db.databaseName,

    async listCollections() {
      const found = await db.listCollections({}).toArray();
      return found.map((item) => ({
        name: item.name,
        type: item.type ?? "collection",
        options: ((item as { options?: Record<string, unknown> }).options ?? {}) as Record<string, unknown>,
      }));
    },

    count(collection, filter = {}) {
      return db.collection(collection).countDocuments(filter, { maxTimeMS: COMMAND_TIME_LIMIT_MS });
    },

    async indexes(collection) {
      return (await db.collection(collection).indexes()) as RawIndex[];
    },

    async aggregate(collection, pipeline) {
      assertReadOnlyPipeline(pipeline);
      return db
        .collection(collection)
        .aggregate(pipeline, { maxTimeMS: COMMAND_TIME_LIMIT_MS, allowDiskUse: false })
        .toArray();
    },

    async serverInfo() {
      const [build, hello] = await Promise.all([
        db.admin().command({ buildInfo: 1 }),
        db.admin().command({ hello: 1 }),
      ]);
      return { version: String(build.version ?? "unknown"), replicaSet: Boolean(hello.setName) };
    },
  };
}

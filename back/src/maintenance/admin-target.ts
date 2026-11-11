/**
 * The target guard of the first-admin command (T-11). Deliberately free of models and configuration imports, so a
 * refused command stops before it loads anything or opens a connection.
 */

// ── target safety ──────────────────────────────────────────────────────────────────────────────────────────

export class BootstrapRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BootstrapRefusal";
  }
}

const VALID_DATABASE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;

export interface TargetDecision {
  databaseName: string;
  /** True when a person must also type the database name at the terminal before anything is written. */
  needsTypedConfirmation: boolean;
  /** Whether the password may come from the one-time environment variable (test databases only). */
  allowEnvPassword: boolean;
}

/**
 * The guard in front of every execution. A dry run reads only and is allowed on any valid name. An execution on a
 * `*_test` database is allowed; on any other database it needs `--confirm-database <exact name>` AND the name typed
 * again at an interactive terminal (a flag alone is never enough), and in production also `--allow-production`
 * (contract §2.8).
 */
export function decideTarget(input: {
  databaseName: string | null;
  execute: boolean;
  confirmDatabase: string | null;
  allowProduction: boolean;
  nodeEnv: string | undefined;
}): TargetDecision {
  const { databaseName, execute, confirmDatabase, allowProduction, nodeEnv } = input;
  if (databaseName === null || !VALID_DATABASE_NAME.test(databaseName)) {
    throw new BootstrapRefusal("The connection string does not name a valid database: refusing to guess one.");
  }
  const isTest = databaseName.endsWith("_test");
  if (!execute) return { databaseName, needsTypedConfirmation: false, allowEnvPassword: false };
  if (nodeEnv === "production" && !allowProduction) {
    throw new BootstrapRefusal("Refusing to create an admin while NODE_ENV=production without --allow-production.");
  }
  if (!isTest && confirmDatabase !== databaseName) {
    throw new BootstrapRefusal(`Refusing to write to "${databaseName}": it is not a "*_test" database. Re-run with --confirm-database ${databaseName} from an interactive terminal.`);
  }
  return { databaseName, needsTypedConfirmation: !isTest || nodeEnv === "production", allowEnvPassword: isTest && nodeEnv !== "production" };
}

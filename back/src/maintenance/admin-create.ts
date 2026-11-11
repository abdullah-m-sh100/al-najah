import { config as loadDotenv } from "dotenv";

import { databaseNameFromUri, redactMongoUri } from "../utils/redact-uri.js";
import { BootstrapRefusal, decideTarget } from "./admin-target.js";
import { HiddenInputAborted, HiddenInputUnavailable, readHidden, readLine } from "./hidden-input.js";

/**
 * `npm run admin:create` — creates the FIRST admin account (task T-11, contract §2.8, decision D-15).
 *
 *   npm run admin:create -- --email <email> --full-name "<name>"
 *        DRY RUN (default): validates the name and email and checks the database (indexes, existing admins, email).
 *        Reads only. Asks for no password.
 *   npm run admin:create -- --email <email> --full-name "<name>" --execute
 *        creates the account on a "*_test" database.
 *   … --execute --confirm-database <exact name>
 *        required for any other database; the name must then ALSO be typed at the terminal.
 *   … --allow-production   additionally required when NODE_ENV=production (contract §2.8).
 *
 * The password is NEVER a command-line argument. It is typed twice at a non-echoing prompt. On a "*_test" database
 * only (automation, tests), it may instead come from the one-time variables ADMIN_BOOTSTRAP_PASSWORD and
 * ADMIN_BOOTSTRAP_PASSWORD_CONFIRM, which are deleted from the process environment as soon as they are read.
 * Nothing prints the password; on success the command prints only the new account's id and email.
 *
 * Exit status: 0 done / dry run ready · 1 database or unexpected error · 2 refused or invalid · 3 dry run not ready.
 */

loadDotenv({ quiet: true, ...(process.env.DOTENV_CONFIG_PATH ? { path: process.env.DOTENV_CONFIG_PATH } : {}) });

// Take the one-time password variables out of the environment FIRST, whatever happens next.
const envPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
const envConfirm = process.env.ADMIN_BOOTSTRAP_PASSWORD_CONFIRM;
delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
delete process.env.ADMIN_BOOTSTRAP_PASSWORD_CONFIRM;

const args = process.argv.slice(2);
const VALUE_FLAGS = new Set(["--email", "--full-name", "--confirm-database"]);
const KNOWN_FLAGS = new Set(["--execute", "--allow-production", ...VALUE_FLAGS]);

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

args.forEach((arg, index) => {
  if (arg.startsWith("--")) {
    const flag = arg.split("=")[0] as string;
    if (/pass(word)?|secret/i.test(flag)) fail("A password is never accepted as an argument: it is asked for at the terminal.");
    if (!KNOWN_FLAGS.has(flag)) fail(`Unknown option ${flag}. Known options: ${[...KNOWN_FLAGS].join(", ")}.`);
  } else if (!VALUE_FLAGS.has(args[index - 1] ?? "")) {
    fail("Unexpected argument (values follow --email, --full-name or --confirm-database).");
  }
});

function optionValue(name: string): string | null {
  const inline = args.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const at = args.indexOf(name);
  const next = at >= 0 ? args[at + 1] : undefined;
  return next !== undefined && !next.startsWith("--") ? next : null;
}

const execute = args.includes("--execute");
const email = optionValue("--email");
const fullName = optionValue("--full-name");
if (email === null || fullName === null) fail("--email and --full-name are required.");

const uri = process.env.MONGODB_URI?.trim();
if (!uri || !/^mongodb(\+srv)?:\/\/.+/.test(uri)) fail("MONGODB_URI is missing or is not a mongodb:// or mongodb+srv:// connection string.");

let decision: ReturnType<typeof decideTarget>;
try {
  decision = decideTarget({
    databaseName: databaseNameFromUri(uri as string),
    execute,
    confirmDatabase: optionValue("--confirm-database"),
    allowProduction: args.includes("--allow-production"),
    nodeEnv: process.env.NODE_ENV,
  });
} catch (error) {
  fail(error instanceof BootstrapRefusal ? error.message : "Refused.");
  throw error;
}

const usingEnvPassword = envPassword !== undefined || envConfirm !== undefined;
if (execute && usingEnvPassword && !decision.allowEnvPassword) {
  fail("The password variables are accepted on a \"*_test\" database only; type the password at the terminal instead.");
}

// A non-test (or production) target: a person must type the database name at a terminal. A flag alone, a script or
// a pipe cannot approve it. This happens before anything is loaded or connected.
if (execute && decision.needsTypedConfirmation) {
  let typed = "";
  try {
    typed = await readLine(`Type the database name (${decision.databaseName}) to confirm: `, process.stdin, process.stderr);
  } catch (error) {
    fail(`${error instanceof Error ? error.message : "Confirmation failed."} Nothing was written.`);
  }
  if (typed !== decision.databaseName) fail("The typed name does not match: nothing was written.");
}

const safe = (message: string): string => message.split(uri as string).join(redactMongoUri(uri as string));

// Only now load the models (they read the application configuration) and connect.
const { default: mongoose } = await import("mongoose");
const { connectDatabase, disconnectDatabase } = await import("../config/database.js");
const bootstrap = await import("./admin-bootstrap.js");
const { getPasswordHasher } = await import("../modules/auth/password-hasher.js");

let identity: { email: string; fullName: string };
try {
  identity = bootstrap.validateIdentity({ email, fullName });
} catch (error) {
  const issues = error instanceof bootstrap.AdminBootstrapError ? error.issues.map((i) => `${i.field}: ${i.code}`).join(", ") : "";
  fail(`Invalid input (${issues}).`);
  throw error;
}

console.error(`Target database: ${decision.databaseName} (${execute ? "EXECUTE" : "dry run — nothing is written"})`);

try {
  await connectDatabase(uri as string);
} catch (error) {
  fail(`Could not connect to MongoDB (${redactMongoUri(uri as string)}): ${safe(error instanceof Error ? error.message : String(error))}`, 1);
}

try {
  const store = bootstrap.createMongoAdminBootstrapStore(mongoose.connection);
  if (store.databaseName !== decision.databaseName) fail("The connected database is not the one that was checked.", 1);

  if (!execute) {
    const readiness = await bootstrap.checkReadiness(store, identity.email);
    console.log(JSON.stringify({ mode: "dry-run", database: readiness.database, ready: readiness.ready, problems: readiness.problems, indexes: readiness.indexProblems, admins: readiness.admins }));
    process.exitCode = readiness.ready ? 0 : 3;
  } else {
    let password: string;
    let confirmPassword: string;
    if (usingEnvPassword) {
      password = envPassword ?? "";
      confirmPassword = envConfirm ?? "";
    } else {
      password = await readHidden("Password (not shown): ", process.stdin, process.stderr);
      confirmPassword = await readHidden("Repeat the password: ", process.stdin, process.stderr);
    }
    const created = await bootstrap.createFirstAdmin(store, { email: identity.email, fullName: identity.fullName, password, confirmPassword }, { getPasswordHasher });
    password = "";
    confirmPassword = "";
    console.log(JSON.stringify({ created: true, id: created.id, email: created.email }));
    process.exitCode = 0;
  }
} catch (error) {
  if (error instanceof bootstrap.AdminBootstrapError) {
    const issues = error.issues.length ? ` (${error.issues.map((i) => `${i.field}: ${i.code}`).join(", ")})` : "";
    console.error(`${error.code}: ${error.message}${issues}`);
    process.exitCode = error.code === "DATABASE_ERROR" ? 1 : 2;
  } else if (error instanceof HiddenInputUnavailable || error instanceof HiddenInputAborted) {
    console.error(`${error.message} Nothing was written.`);
    process.exitCode = 2;
  } else {
    console.error(`Admin bootstrap failed: ${safe(error instanceof Error ? error.message : String(error))}`);
    process.exitCode = 1;
  }
} finally {
  await disconnectDatabase();
}

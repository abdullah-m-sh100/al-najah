import { Types, type Connection } from "mongoose";

import { SCHEMA_VERSION } from "../modules/auth/auth.constants.js";
import { adminBootstrapIdentitySchema, adminBootstrapSchema, passwordEqualsIdentity } from "../modules/auth/auth.schemas.js";
import { User } from "../modules/auth/models/user.model.js";
import type { PasswordHasher } from "../modules/auth/password-hasher.js";
import { isDuplicateKeyError, mongoRegistrationRepository } from "../modules/auth/registration.repository.js";
import { planIndexes } from "./index-management.js";
import { readOnlyFromConnection } from "./readonly-db.js";

/**
 * T-11 — creation of the FIRST admin account (contract §2.8, decision D-15). Operator-run only: nothing here is
 * reachable over HTTP and nothing calls it at start-up.
 *
 * WHAT IT CREATES: one `users` document — `role = admin`, `status = approved`, `emailVerifiedAt` set, `phone = null`,
 * `schemaVersion = 1`, the password hashed by the application's own `PasswordHasher` (Argon2id). No teacher profile.
 * Insert only: it never updates, replaces or deletes a document.
 *
 * WHEN IT REFUSES (and changes nothing): the input breaks the field rules; the required indexes are missing or
 * conflicting; ANY admin already exists (current or legacy); the email belongs to any user in any letter case
 * (legacy included); the database fails.
 *
 * WHY TWO FIRST ADMINS CANNOT BE CREATED — even by commands running at the same moment with different emails:
 * the unique email index cannot prevent that, and "check that no admin exists, then insert" is a race. The first
 * admin is therefore always inserted with the same reserved `_id` ({@link FIRST_ADMIN_ID}). `_id` is unique in every
 * MongoDB collection by construction (no extra index, no transaction, works on a standalone server), so exactly one
 * of several concurrent inserts can succeed; the others get a duplicate-key error and are reported as "an admin
 * already exists". The id is not a secret (ids never are); a session issued to an earlier holder of the id could not
 * be replayed, because sessions created before the user's `passwordChangedAt` are rejected (§2.6.1).
 *
 * Not in scope (OD-09b, still open): forced password change at first login, two-factor authentication, protection
 * of the last admin. Creating further admins is not this command's job.
 */

/** The reserved `_id` of the first admin. Only this command ever uses it. */
export const FIRST_ADMIN_ID = new Types.ObjectId("000000000000000000000001");

export type AdminBootstrapErrorCode =
  | "INVALID_INPUT"
  | "PASSWORD_MISMATCH"
  | "INDEXES_NOT_READY"
  | "ADMIN_ALREADY_EXISTS"
  | "EMAIL_ALREADY_REGISTERED"
  | "DATABASE_ERROR";

export class AdminBootstrapError extends Error {
  constructor(
    readonly code: AdminBootstrapErrorCode,
    message: string,
    /** Field names and issue codes only — never a submitted value. */
    readonly issues: Array<{ field: string; code: string }> = [],
  ) {
    super(message);
    this.name = "AdminBootstrapError";
  }
}

export interface NewAdmin {
  _id: Types.ObjectId;
  fullName: string;
  email: string;
  passwordHash: string;
  at: Date;
}

/** Everything the command needs from the database. Tests inject faults here without mocking Mongoose. */
export interface AdminBootstrapStore {
  readonly databaseName: string;
  /** Missing or conflicting authentication indexes, by `collection.name`. Empty arrays = ready. */
  indexProblems(): Promise<{ missing: string[]; conflicting: string[] }>;
  /** Admins of any status and any schema version (legacy included). */
  countAdmins(): Promise<number>;
  /** Is the reserved first-admin `_id` already used by any document? */
  firstAdminSlotTaken(): Promise<boolean>;
  /** Does any user have this email, in any letter case, current or legacy? */
  emailTaken(email: string): Promise<boolean>;
  /** Insert only. A duplicate `_id` or email must surface as MongoDB error 11000 with `keyPattern`. */
  insertAdmin(admin: NewAdmin): Promise<void>;
}

export interface Readiness {
  ready: boolean;
  database: string;
  problems: AdminBootstrapErrorCode[];
  indexProblems: { missing: string[]; conflicting: string[] };
  admins: number;
}

const issuesOf = (error: { issues: Array<{ path: PropertyKey[]; params?: unknown; code: string }> }) =>
  error.issues.map((issue) => ({
    field: issue.path.map(String).join(".") || "(root)",
    code: (issue.params as { code?: string } | undefined)?.code ?? issue.code,
  }));

/** Validates the name and the email (no password needed): used by the dry run and before any prompt. */
export function validateIdentity(input: { email: unknown; fullName: unknown }): { email: string; fullName: string } {
  const parsed = adminBootstrapIdentitySchema.safeParse(input);
  if (!parsed.success) throw new AdminBootstrapError("INVALID_INPUT", "The name or the email does not meet the rules", issuesOf(parsed.error));
  return parsed.data;
}

/** Read-only: can a first admin be created here, for this email? Never writes. */
export async function checkReadiness(store: AdminBootstrapStore, email: string): Promise<Readiness> {
  const problems: AdminBootstrapErrorCode[] = [];
  const indexProblems = await store.indexProblems();
  if (indexProblems.missing.length || indexProblems.conflicting.length) problems.push("INDEXES_NOT_READY");
  const admins = await store.countAdmins();
  if (admins > 0 || (await store.firstAdminSlotTaken())) problems.push("ADMIN_ALREADY_EXISTS");
  if (await store.emailTaken(email)) problems.push("EMAIL_ALREADY_REGISTERED");
  return { ready: problems.length === 0, database: store.databaseName, problems, indexProblems, admins };
}

export interface CreateFirstAdminDeps {
  getPasswordHasher: () => Promise<PasswordHasher>;
  now?: () => Date;
}

/**
 * Creates the first admin. `password` and `confirmPassword` are used once and never stored, logged or returned.
 * Returns only the new id and email.
 */
export async function createFirstAdmin(
  store: AdminBootstrapStore,
  input: { email: unknown; fullName: unknown; password: unknown; confirmPassword: unknown },
  deps: CreateFirstAdminDeps,
): Promise<{ id: string; email: string }> {
  // 1. Input (nothing touches the database or the hasher before it is valid).
  const parsed = adminBootstrapSchema.safeParse({ email: input.email, fullName: input.fullName, password: input.password });
  if (!parsed.success) throw new AdminBootstrapError("INVALID_INPUT", "The input does not meet the rules", issuesOf(parsed.error));
  const { email, fullName, password } = parsed.data;
  if (typeof input.confirmPassword !== "string" || input.confirmPassword !== input.password) {
    throw new AdminBootstrapError("PASSWORD_MISMATCH", "The two passwords are not identical");
  }
  if (passwordEqualsIdentity(password, email, "")) {
    throw new AdminBootstrapError("INVALID_INPUT", "The input does not meet the rules", [{ field: "password", code: "weak_password" }]);
  }

  // 2. Preconditions (read-only). They give clear answers; the atomic guarantee is step 4.
  let readiness: Readiness;
  try {
    readiness = await checkReadiness(store, email);
  } catch {
    throw new AdminBootstrapError("DATABASE_ERROR", "The database could not be read");
  }
  if (readiness.problems.includes("INDEXES_NOT_READY")) {
    throw new AdminBootstrapError("INDEXES_NOT_READY", "The required authentication indexes are missing or conflicting: run db:ensure-indexes first");
  }
  if (readiness.problems.includes("ADMIN_ALREADY_EXISTS")) throw new AdminBootstrapError("ADMIN_ALREADY_EXISTS", "An admin account already exists");
  if (readiness.problems.includes("EMAIL_ALREADY_REGISTERED")) throw new AdminBootstrapError("EMAIL_ALREADY_REGISTERED", "This email already belongs to an account");

  // 3. Hash with the application's own hasher (same parameters and NFKC as every other password).
  let passwordHash: string;
  try {
    passwordHash = await (await deps.getPasswordHasher()).hash(password);
  } catch {
    throw new AdminBootstrapError("DATABASE_ERROR", "The password could not be hashed; nothing was written");
  }

  // 4. The atomic step: insert with the reserved `_id`. Exactly one concurrent caller can win.
  const at = (deps.now ?? (() => new Date()))();
  try {
    await store.insertAdmin({ _id: FIRST_ADMIN_ID, fullName, email, passwordHash, at });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const keys = Object.keys((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {});
      if (keys.includes("email")) throw new AdminBootstrapError("EMAIL_ALREADY_REGISTERED", "This email already belongs to an account");
      throw new AdminBootstrapError("ADMIN_ALREADY_EXISTS", "An admin account already exists (another bootstrap won the race)");
    }
    throw new AdminBootstrapError("DATABASE_ERROR", "The account could not be written; nothing was created");
  }
  return { id: FIRST_ADMIN_ID.toString(), email };
}

/** The store over the application's Mongoose connection (the same models and indexes as the API). */
export function createMongoAdminBootstrapStore(connection: Connection): AdminBootstrapStore {
  const db = connection.db;
  if (!db) throw new Error("The database connection is not open");
  return {
    databaseName: db.databaseName,

    async indexProblems() {
      const plan = await planIndexes(readOnlyFromConnection(connection));
      const items = plan.collections.flatMap((collection) => collection.items);
      return {
        missing: items.filter((item) => item.state === "missing").map((item) => `${item.collection}.${item.name}`),
        conflicting: items.filter((item) => item.state === "conflict").map((item) => `${item.collection}.${item.name}`),
      };
    },

    countAdmins: () => User.countDocuments({ role: "admin" }),

    async firstAdminSlotTaken() {
      return (await User.exists({ _id: FIRST_ADMIN_ID })) !== null;
    },

    emailTaken: (email) => mongoRegistrationRepository.emailTaken(email),

    async insertAdmin(admin) {
      // `create` = insert only, with the model's validators. Nothing optional is guessed: defaults come from the schema.
      await User.create({
        _id: admin._id,
        fullName: admin.fullName,
        email: admin.email,
        phone: null,
        passwordHash: admin.passwordHash,
        passwordChangedAt: admin.at,
        role: "admin",
        status: "approved",
        statusReason: null,
        emailVerifiedAt: admin.at,
        schemaVersion: SCHEMA_VERSION,
        createdAt: admin.at,
      });
    },
  };
}

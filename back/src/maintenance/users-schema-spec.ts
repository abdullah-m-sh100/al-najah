/**
 * What the Sprint 1 contract (v0.3, §6.1) expects of the `users` collection. Plain data: no Mongoose
 * model exists yet (task T-5). Used only to compare the existing collection with the contract.
 */

export const USERS_COLLECTION = "users";

/** Other collections the Sprint 1 models will use. A same-named collection that already exists would collide. */
export const RELATED_COLLECTIONS = ["teacherProfiles", "teacherprofiles", "sessions", "pendingRegistrations"] as const;

/**
 * Expected top-level fields and the BSON types (as reported by MongoDB's `$type`) each may have.
 * `__v` is Mongoose's version key.
 */
export const EXPECTED_USER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  _id: ["objectId"],
  fullName: ["string"],
  email: ["string"],
  phone: ["string", "null"],
  passwordHash: ["string"],
  passwordChangedAt: ["date"],
  role: ["string"],
  status: ["string"],
  statusReason: ["string", "null"],
  statusChangedAt: ["date", "null"],
  statusChangedBy: ["objectId", "null"],
  emailVerifiedAt: ["date", "null"],
  emailVerification: ["object"],
  lastLoginAt: ["date", "null"],
  schemaVersion: ["int", "long", "double"],
  // Sprint 4.5 P1 (contract 03 section 7): the normalised name words of STUDENTS only, and the algorithm version.
  searchTokens: ["array"],
  searchTokensVersion: ["int", "long", "double"],
  createdAt: ["date"],
  updatedAt: ["date"],
  __v: ["int"],
};

/** Fields whose value must be one of a fixed set. Only counts per allowed value are ever reported. */
export const ENUM_FIELDS: Readonly<Record<string, readonly string[]>> = {
  role: ["admin", "teacher", "student"],
  status: ["pending_verification", "pending_approval", "approved", "rejected", "suspended"],
};

export interface RequiredIndex {
  name: string;
  key: Readonly<Record<string, 1 | -1>>;
  unique: boolean;
  partialFilterExpression?: Readonly<Record<string, unknown>>;
}

/** The indexes of contract §6.1 (Mongoose-style default names). */
export const REQUIRED_USER_INDEXES: readonly RequiredIndex[] = [
  { name: "email_1", key: { email: 1 }, unique: true },
  {
    name: "emailVerification.tokenHash_1",
    key: { "emailVerification.tokenHash": 1 },
    unique: true,
    partialFilterExpression: { "emailVerification.tokenHash": { $type: "string" } },
  },
  { name: "role_1_status_1_createdAt_-1", key: { role: 1, status: 1, createdAt: -1 }, unique: false },
];

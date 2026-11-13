import { SCHEMA_VERSION, type RegistrationRole } from "./auth.constants.js";
import { PendingRegistration } from "./models/pending-registration.model.js";
import { isDuplicateKeyError } from "./registration.repository.js";

/**
 * Database operations on `pendingRegistrations` (contract v0.4 §6.3a), behind an interface so tests can inject
 * faults. Every update and delete is restricted to documents that carry the Sprint 1 marker (R-DB3), and the
 * only way a record is replaced is the optimistic, single-document `rotate`.
 */

export interface PendingState {
  role: RegistrationRole;
  lastSentAt: Date;
  sendCount: number;
  windowStartedAt: Date;
}

export interface NewPending {
  email: string;
  role: RegistrationRole;
  tokenHash: string;
  expiresAt: Date;
  lastSentAt: Date;
  sendCount: number;
  windowStartedAt: Date;
}

export interface PendingRotation {
  /** The role of the request that replaces the token (a resend passes the stored one). */
  role: RegistrationRole;
  tokenHash: string;
  expiresAt: Date;
  lastSentAt: Date;
  sendCount: number;
  windowStartedAt: Date;
}

export interface PendingByToken {
  email: string;
  role: RegistrationRole;
  expiresAt: Date;
}

export interface PendingRegistrationRepository {
  findByEmail(email: string): Promise<PendingState | null>;
  /** Creates the record. Returns `false` when one already exists for the email (the unique index; a race). */
  insert(pending: NewPending): Promise<boolean>;
  /** Replaces the token if nobody sent in the meantime (`lastSentAt` unchanged). Returns whether it did. */
  rotate(email: string, expectedLastSentAt: Date, next: PendingRotation): Promise<boolean>;
  findByTokenHash(tokenHash: string): Promise<PendingByToken | null>;
  /** Consumes the token: removes the record whose hash is `tokenHash`. */
  deleteByTokenHash(tokenHash: string): Promise<void>;
}

export const mongoPendingRegistrationRepository: PendingRegistrationRepository = {
  async findByEmail(email) {
    const found = await PendingRegistration.findOne({ email, schemaVersion: SCHEMA_VERSION })
      .select("role lastSentAt sendCount windowStartedAt")
      .lean();
    return found ? { role: found.role, lastSentAt: found.lastSentAt, sendCount: found.sendCount, windowStartedAt: found.windowStartedAt } : null;
  },

  async insert(pending) {
    try {
      await PendingRegistration.create({ ...pending, schemaVersion: SCHEMA_VERSION });
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  },

  async rotate(email, expectedLastSentAt, next) {
    try {
      const result = await PendingRegistration.updateOne(
        { email, schemaVersion: SCHEMA_VERSION, lastSentAt: expectedLastSentAt },
        { $set: next },
      );
      return result.modifiedCount === 1;
    } catch (error) {
      // A token-hash collision cannot happen with 256-bit tokens; treat it like losing the race.
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  },

  async findByTokenHash(tokenHash) {
    const found = await PendingRegistration.findOne({ tokenHash, schemaVersion: SCHEMA_VERSION }).select("email role expiresAt").lean();
    return found ? { email: found.email, role: found.role, expiresAt: found.expiresAt } : null;
  },

  async deleteByTokenHash(tokenHash) {
    await PendingRegistration.deleteOne({ tokenHash, schemaVersion: SCHEMA_VERSION });
  },
};

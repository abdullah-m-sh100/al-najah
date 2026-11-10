import type { Types } from "mongoose";

import { SCHEMA_VERSION, type GradeLevel } from "./auth.constants.js";
import { TeacherProfile } from "./models/teacher-profile.model.js";
import { User } from "./models/user.model.js";

/**
 * The few database operations registration needs (contract §2.9), behind an interface so tests can inject faults
 * ("the profile insert fails", "the compensating delete fails") without mocking Mongoose.
 *
 * Rules (R-DB2, R-DB3): inserts only — no upsert, no replace, no update keyed by email; the only delete is the
 * profile this very request wrote, matched by its own `userId` and the Sprint 1 marker.
 */

export interface NewTeacherProfile {
  userId: Types.ObjectId;
  subjects: string[];
  gradeLevels: GradeLevel[];
  yearsOfExperience: number;
  bio: string;
}

export interface NewTeacherUser {
  _id: Types.ObjectId;
  fullName: string;
  email: string;
  phone: string;
  passwordHash: string;
  /** The moment the mailbox was proven (the token was presented). Also the creation time. */
  createdAt: Date;
}

export interface CreatedUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  createdAt: Date;
}

export interface RegistrationRepository {
  /** Is there ANY user with this email, in any status, current or legacy, in any letter case? */
  emailTaken(email: string): Promise<boolean>;
  /** Inserts the profile and returns its id (needed for the compensation log event). */
  insertProfile(profile: NewTeacherProfile): Promise<{ id: string }>;
  /** Inserts the user. A duplicate email (unique index) must surface as MongoDB error code 11000. */
  insertUser(user: NewTeacherUser): Promise<CreatedUser>;
  /** Removes the profile written by this request (compensation). */
  deleteProfileByUserId(userId: Types.ObjectId): Promise<void>;
}

/** MongoDB's duplicate-key error code, also reported by Mongoose as `code`. */
export const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;

export const mongoRegistrationRepository: RegistrationRepository = {
  async emailTaken(email) {
    // The indexed exact lookup first (all Sprint 1 documents are lower-case).
    if (await User.exists({ email })) return true;
    // Then case-insensitively, so a legacy document such as "Ahmed@Example.com" blocks the address too (AC-REG-04).
    // This path runs only when no exact match exists; it is a collation scan, acceptable while the collection is small.
    const found = await User.findOne({ email }).collation({ locale: "en", strength: 2 }).select("_id").lean();
    return found !== null;
  },

  async insertProfile(profile) {
    const created = await TeacherProfile.create({ ...profile, schemaVersion: SCHEMA_VERSION });
    return { id: created._id.toString() };
  },

  async insertUser(user) {
    const created = await User.create({
      _id: user._id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      passwordHash: user.passwordHash,
      passwordChangedAt: user.createdAt,
      role: "teacher",
      // v0.4: a user exists only after the mailbox was proven, so it is born `pending_approval` and verified.
      status: "pending_approval",
      emailVerifiedAt: user.createdAt,
      schemaVersion: SCHEMA_VERSION,
      createdAt: user.createdAt,
    });
    return {
      id: created._id.toString(),
      fullName: created.fullName,
      email: created.email,
      phone: created.phone as string,
      createdAt: created.createdAt,
    };
  },

  async deleteProfileByUserId(userId) {
    // Only the profile of this request: its own user id and the Sprint 1 marker.
    await TeacherProfile.deleteOne({ userId, schemaVersion: SCHEMA_VERSION });
  },
};

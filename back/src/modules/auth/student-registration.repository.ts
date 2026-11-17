import type { Types } from "mongoose";

import { findJoinableGroup, type JoinableGroup } from "../groups/group-lookup.js";
import { requestMembership, type MembershipLean } from "../memberships/membership-requests.js";
import { createStudentIndexGuard } from "../memberships/student-index-guard.js";
import { normalizeSearchText, SEARCH_TOKENS_VERSION } from "../admin/student-search.js";
import { SCHEMA_VERSION } from "./auth.constants.js";
import { StudentProfile } from "./models/student-profile.model.js";
import { User } from "./models/user.model.js";
import { mongoRegistrationRepository } from "./registration.repository.js";

/**
 * The database operations of adult student registration (Sprint 3 contract §P, plan §4), behind an interface so tests
 * can inject a failure at every write boundary without mocking Mongoose.
 *
 * Rules (as Sprint 1 R-DB2/R-DB3): inserts only — no upsert, no replace, no update keyed by email. The only delete is
 * the profile this very request wrote (compensation), matched by its own `userId` and the marker. A user is NEVER
 * deleted by this flow.
 */

export interface NewStudentUser {
  _id: Types.ObjectId;
  fullName: string;
  email: string;
  phone: string | null;
  passwordHash: string;
  /** The moment the mailbox was proven. Also the creation time. */
  createdAt: Date;
}

export interface CreatedStudent {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  createdAt: Date;
}

export interface StudentRegistrationStore {
  emailTaken(email: string): Promise<boolean>;
  /** `503` until the student unique indexes exist (plan §9). */
  ensureIndexes(): Promise<void>;
  findJoinableGroup(rawCode: string): Promise<JoinableGroup | null>;
  insertProfile(profile: { userId: Types.ObjectId; ageDeclaredAt: Date }): Promise<{ id: string }>;
  /** A duplicate email (unique index) must surface as MongoDB error code 11000. */
  insertUser(user: NewStudentUser): Promise<CreatedStudent>;
  deleteProfileByUserId(userId: Types.ObjectId): Promise<void>;
  insertPendingMembership(studentId: Types.ObjectId, group: JoinableGroup, at: Date): Promise<MembershipLean>;
}

export function createMongoStudentRegistrationStore(guard: () => Promise<void> = createStudentIndexGuard()): StudentRegistrationStore {
  return {
    emailTaken: (email) => mongoRegistrationRepository.emailTaken(email),
    ensureIndexes: guard,
    findJoinableGroup,

    async insertProfile({ userId, ageDeclaredAt }) {
      const created = await StudentProfile.create({
        userId,
        ageCategory: "adult",
        ageAssurance: "self_declared",
        ageDeclaredAt,
        schemaVersion: SCHEMA_VERSION,
      });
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
        role: "student",
        // G-D-05: the ACCOUNT is usable once the mailbox is proven; group access is decided per membership.
        status: "approved",
        emailVerifiedAt: user.createdAt,
        // Sprint 4.5 P1: the admin directory searches students by the words of their name, written once at creation.
        searchTokens: normalizeSearchText(user.fullName),
        searchTokensVersion: SEARCH_TOKENS_VERSION,
        schemaVersion: SCHEMA_VERSION,
        createdAt: user.createdAt,
      });
      return {
        id: created._id.toString(),
        fullName: created.fullName,
        email: created.email,
        phone: created.phone ?? null,
        createdAt: created.createdAt,
      };
    },

    async deleteProfileByUserId(userId) {
      await StudentProfile.deleteOne({ userId, schemaVersion: SCHEMA_VERSION });
    },

    async insertPendingMembership(studentId, group, at) {
      // A brand-new student has no membership, so this is always the insert branch.
      return (await requestMembership(studentId, group, at)).membership;
    },
  };
}

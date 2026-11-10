import { Types } from "mongoose";

import type { AccountStatus, UserRole } from "../../src/modules/auth/auth.constants.js";
import { Session } from "../../src/modules/auth/models/session.model.js";
import { TeacherProfile } from "../../src/modules/auth/models/teacher-profile.model.js";
import { User } from "../../src/modules/auth/models/user.model.js";
import { createSessionService, type SessionService } from "../../src/modules/auth/session.service.js";

/**
 * User, profile and session fixtures (task T-12). They write only through the models, so they only ever
 * reach the database the test run is connected to: `alnajah_test`, guarded by `assertTestDatabase`.
 *
 * Time: session tests use a fake clock far in the future (`CLOCK_START`). A real-time `passwordChangedAt`
 * would otherwise be "later than the session" (§2.6.1 step 4) and a session in the past would be removed by
 * the database's TTL monitor in the middle of a test.
 */

/** Not a real password hash: fixtures that need a verifiable one hash with the real hasher. */
export const FAKE_PASSWORD_HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI";

export const CLOCK_START = new Date("2031-06-01T00:00:00.000Z");
export const DAY = 24 * 60 * 60 * 1000;
export const HOUR = 60 * 60 * 1000;

/** A clock the test moves by hand. */
export function fakeClock(start: Date = CLOCK_START) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    set: (date: Date) => void (current = date.getTime()),
    advance: (ms: number) => void (current += ms),
  };
}

let counter = 0;

export interface UserFixture {
  email?: string;
  fullName?: string;
  phone?: string | null;
  role?: UserRole;
  status?: AccountStatus;
  statusReason?: string | null;
  passwordHash?: string;
  passwordChangedAt?: Date;
  emailVerifiedAt?: Date | null;
  lastLoginAt?: Date | null;
}

export async function createUser(fixture: UserFixture = {}) {
  counter += 1;
  const role = fixture.role ?? "teacher";
  return User.create({
    fullName: fixture.fullName ?? "أحمد محمد علي",
    email: fixture.email ?? `user${counter}-${Date.now()}@example.com`,
    phone: fixture.phone === undefined ? (role === "teacher" ? "+201012345678" : null) : fixture.phone,
    passwordHash: fixture.passwordHash ?? FAKE_PASSWORD_HASH,
    passwordChangedAt: fixture.passwordChangedAt ?? new Date(CLOCK_START.getTime() - DAY),
    role,
    status: fixture.status ?? "approved",
    statusReason: fixture.statusReason ?? null,
    emailVerifiedAt: fixture.emailVerifiedAt === undefined ? new Date(CLOCK_START.getTime() - DAY) : fixture.emailVerifiedAt,
    lastLoginAt: fixture.lastLoginAt ?? null,
  });
}

export async function createTeacherProfile(userId: Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return TeacherProfile.create({
    userId,
    subjects: ["الرياضيات", "الفيزياء"],
    gradeLevels: ["grade_10", "grade_11", "grade_12"],
    yearsOfExperience: 8,
    bio: "معلم رياضيات بخبرة طويلة في تدريس المرحلة الثانوية.",
    ...overrides,
  });
}

/** Creates a session through the real service (so the token and its hash are real) and returns the token too. */
export async function createSessionFor(service: SessionService, userId: Types.ObjectId) {
  const created = await service.createSession(userId, { userAgent: "vitest", ip: "127.0.0.1" });
  const stored = await Session.findById(created.sessionId).select("+tokenHash");
  return { ...created, stored: stored as NonNullable<typeof stored> };
}

export function serviceWithClock(clock: { now: () => Date }, overrides: { idleTtlDays?: number; absoluteTtlDays?: number } = {}) {
  return createSessionService({
    now: clock.now,
    idleTtlMs: (overrides.idleTtlDays ?? 7) * DAY,
    absoluteTtlMs: (overrides.absoluteTtlDays ?? 30) * DAY,
  });
}

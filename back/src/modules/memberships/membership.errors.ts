import { AppError } from "../../utils/app-error.js";
import type { MembershipStatus } from "./membership.constants.js";

/** Error answers of the membership API (Sprint 3 contract §P.5). Messages are English (logs); the UI maps codes. */

/** Malformed, unknown and "owner not approved" codes are indistinguishable (§P.3, plan §7). */
export const invalidGroupCode = () => new AppError(400, "INVALID_GROUP_CODE", "The group code is not valid");

export const membershipNotFound = () => new AppError(404, "NOT_FOUND", "Membership not found");

export const membershipConflict = (status: MembershipStatus) =>
  new AppError(409, "MEMBERSHIP_STATUS_CONFLICT", "The membership's status does not allow this action", { status });

export const reapplicationTooEarly = (availableAt: Date, now: Date) =>
  new AppError(409, "MEMBERSHIP_REAPPLICATION_TOO_EARLY", "A new request is not possible yet", {
    availableAt: availableAt.toISOString(),
    retryAfterSeconds: Math.max(1, Math.ceil((availableAt.getTime() - now.getTime()) / 1000)),
  });

export const rejoinNotAllowed = () =>
  new AppError(409, "MEMBERSHIP_REJOIN_NOT_ALLOWED", "The teacher removed this membership; it cannot be requested again");

export const studentProfileMissing = () =>
  new AppError(409, "STUDENT_PROFILE_MISSING", "The student's profile is missing; no membership can be requested");

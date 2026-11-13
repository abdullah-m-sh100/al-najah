import { AppError } from "../../utils/app-error.js";
import { ALLOWED_STUDENT_AGE_CATEGORIES, type StudentAgeCategory } from "./auth.constants.js";

/**
 * The server-side, fail-closed student registration policy (Sprint 3 contract §P.2, OD-S3-03, plan §2–§3).
 *
 * Two independent checks, applied at EVERY student registration boundary (register, verify-email for a student link,
 * complete-registration) before anything is read or written:
 *  1. the release gate `STUDENT_REGISTRATION_ENABLED` (default off);
 *  2. the declared age category: only `adult` proceeds. `minor_13_17` requires verified guardian consent, which does not
 *     exist, and `under_13` independent registration is prohibited — both are refused here, whatever the gate says.
 * There is no flag, header, role or field that bypasses either check.
 */

export type StudentRegistrationRefusal = "disabled" | "age_not_supported";

export const studentRegistrationUnavailable = (reason: StudentRegistrationRefusal) =>
  new AppError(403, "STUDENT_REGISTRATION_UNAVAILABLE", "Student registration is not available", { reason });

export function assertStudentRegistrationOpen(enabled: boolean): void {
  if (enabled !== true) throw studentRegistrationUnavailable("disabled");
}

export function assertAdultCategory(category: StudentAgeCategory): asserts category is "adult" {
  if (!ALLOWED_STUDENT_AGE_CATEGORIES.includes(category)) throw studentRegistrationUnavailable("age_not_supported");
}

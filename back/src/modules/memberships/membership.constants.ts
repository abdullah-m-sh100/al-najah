/**
 * Group memberships — constants of the Sprint 3 contract §P and `docs/sprint3-student-implementation-plan.md` §5.
 * Plain data, no Mongoose.
 */

export const MEMBERSHIP_COLLECTION = "memberships";
export const MEMBERSHIP_SCHEMA_VERSION = 1;

export const MEMBERSHIP_STATUSES = ["pending", "approved", "rejected", "removed"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

/** Who ended an approved membership: the reliable distinction between removal and voluntary departure (OD-S3-05/07). */
export const MEMBERSHIP_REMOVERS = ["teacher", "student"] as const;
export type MembershipRemover = (typeof MEMBERSHIP_REMOVERS)[number];

export type MembershipActor = "student" | "teacher";

/** OD-S3-05: a rejected (or, SAFE DEFAULT, a voluntarily left) membership may be requested again after 24 hours. */
export const MEMBERSHIP_REAPPLY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Audit trail kept on the single membership document: the most recent transitions. */
export const MEMBERSHIP_HISTORY_MAX = 50;

/** OD-S3-12. */
export const MEMBERSHIP_REASON_MAX = 500;

/** Owner requirement S3-GROUP-CAPACITY-200 (contract §P.8, G-D-10): approved memberships per group. */
export const GROUP_MAX_APPROVED = 200;

/** A seat whose membership is not approved is reclaimable only after this long (an approval in flight takes ms). */
export const SEAT_RESERVATION_GRACE_MS = 10 * 60 * 1000;

export const MEMBERSHIP_LIST_LIMITS = { defaultPageSize: 20, maxPageSize: 50, maxPage: 1000 } as const;

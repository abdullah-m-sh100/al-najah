import type { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { GROUP_MAX_APPROVED, MEMBERSHIP_SCHEMA_VERSION, SEAT_RESERVATION_GRACE_MS } from "./membership.constants.js";
import { Membership } from "./models/membership.model.js";

/**
 * Group capacity (Sprint 3 contract §P.8, decision G-D-10): at most 200 APPROVED memberships per group.
 *
 * WHY SEATS. A standalone MongoDB has no multi-document transaction, so "count the approved memberships, then approve"
 * would let concurrent approvals overshoot. Instead every approval first RESERVES A SEAT inside the group document —
 * `groups.seats`, a bounded array (≤ 200) of `{ membershipId, reservedAt }` — with ONE conditional update that only
 * matches while the 200th position is empty. MongoDB applies single-document updates atomically, so of any number of
 * concurrent approvals at most 200 hold a seat. Only then is the membership switched `pending → approved`.
 *
 * INVARIANT: every approved membership holds a seat (seat first, approval second; release only after the membership
 * stopped being approved). Every failure therefore leaves AT MOST an extra seat — a stricter limit, never a higher one:
 *   - approval update loses or fails → the seat is released if the membership is not approved (compensation);
 *   - compensation or release fails / the process dies → a STALE seat (membership not approved).
 * Stale seats are removed by `reclaimStale` when a group looks full: only seats whose membership is not approved AND
 * that are older than the grace period (an approval in flight takes milliseconds, the grace is minutes), and the pull is
 * conditional on the seat's `reservedAt`, so a seat refreshed by a new approval is never removed.
 *
 * Pending, rejected and removed memberships never hold a seat.
 */

export interface GroupSeats {
  /** Reserves (or refreshes) the seat of `membershipId`. `409 GROUP_CAPACITY_REACHED` when all 200 are taken. */
  reserve(groupId: Types.ObjectId, teacherId: Types.ObjectId, membershipId: Types.ObjectId, at: Date): Promise<void>;
  /** Releases the seat of a membership that is not approved (any more). Never throws: failures leave a stale seat. */
  release(groupId: Types.ObjectId, membershipId: Types.ObjectId, reason: "left" | "removed" | "compensation"): Promise<void>;
  /** Removes stale seats (membership not approved, older than the grace period). Returns how many were removed. */
  reclaimStale(groupId: Types.ObjectId, at: Date): Promise<number>;
}

export const capacityReached = () =>
  new AppError(409, "GROUP_CAPACITY_REACHED", "The group already has the maximum number of approved students", { max: GROUP_MAX_APPROVED });

const lastSeat = `seats.${GROUP_MAX_APPROVED - 1}`;
const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createGroupSeats(): GroupSeats {
  async function tryReserve(groupId: Types.ObjectId, teacherId: Types.ObjectId, membershipId: Types.ObjectId, at: Date): Promise<"reserved" | "refreshed" | "full" | "missing"> {
    const owned = { _id: groupId, teacherId, schemaVersion: GROUP_SCHEMA_VERSION };
    // 1. A new seat: only while position 200 is empty and this membership holds none.
    const pushed = await Group.updateOne(
      { ...owned, "seats.membershipId": { $ne: membershipId }, [lastSeat]: { $exists: false } },
      { $push: { seats: { membershipId, reservedAt: at } } },
    );
    if (pushed.matchedCount === 1) return "reserved";
    // 2. The membership already holds a seat (a concurrent approval of the same membership, or a stale seat): refresh it.
    const refreshed = await Group.updateOne({ ...owned, "seats.membershipId": membershipId }, { $set: { "seats.$.reservedAt": at } });
    if (refreshed.matchedCount === 1) return "refreshed";
    return (await Group.exists(owned)) === null ? "missing" : "full";
  }

  const seats: GroupSeats = {
    async reserve(groupId, teacherId, membershipId, at) {
      let outcome = await tryReserve(groupId, teacherId, membershipId, at);
      if (outcome === "full" && (await seats.reclaimStale(groupId, at)) > 0) outcome = await tryReserve(groupId, teacherId, membershipId, at);
      if (outcome === "missing") throw new AppError(404, "NOT_FOUND", "Membership not found");
      if (outcome === "full") {
        logger.info(`memberships.capacity_reached groupId=${groupId.toString()}`);
        throw capacityReached();
      }
    },

    async release(groupId, membershipId, reason) {
      try {
        if (reason === "compensation") {
          // Never take the seat of a membership that IS approved (a concurrent approval of it may have won).
          const current = await Membership.findOne({ _id: membershipId, schemaVersion: MEMBERSHIP_SCHEMA_VERSION }).select("status").lean<{ status: string }>();
          if (!current || current.status === "approved") return;
        }
        await Group.updateOne({ _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION }, { $pull: { seats: { membershipId } } });
      } catch (error) {
        // A stale seat only makes the limit stricter; reclaimStale removes it after the grace period.
        logger.error(`memberships.seat_release_failed groupId=${groupId.toString()} membershipId=${membershipId.toString()} reason=${reason} error=${errorName(error)}`);
      }
    },

    async reclaimStale(groupId, at) {
      const group = await Group.findOne({ _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION }).select("seats").lean<{ seats?: Array<{ membershipId: Types.ObjectId; reservedAt: Date }> }>();
      const cutoff = new Date(at.getTime() - SEAT_RESERVATION_GRACE_MS);
      const old = (group?.seats ?? []).filter((seat) => seat.reservedAt < cutoff);
      if (old.length === 0) return 0;
      const approved = new Set(
        (await Membership.find({ _id: { $in: old.map((seat) => seat.membershipId) }, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION }).select("_id").lean<Array<{ _id: Types.ObjectId }>>()).map((m) => m._id.toString()),
      );
      const stale = old.filter((seat) => !approved.has(seat.membershipId.toString())).map((seat) => seat.membershipId);
      if (stale.length === 0) return 0;
      // The native driver on purpose: Mongoose's cast of a `$pull` condition on a subdocument array drops the
      // `reservedAt` clause, and that clause is what keeps a seat refreshed meanwhile by a new approval.
      const result = await Group.collection.updateOne(
        { _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION },
        { $pull: { seats: { membershipId: { $in: stale }, reservedAt: { $lt: cutoff } } } } as never,
      );
      if (result.modifiedCount > 0) logger.warn(`memberships.stale_seats_reclaimed groupId=${groupId.toString()} count=${stale.length}`);
      return result.modifiedCount > 0 ? stale.length : 0;
    },
  };
  return seats;
}

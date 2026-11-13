import type { Types } from "mongoose";

import { isDuplicateKeyError } from "../auth/registration.repository.js";
import type { JoinableGroup } from "../groups/group-lookup.js";
import { MEMBERSHIP_HISTORY_MAX, MEMBERSHIP_REAPPLY_COOLDOWN_MS, MEMBERSHIP_SCHEMA_VERSION } from "./membership.constants.js";
import { membershipConflict, reapplicationTooEarly, rejoinNotAllowed } from "./membership.errors.js";
import { Membership, type MembershipRecord } from "./models/membership.model.js";

/**
 * A student's request to join a group (plan §5) — shared by registration completion and `POST /student/memberships`.
 *
 *   no document              → INSERT `pending` (the unique (groupId, studentId) index turns a race into "existing")
 *   pending / approved       → the existing document, unchanged (idempotent, harmless repeat)
 *   rejected, or left by the student (SAFE DEFAULT)
 *       < 24 h after it      → 409 MEMBERSHIP_REAPPLICATION_TOO_EARLY
 *       >= 24 h              → ONE conditional update back to `pending` on the SAME document (OD-S3-05)
 *   removed by the teacher   → 409 MEMBERSHIP_REJOIN_NOT_ALLOWED (no automatic rejoin)
 *
 * The group (and its owner) come from the stored group found by the code — never from the request.
 */

export type MembershipLean = MembershipRecord & { _id: Types.ObjectId };
export type RequestOutcome = "created" | "existing" | "reapplied";

const isPairCollision = (error: unknown): boolean =>
  isDuplicateKeyError(error) && Object.keys((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {}).includes("groupId");

export async function requestMembership(
  studentId: Types.ObjectId,
  group: JoinableGroup,
  at: Date,
): Promise<{ outcome: RequestOutcome; membership: MembershipLean }> {
  try {
    const created = await Membership.create({
      groupId: group.id,
      studentId,
      teacherId: group.teacherId,
      status: "pending",
      removedBy: null,
      requestedAt: at,
      statusChangedAt: at,
      statusChangedBy: studentId,
      rejectionReason: null,
      requestCount: 1,
      history: [{ status: "pending", at, actor: "student" }],
      schemaVersion: MEMBERSHIP_SCHEMA_VERSION,
    });
    return { outcome: "created", membership: created.toObject() as MembershipLean };
  } catch (error) {
    if (!isPairCollision(error)) throw error;
  }

  // The pair already has its one document.
  const existing = await Membership.findOne({ groupId: group.id, studentId, schemaVersion: MEMBERSHIP_SCHEMA_VERSION }).lean<MembershipLean>();
  if (!existing) throw new Error("Membership vanished after a duplicate-key error");

  if (existing.status === "pending" || existing.status === "approved") return { outcome: "existing", membership: existing };
  if (existing.status === "removed" && existing.removedBy !== "student") throw rejoinNotAllowed();

  const availableAt = new Date(existing.statusChangedAt.getTime() + MEMBERSHIP_REAPPLY_COOLDOWN_MS);
  if (at < availableAt) throw reapplicationTooEarly(availableAt, at);

  const updated = await Membership.findOneAndUpdate(
    {
      _id: existing._id,
      studentId,
      schemaVersion: MEMBERSHIP_SCHEMA_VERSION,
      status: existing.status,
      removedBy: existing.removedBy ?? null,
      // Nothing changed since it was read (the cooldown above was computed from exactly this value).
      statusChangedAt: existing.statusChangedAt,
    },
    {
      $set: { status: "pending", removedBy: null, requestedAt: at, statusChangedAt: at, statusChangedBy: studentId, rejectionReason: null },
      $inc: { requestCount: 1 },
      $push: { history: { $each: [{ status: "pending", at, actor: "student" }], $slice: -MEMBERSHIP_HISTORY_MAX } },
    },
    { returnDocument: "after", runValidators: true },
  ).lean<MembershipLean>();
  if (updated) return { outcome: "reapplied", membership: updated };

  // Lost a race (a parallel re-request won, or the document changed): answer from the current state.
  const current = await Membership.findById(existing._id).lean<MembershipLean>();
  if (current && (current.status === "pending" || current.status === "approved")) return { outcome: "existing", membership: current };
  throw membershipConflict(current?.status ?? existing.status);
}

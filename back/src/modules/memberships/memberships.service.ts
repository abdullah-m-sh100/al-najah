import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { AppError } from "../../utils/app-error.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { StudentProfile } from "../auth/models/student-profile.model.js";
import { User } from "../auth/models/user.model.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { findJoinableGroup as defaultFindJoinableGroup, type JoinableGroup } from "../groups/group-lookup.js";
import { Group } from "../groups/models/group.model.js";
import { GROUP_MAX_APPROVED, MEMBERSHIP_HISTORY_MAX, MEMBERSHIP_SCHEMA_VERSION, type MembershipStatus } from "./membership.constants.js";
import { createGroupSeats, type GroupSeats } from "./group-seats.js";
import { invalidGroupCode, membershipConflict, membershipNotFound, studentProfileMissing } from "./membership.errors.js";
import { toStudentMembership, toTeacherMembership, type StudentMembershipDto, type TeacherMembershipDto } from "./membership.mapper.js";
import { requestMembership, type MembershipLean, type RequestOutcome } from "./membership-requests.js";
import type { StudentListQuery, TeacherListQuery } from "./memberships.schemas.js";
import { Membership } from "./models/membership.model.js";
import { createStudentIndexGuard } from "./student-index-guard.js";

/**
 * Group memberships (Sprint 3 contract §P, plan §5–§8).
 *
 * OWNERSHIP. The student is always the session's user (`studentId` in every student filter); the teacher is always the
 * session's user (`teacherId` — copied from the stored group at creation — in every teacher filter). A membership or
 * group that is not the caller's is indistinguishable from a missing one (`404`).
 *
 * ATOMICITY. Every transition is ONE conditional `findOneAndUpdate` whose filter holds the expected status and the
 * caller's ownership. Of concurrent requests exactly one matches; the others are answered `409 MEMBERSHIP_STATUS_CONFLICT`
 * with the status as it is now. Reads before an update never decide anything. No transaction is used or claimed.
 *
 * NOTIFICATION (OD-S3-08). Only the request whose update matched calls the notifier, AFTER the update, with the persisted
 * records. A failed notification is logged by ids and never undoes, retries or changes the answer.
 */

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export type DecisionKind = "approved" | "rejected";

/** What a decision notification is built from: persisted data only. */
export interface MembershipDecisionEvent {
  decision: DecisionKind;
  membershipId: Types.ObjectId;
  studentId: Types.ObjectId;
  groupId: Types.ObjectId;
  reason: string | null;
}

export type MembershipDecisionNotifier = (event: MembershipDecisionEvent) => Promise<void>;

export interface MembershipsService {
  listForStudent(studentId: Types.ObjectId, query: StudentListQuery): Promise<{ memberships: StudentMembershipDto[]; pagination: Pagination }>;
  join(studentId: Types.ObjectId, rawCode: string): Promise<{ outcome: RequestOutcome; membership: StudentMembershipDto }>;
  leave(studentId: Types.ObjectId, membershipId: string): Promise<StudentMembershipDto>;
  listForTeacher(
    teacherId: Types.ObjectId,
    groupId: string,
    query: TeacherListQuery,
  ): Promise<{ memberships: TeacherMembershipDto[]; pagination: Pagination; capacity: { approved: number; max: number } }>;
  approve(teacherId: Types.ObjectId, membershipId: string): Promise<TeacherMembershipDto>;
  reject(teacherId: Types.ObjectId, membershipId: string, reason: string | null): Promise<TeacherMembershipDto>;
  remove(teacherId: Types.ObjectId, membershipId: string): Promise<TeacherMembershipDto>;
}

export interface MembershipsServiceOptions {
  now?: Clock;
  /** Index readiness (503); default: the real probe, cached once positive. */
  ensureIndexes?: () => Promise<void>;
  findJoinableGroup?: (rawCode: string) => Promise<JoinableGroup | null>;
  /** Called after a committed approval or rejection. Default: nothing (Phase 6 wires the mail service). */
  notify?: MembershipDecisionNotifier;
  /** Group capacity seats (contract §P.8). Injectable for failure tests. */
  seats?: GroupSeats;
}

const MINE = { schemaVersion: MEMBERSHIP_SCHEMA_VERSION } as const;
type StudentLean = { _id: Types.ObjectId; fullName: string; email: string; status: string };
/**
 * The student lookup of the teacher views: Sprint 1 STUDENT documents only (`role` added in P2-C, alongside the schema version),
 * so a record of another role can never be shown, nor counted as an active student. `status` is read to derive
 * `accountStatus` and is never returned.
 */
const STUDENT_RECORDS = { role: "student", schemaVersion: SCHEMA_VERSION } as const;
const STUDENT_FIELDS = "fullName email status";
type GroupLean = { _id: Types.ObjectId; name: string };

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createMembershipsService(options: MembershipsServiceOptions = {}): MembershipsService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createStudentIndexGuard();
  const lookup = options.findJoinableGroup ?? defaultFindJoinableGroup;
  const notify = options.notify ?? (async () => undefined);
  const seats = options.seats ?? createGroupSeats();

  async function groupNames(ids: Types.ObjectId[]): Promise<Map<string, GroupLean>> {
    const groups = ids.length
      ? await Group.find({ _id: { $in: ids }, schemaVersion: GROUP_SCHEMA_VERSION }).select("name").lean<GroupLean[]>()
      : [];
    return new Map(groups.map((group) => [group._id.toString(), group]));
  }

  async function studentView(membership: MembershipLean): Promise<StudentMembershipDto> {
    const group = (await groupNames([membership.groupId])).get(membership.groupId.toString());
    return toStudentMembership(membership, group ?? { _id: membership.groupId, name: "" });
  }

  /** A membership whose student record cannot be found: reported internally by ids only; the teacher just sees `inactive`. */
  const missingStudent = (membership: MembershipLean): void =>
    logger.warn(`memberships.integrity.missing_student membershipId=${membership._id.toString()} groupId=${membership.groupId.toString()}`);

  async function teacherView(membership: MembershipLean): Promise<TeacherMembershipDto> {
    const student = await User.findOne({ _id: membership.studentId, ...STUDENT_RECORDS }).select(STUDENT_FIELDS).lean<StudentLean>();
    if (!student) missingStudent(membership);
    return toTeacherMembership(membership, student ?? null);
  }

  /** The teacher-side transitions. `from` is the only status the update may start from. */
  async function decide(
    teacherId: Types.ObjectId,
    membershipId: string,
    from: MembershipStatus,
    set: Record<string, unknown>,
    historyReason: string | null,
  ): Promise<MembershipLean> {
    const _id = new Types.ObjectId(membershipId);
    const at = now();
    const to = set.status as MembershipStatus;
    const updated = await Membership.findOneAndUpdate(
      { _id, teacherId, ...MINE, status: from },
      {
        $set: { ...set, statusChangedAt: at, statusChangedBy: teacherId },
        $push: { history: { $each: [{ status: to, at, actor: "teacher", reason: historyReason }], $slice: -MEMBERSHIP_HISTORY_MAX } },
      },
      { returnDocument: "after", runValidators: true },
    ).lean<MembershipLean>();
    if (updated) {
      logger.info(`memberships.${to === "removed" ? "removed" : to} membershipId=${membershipId} teacherId=${teacherId.toString()}`);
      return updated;
    }
    const current = await Membership.findOne({ _id, teacherId, ...MINE }).select("status").lean<{ status: MembershipStatus }>();
    if (!current) throw membershipNotFound();
    throw membershipConflict(current.status);
  }

  async function afterDecision(membership: MembershipLean, decision: DecisionKind): Promise<void> {
    try {
      await notify({
        decision,
        membershipId: membership._id,
        studentId: membership.studentId,
        groupId: membership.groupId,
        reason: decision === "rejected" ? (membership.rejectionReason ?? null) : null,
      });
    } catch (error) {
      logger.error(`memberships.notification_failed membershipId=${membership._id.toString()} decision=${decision} error=${errorName(error)}`);
    }
  }

  return {
    async listForStudent(studentId, { status, page, pageSize }) {
      const filter = { studentId, ...MINE, ...(status ? { status } : {}) };
      const [total, rows] = await Promise.all([
        Membership.countDocuments(filter),
        Membership.find(filter).sort({ requestedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<MembershipLean[]>(),
      ]);
      const names = await groupNames(rows.map((row) => row.groupId));
      return {
        memberships: rows.map((row) => toStudentMembership(row, names.get(row.groupId.toString()) ?? { _id: row.groupId, name: "" })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async join(studentId, rawCode) {
      await ensureIndexes();
      // Only an account created by the adult flow (with its age record) may request access (fail closed).
      if ((await StudentProfile.exists({ userId: studentId, schemaVersion: SCHEMA_VERSION })) === null) {
        logger.error(`memberships.integrity.missing_student_profile studentId=${studentId.toString()}`);
        throw studentProfileMissing();
      }
      const group = await lookup(rawCode);
      if (!group) throw invalidGroupCode();
      const { outcome, membership } = await requestMembership(studentId, group, now());
      if (outcome !== "existing") logger.info(`memberships.requested membershipId=${membership._id.toString()} outcome=${outcome}`);
      return { outcome, membership: toStudentMembership(membership, { _id: group.id, name: group.name }) };
    },

    async leave(studentId, membershipId) {
      const _id = new Types.ObjectId(membershipId);
      const at = now();
      const updated = await Membership.findOneAndUpdate(
        { _id, studentId, ...MINE, status: "approved" },
        {
          $set: { status: "removed", removedBy: "student", statusChangedAt: at, statusChangedBy: studentId },
          $push: { history: { $each: [{ status: "removed", at, actor: "student" }], $slice: -MEMBERSHIP_HISTORY_MAX } },
        },
        { returnDocument: "after", runValidators: true },
      ).lean<MembershipLean>();
      if (updated) {
        logger.info(`memberships.left membershipId=${membershipId}`);
        await seats.release(updated.groupId, updated._id, "left");
        return studentView(updated);
      }
      const current = await Membership.findOne({ _id, studentId, ...MINE }).select("status").lean<{ status: MembershipStatus }>();
      if (!current) throw membershipNotFound();
      throw membershipConflict(current.status);
    },

    async listForTeacher(teacherId, groupId, { status, page, pageSize }) {
      const groupObjectId = new Types.ObjectId(groupId);
      // The group must be the caller's: a foreign group is answered exactly like a missing one.
      if ((await Group.exists({ _id: groupObjectId, teacherId, schemaVersion: GROUP_SCHEMA_VERSION })) === null) {
        throw new AppError(404, "NOT_FOUND", "Group not found");
      }
      const filter = { groupId: groupObjectId, teacherId, ...MINE, status };
      const [total, rows, approved] = await Promise.all([
        Membership.countDocuments(filter),
        Membership.find(filter).sort({ requestedAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<MembershipLean[]>(),
        // The real number of approved memberships (not the seats, which may include a reservation in flight).
        Membership.countDocuments({ groupId: groupObjectId, teacherId, ...MINE, status: "approved" }),
      ]);
      // ONE batch lookup for the whole page (no query per row); it also gives each student's account status (P2-C).
      const students = rows.length
        ? await User.find({ _id: { $in: rows.map((row) => row.studentId) }, ...STUDENT_RECORDS }).select(STUDENT_FIELDS).lean<StudentLean[]>()
        : [];
      const byId = new Map(students.map((student) => [student._id.toString(), student]));
      return {
        memberships: rows.map((row) => {
          const student = byId.get(row.studentId.toString()) ?? null;
          if (!student) missingStudent(row);
          return toTeacherMembership(row, student);
        }),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        capacity: { approved, max: GROUP_MAX_APPROVED },
      };
    },

    async approve(teacherId, membershipId) {
      // Clear answers first (none decides anything): missing/foreign → 404, not pending → 409 with the current status.
      const _id = new Types.ObjectId(membershipId);
      const current = await Membership.findOne({ _id, teacherId, ...MINE }).select("status groupId").lean<{ status: MembershipStatus; groupId: Types.ObjectId }>();
      if (!current) throw membershipNotFound();
      if (current.status !== "pending") throw membershipConflict(current.status);
      // 1. The seat (atomic, bounded by 200). 2. The approval (atomic, conditional on `pending`).
      await seats.reserve(current.groupId, teacherId, _id, now());
      let updated: MembershipLean;
      try {
        updated = await decide(teacherId, membershipId, "pending", { status: "approved", removedBy: null, rejectionReason: null }, null);
      } catch (error) {
        await seats.release(current.groupId, _id, "compensation");
        throw error;
      }
      await afterDecision(updated, "approved");
      return teacherView(updated);
    },

    async reject(teacherId, membershipId, reason) {
      const updated = await decide(teacherId, membershipId, "pending", { status: "rejected", removedBy: null, rejectionReason: reason }, reason);
      await afterDecision(updated, "rejected");
      return teacherView(updated);
    },

    async remove(teacherId, membershipId) {
      const updated = await decide(teacherId, membershipId, "approved", { status: "removed", removedBy: "teacher" }, null);
      await seats.release(updated.groupId, updated._id, "removed");
      return teacherView(updated);
    },
  };
}

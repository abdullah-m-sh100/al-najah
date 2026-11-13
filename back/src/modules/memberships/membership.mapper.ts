import { maskEmail } from "../mail/mail.service.js";
import { MEMBERSHIP_REAPPLY_COOLDOWN_MS, type MembershipRemover, type MembershipStatus } from "./membership.constants.js";

/**
 * The only shapes a membership leaves the server in (Sprint 3 contract §P.4): explicit allow-lists. Never returned:
 * `studentId`, `teacherId`, `statusChangedBy`, `history`, `schemaVersion`, `__v`; to students also never the group code,
 * description, owner or members; to teachers never the student's phone, clear email, id, guardian or consent data.
 */

export interface MembershipSource {
  _id: { toString(): string };
  status: MembershipStatus;
  removedBy?: MembershipRemover | null;
  requestedAt: Date;
  statusChangedAt: Date;
  rejectionReason?: string | null;
}

export interface StudentMembershipDto {
  id: string;
  status: MembershipStatus;
  requestedAt: string;
  statusChangedAt: string;
  /** Rejected only (OD-S3-12): the reason the teacher wrote for the student, or `null`. */
  rejectionReason: string | null;
  /** Removed only: `teacher` (no automatic rejoin) or `student` (left). */
  removedBy: MembershipRemover | null;
  /** Rejected or left: from when a new request is accepted (OD-S3-05); `null` otherwise. */
  reapplyAvailableAt: string | null;
  group: { id: string; name: string };
}

export interface TeacherMembershipDto {
  id: string;
  status: MembershipStatus;
  requestedAt: string;
  statusChangedAt: string;
  rejectionReason: string | null;
  removedBy: MembershipRemover | null;
  /** OD-S3-04: name and masked email only. */
  student: { fullName: string; maskedEmail: string };
}

/** When a rejected or voluntarily-left membership may be requested again; `null` when it never (or not yet) can. */
export function reapplyAvailableAt(source: Pick<MembershipSource, "status" | "removedBy" | "statusChangedAt">): Date | null {
  const eligible = source.status === "rejected" || (source.status === "removed" && source.removedBy === "student");
  return eligible ? new Date(source.statusChangedAt.getTime() + MEMBERSHIP_REAPPLY_COOLDOWN_MS) : null;
}

export function toStudentMembership(source: MembershipSource, group: { _id: { toString(): string }; name: string }): StudentMembershipDto {
  const available = reapplyAvailableAt(source);
  return {
    id: source._id.toString(),
    status: source.status,
    requestedAt: source.requestedAt.toISOString(),
    statusChangedAt: source.statusChangedAt.toISOString(),
    rejectionReason: source.status === "rejected" ? (source.rejectionReason ?? null) : null,
    removedBy: source.status === "removed" ? (source.removedBy ?? null) : null,
    reapplyAvailableAt: available ? available.toISOString() : null,
    group: { id: group._id.toString(), name: group.name },
  };
}

export function toTeacherMembership(source: MembershipSource, student: { fullName: string; email: string }): TeacherMembershipDto {
  return {
    id: source._id.toString(),
    status: source.status,
    requestedAt: source.requestedAt.toISOString(),
    statusChangedAt: source.statusChangedAt.toISOString(),
    rejectionReason: source.status === "rejected" ? (source.rejectionReason ?? null) : null,
    removedBy: source.status === "removed" ? (source.removedBy ?? null) : null,
    student: { fullName: student.fullName, maskedEmail: maskEmail(student.email) },
  };
}

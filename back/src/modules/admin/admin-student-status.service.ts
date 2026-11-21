import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION, type AccountStatus } from "../auth/auth.constants.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { User } from "../auth/models/user.model.js";
import type { SessionService } from "../auth/session.service.js";
import { AUDIT_REPAIR_WINDOW_MS } from "../audit/audit.constants.js";
import { createAuditService, type AuditService } from "../audit/audit.service.js";
import type { AdminStudentSummaryDto } from "./admin-students.mapper.js";
import { createAdminStudentsService, type AdminStudentsService } from "./admin-students.service.js";

/**
 * Student suspension and reactivation (Sprint 4.5 P2-B; contract `P2-DECISIONS-AND-IMPLEMENTATION-CONTRACT` sections 6, 7, 9
 * and 10). The only two transitions are `approved -> suspended` and `suspended -> approved`; nothing else changes a student's
 * status here, and nothing else about the student is touched: memberships, seats, lessons, attachments and the profile are
 * never read for writing, and an account is never deleted.
 *
 * ORDER (a standalone `mongod` has no multi-document transaction, so the order IS the design):
 *   1. the audit readiness gate (`503` BEFORE anything changes: nothing is changed that cannot be audited);
 *   2. ONE conditional update of the user: `{ _id, role: "student", schemaVersion: 1, status: <source> }` -> `$set` status,
 *      `statusReason: null`, `statusChangedAt`, `statusChangedBy`. MongoDB applies it atomically: of any number of concurrent
 *      requests exactly one matches; no read decides anything, the filter is the guarantee;
 *   3. (suspension only) every live session of the student is revoked. A failure is logged by ids and does not undo the
 *      change: `requireAuth` re-reads the stored status on every request, so a suspended student is refused anyway;
 *   4. the audit event, keyed by the transition (`<action>:<studentId>:<statusChangedAt ms>`).
 *
 * THE ONE WINDOW. Steps 2 and 4 are different collections and not atomic. If the process stops between them, or the insert
 * fails, the status HAS changed and the event is missing. A failed insert answers `500` (never a success) and logs
 * `admin.audit.write_failed` by ids. The same admin can then repeat the request within `AUDIT_REPAIR_WINDOW_MS` (10 minutes):
 * the repair path below writes the missing event and changes no status. The unique `dedupeKey` makes a retry, or two
 * concurrent retries, one event.
 *
 * REPAIR (decisions D-P2-2, A-7, A-9). It happens ONLY when ALL of these hold on the stored student: the status already is the
 * requested target, `statusChangedBy` is the requesting admin, `statusChangedAt` is set, not in the future and at most ten
 * minutes old, and no event has the key built from that stored `statusChangedAt`. The key comes from the STORED stamp, never
 * from the repair's clock, so it names the original transition and cannot name any other one: a later transition has a later
 * stamp, hence another key and its own conditions. The repair inserts one event, marked `repaired` with the original stamp as
 * `transitionAt`; a reason given during the repair is stored as `reasonSource: "repair_request"`, never as the confirmed
 * original reason (the original reason was kept only in the lost event). Anything else answers `409 STUDENT_STATUS_CONFLICT`.
 *
 * ONE KEY, ONE TRANSITION. The key `<action>:<studentId>:<statusChangedAt ms>` names a transition, so two DIFFERENT
 * transitions of the same action on the same student must never get the same stamp: the unique index would answer the second
 * insert with a duplicate and its event would silently vanish (a frozen or very fast clock, or a clock stepped back, makes
 * that possible). The stamp of a transition is therefore the clock reading, raised to one millisecond after the student's
 * previous stamp when the clock has not moved past it. The previous stamp is part of the SAME conditional update (status AND
 * stamp), so the guarantee is as atomic as the status change itself; and a key that already exists in the log (data written
 * outside this service) makes the stamp move on, or the request is refused with `503` BEFORE anything changes. A normal
 * insert that nevertheless meets its own key can only be the repair of THIS transition (see below), and is logged.
 *
 * CONCURRENT ORIGINAL (fail closed, one process). A repair must not be mistaken for the ordinary completion of a request
 * that is still running: a double submit by the same admin would otherwise produce a "repaired" event with a reason marked as
 * given during a repair. Each request therefore registers itself as a possible mutator of that student BEFORE its conditional
 * update and leaves the registry as soon as it knows it lost (or when it has finished). A request that lost the update and
 * finds another request of this process still mutating the same student answers `409`; only when nobody in this process is
 * mutating that student can it be a repair. This is exact inside one process (the registry is written before the update is
 * sent, so a request that observes the change also observes its writer).
 *
 * LIMIT ACROSS PROCESSES (documented, not solved). The registry cannot see another API process, and the approved persistence
 * model has nothing else that tells "the original crashed" from "the original is still running" (that needs a persisted marker
 * or a lock, both of which need an owner decision). With several processes, a same-admin retry that reaches another process
 * in the gap between the original's update and its insert can write the single event first. What stays true: one event only
 * (the unique key), and its actor, target, statuses and exact transition stamp. What is less exact: the event is marked
 * `repaired` and carries the RETRY's reason (always labelled `reasonSource: "repair_request"`, never the confirmed original);
 * the original request's reason is not stored, and its own insert is reported as a success and logged as
 * `admin.audit.duplicate_event`.
 *
 * PRIVACY. The reason goes into the audit event only. It is never written to a log, never copied to `users.statusReason`
 * (always `null` for a student) and never returned by these routes or by any student or teacher view.
 */

export interface SuspendStudentResult {
  student: AdminStudentSummaryDto;
  /** How many live sessions were revoked; `null` when the revocation failed (logged; the student is blocked anyway). */
  sessionsRevoked: number | null;
}

export interface ReactivateStudentResult {
  student: AdminStudentSummaryDto;
}

export interface AdminStudentStatusService {
  suspend(studentId: string, adminId: Types.ObjectId, reason: string): Promise<SuspendStudentResult>;
  reactivate(studentId: string, adminId: Types.ObjectId, reason: string | null): Promise<ReactivateStudentResult>;
}

export interface AdminStudentStatusServiceOptions {
  /** Revokes the student's sessions (the one session service of the application). */
  sessions: Pick<SessionService, "revokeAllForUser">;
  /** The audit service. Tests inject their own clock and readiness gate. */
  audit?: AuditService;
  /** Builds the answer's student summary. Defaults to the directory service. */
  students?: Pick<AdminStudentsService, "summary">;
  now?: Clock;
}

type Kind = "suspend" | "reactivate";

const TRANSITIONS = {
  suspend: { from: "approved", to: "suspended", action: "student.suspended" },
  reactivate: { from: "suspended", to: "approved", action: "student.reactivated" },
} as const satisfies Record<Kind, { from: AccountStatus; to: AccountStatus; action: "student.suspended" | "student.reactivated" }>;

/** Every query of this module is limited to Sprint 1 student documents; a teacher, an admin or a legacy document is `404`. */
const STUDENTS = { role: "student", schemaVersion: SCHEMA_VERSION } as const;

const notFound = () => new AppError(404, "NOT_FOUND", "Student not found");
const conflict = (status: AccountStatus) =>
  new AppError(409, "STUDENT_STATUS_CONFLICT", "The student's status does not allow this action", { status });
const internal = () => new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");

type StoredStudent = {
  _id: Types.ObjectId;
  status: AccountStatus;
  statusChangedAt?: Date | null;
  statusChangedBy?: Types.ObjectId | null;
};

/** How many consecutive stamps `nextStamp` tries before it refuses (a free stamp is the rule; more than one miss is abnormal data). */
const STAMP_ATTEMPTS = 4;
/** How many times a request re-reads the student after losing the conditional update to another transition, before it answers `409`. */
const READ_ATTEMPTS = 3;

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "unknown");

export function createAdminStudentStatusService(options: AdminStudentStatusServiceOptions): AdminStudentStatusService {
  const now = options.now ?? systemClock;
  const audit = options.audit ?? createAuditService({ now });
  const students = options.students ?? createAdminStudentsService();
  /** Requests of this process that may currently be changing a student's status (see "CONCURRENT ORIGINAL" above). */
  const mutating = new Map<string, number>();
  const enter = (id: Types.ObjectId): void => void mutating.set(id.toString(), (mutating.get(id.toString()) ?? 0) + 1);
  const leave = (id: Types.ObjectId): void => {
    const left = (mutating.get(id.toString()) ?? 1) - 1;
    if (left <= 0) mutating.delete(id.toString());
    else mutating.set(id.toString(), left);
  };

  /** Revokes every live session. A failure never undoes the status change; it is reported as `null`. */
  async function revokeSessions(studentId: Types.ObjectId): Promise<number | null> {
    try {
      const count = await options.sessions.revokeAllForUser(studentId);
      return Number.isInteger(count) && count >= 0 ? count : null;
    } catch (error) {
      logger.error(`admin.students.revoke_failed studentId=${studentId.toString()} error=${errorName(error)}`);
      return null;
    }
  }

  /** The audit key of a transition: its action, the student and the stamp of the status change (03 section 6). */
  const keyOf = (kind: Kind, studentId: Types.ObjectId, stamp: Date): string => `${TRANSITIONS[kind].action}:${studentId.toString()}:${stamp.getTime()}`;

  /**
   * Appends the event. Any failure here comes AFTER the status changed, so it is never answered as a `503` (which a caller
   * reads as "nothing changed"): it is logged by ids (never the reason) and answered as a generic `500`.
   */
  async function recordEvent(kind: Kind, studentId: Types.ObjectId, adminId: Types.ObjectId, stamp: Date, reason: string | null, meta: Record<string, string | number | boolean>): Promise<"recorded" | "duplicate"> {
    const { action, from, to } = TRANSITIONS[kind];
    try {
      const result = await audit.record({
        actorType: "admin",
        actorId: adminId,
        action,
        targetType: "student",
        targetId: studentId,
        before: { status: from },
        after: { status: to },
        reason,
        meta,
        dedupeKey: keyOf(kind, studentId, stamp),
      });
      return result.status;
    } catch (error) {
      logger.error(`admin.audit.write_failed studentId=${studentId.toString()} action=${action} adminId=${adminId.toString()} error=${errorName(error)}`);
      throw internal();
    }
  }

  async function answer(kind: Kind, studentId: Types.ObjectId, sessionsRevoked: number | null): Promise<SuspendStudentResult | ReactivateStudentResult> {
    const student = await students.summary(studentId.toString());
    if (!student) throw notFound(); // not reachable for a student that was just changed; never a success without a student
    return kind === "suspend" ? { student, sessionsRevoked } : { student };
  }

  /**
   * The stamp of the transition about to be made: the clock reading, but never at or before the student's previous stamp (so a
   * key is never reused by a different transition), and never one that already names an event. Refuses before any change
   * (`503`) when no free stamp is found within a few milliseconds.
   */
  async function nextStamp(kind: Kind, studentId: Types.ObjectId, previous: Date | null | undefined): Promise<Date> {
    let ms = now().getTime();
    if (previous instanceof Date && !Number.isNaN(previous.getTime())) ms = Math.max(ms, previous.getTime() + 1);
    for (let attempt = 0; attempt < STAMP_ATTEMPTS; attempt += 1, ms += 1) {
      const stamp = new Date(ms);
      if (!(await audit.has(keyOf(kind, studentId, stamp)))) return stamp;
    }
    logger.error(`admin.students.stamp_unavailable studentId=${studentId.toString()} action=${TRANSITIONS[kind].action}`);
    throw new AppError(503, "SERVICE_UNAVAILABLE", "The audit log is not available yet");
  }

  /** The repair conditions that depend on the stored student (the audit lookup comes after, in `run`). */
  function repairCandidate(kind: Kind, stored: StoredStudent, adminId: Types.ObjectId): Date | null {
    if (stored.status !== TRANSITIONS[kind].to) return null;
    if (!stored.statusChangedBy || !stored.statusChangedBy.equals(adminId)) return null;
    const stamp = stored.statusChangedAt;
    if (!(stamp instanceof Date) || Number.isNaN(stamp.getTime())) return null;
    const age = now().getTime() - stamp.getTime();
    if (age < 0 || age > AUDIT_REPAIR_WINDOW_MS) return null;
    return stamp;
  }

  async function run(kind: Kind, studentId: string, adminId: Types.ObjectId, reason: string | null): Promise<SuspendStudentResult | ReactivateStudentResult> {
    const id = new Types.ObjectId(studentId);
    const { from, to } = TRANSITIONS[kind];

    // 1. Nothing changes unless it can be audited: the unique-key index must exist (503 otherwise).
    await audit.ensureWritable();

    let stored: StoredStudent | null = null;
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
      stored = await User.findOne({ _id: id, ...STUDENTS }).select("status statusChangedAt statusChangedBy").lean<StoredStudent>();
      if (!stored) throw notFound();
      if (stored.status !== from) break; // not in the source status: a conflict, or a repair (below)

      // 2. The transition: one atomic conditional update. It matches only a student STILL in the source status AND still carrying
      //    the stamp that was just read, so the stamp chosen for this transition is later than the one it replaces.
      const at = await nextStamp(kind, id, stored.statusChangedAt);
      enter(id); // registered BEFORE the update is sent (see "CONCURRENT ORIGINAL")
      let mutated = false;
      try {
        const updated = await User.findOneAndUpdate(
          { _id: id, ...STUDENTS, status: from, statusChangedAt: stored.statusChangedAt ?? null },
          { $set: { status: to, statusReason: null, statusChangedAt: at, statusChangedBy: adminId } },
          { returnDocument: "after", runValidators: true, projection: "_id" },
        ).lean<{ _id: Types.ObjectId }>();
        mutated = updated !== null;
      } catch (error) {
        leave(id);
        throw error;
      }

      if (mutated) {
        try {
          logger.info(`admin.students.${to} studentId=${id.toString()} adminId=${adminId.toString()}`);
          // 3. Suspension: revoke every live session (defence in depth: the status alone already blocks the next request).
          const sessionsRevoked = kind === "suspend" ? await revokeSessions(id) : null;
          // 4. The event. A failure is a `500` and the status has changed (repairable, see the module comment).
          const meta: Record<string, string | number | boolean> = {};
          if (kind === "suspend") {
            if (sessionsRevoked === null) meta.sessionsRevokeFailed = true;
            else meta.sessionsRevoked = sessionsRevoked;
          }
          const outcome = await recordEvent(kind, id, adminId, at, reason, meta);
          // The stamp is unique to this transition, so an event already holding its key can only be the repair of THIS transition
          // written by a request of another process (see "LIMIT ACROSS PROCESSES"): the transition is audited, and it is logged.
          if (outcome === "duplicate") logger.warn(`admin.audit.duplicate_event studentId=${id.toString()} action=${TRANSITIONS[kind].action} adminId=${adminId.toString()}`);
          return await answer(kind, id, sessionsRevoked);
        } finally {
          leave(id);
        }
      }
      leave(id); // this request lost: it is not a mutator; the student changed under it, so read it again
    }
    if (!stored) throw notFound();
    if (stored.status === from) {
      // The student kept changing under this request (it was read in the source status every time but lost every update): read the
      // current state once more and answer from it, never from a stale read.
      stored = await User.findOne({ _id: id, ...STUDENTS }).select("status statusChangedAt statusChangedBy").lean<StoredStudent>();
      if (!stored) throw notFound();
    }

    // 5. Not in the source status (or it kept changing under this request): a conflict, or the narrow repair.
    // A request of this process that is still changing this student may be the very original this one would "repair": fail closed.
    const stamp = mutating.has(id.toString()) ? null : repairCandidate(kind, stored, adminId);
    if (stamp !== null && !(await audit.has(keyOf(kind, id, stamp)))) {
      // The status already is the requested one, by this admin, a moment ago, and its event is missing: write that event only.
      const sessionsRevoked = kind === "suspend" ? await revokeSessions(id) : null;
      const meta: Record<string, string | number | boolean> = { repaired: true, transitionAt: stamp.toISOString() };
      if (reason !== null) meta.reasonSource = "repair_request";
      if (kind === "suspend") {
        if (sessionsRevoked === null) meta.sessionsRevokeFailed = true;
        else meta.sessionsRevoked = sessionsRevoked;
      }
      await recordEvent(kind, id, adminId, stamp, reason, meta);
      logger.warn(`admin.students.audit_repaired studentId=${id.toString()} action=${TRANSITIONS[kind].action} adminId=${adminId.toString()}`);
      return answer(kind, id, sessionsRevoked);
    }

    throw conflict(stored.status);
  }

  return {
    suspend: (studentId, adminId, reason) => run("suspend", studentId, adminId, reason) as Promise<SuspendStudentResult>,
    reactivate: (studentId, adminId, reason) => run("reactivate", studentId, adminId, reason) as Promise<ReactivateStudentResult>,
  };
}

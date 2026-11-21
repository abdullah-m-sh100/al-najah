import { Types } from "mongoose";

import { env } from "../../config/env.js";
import { AppError } from "../../utils/app-error.js";
import { AuditInputError, AuditWriteError } from "../audit/audit.errors.js";
import { createAuditService, type AuditService } from "../audit/audit.service.js";
import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION, type AccountStatus } from "../auth/auth.constants.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { TeacherProfile } from "../auth/models/teacher-profile.model.js";
import { User } from "../auth/models/user.model.js";
import type { SessionService } from "../auth/session.service.js";
import { buildLoginUrl, createMailService, type MailService } from "../mail/mail.service.js";
import {
  toAdminTeacherDetails,
  toAdminTeacherSummary,
  type AdminTeacherDetailsDto,
  type AdminTeacherProfileSource,
  type AdminTeacherSummaryDto,
  type AdminTeacherUserSource,
} from "./admin-teachers.mapper.js";
import type { ListTeachersQuery } from "./admin-teachers.schemas.js";

/**
 * Teacher approval (Sprint 2 teacher-approval contract). The admin reviews teachers waiting for approval and approves
 * or rejects them. `users.status` stays the single source of truth (Sprint 1 §2.2); nothing is duplicated.
 *
 * ATOMICITY. A decision is ONE conditional single-document update:
 *     { _id, role: "teacher", schemaVersion: 1, status: "pending_approval" }  →  $set { status, statusReason,
 *                                                                                      statusChangedAt, statusChangedBy }
 * MongoDB applies it atomically, so of any number of concurrent decisions on one teacher (approve/approve,
 * reject/reject, approve/reject) exactly one matches the filter; every other one finds the status already changed and
 * is answered `409 TEACHER_STATUS_CONFLICT` with the current status. No read-then-write decides anything: the reads
 * before the update only choose a clear error, the filter is the guarantee. No transaction is needed (or used): the
 * development server is a standalone `mongod` (Sprint 1 §2.9).
 *
 * SESSIONS. Approval revokes nothing: the next request of the teacher loads the user again (S-6) and sees `approved`.
 * Rejection then revokes every live session of the teacher (Sprint 1 §2.2 side-effect rule). That second write is a
 * different collection and is NOT atomic with the decision; if it fails, the decision stands and the failure is logged,
 * because `requireAuth` checks the stored status on every request and revokes a rejected user's session itself.
 *
 * NOTIFICATION (TA-D-08 / TA-D-13). Only the request whose conditional update matched — the one decision that was
 * committed — notifies the teacher, AFTER the update, with the recipient, name and reason taken from the persisted
 * record (never from the request). A conflict, a validation error, a rate-limited or unauthorised request and a failed
 * update never reach this point, so they send nothing. A failed notification is logged by ids and swallowed: the
 * decision is not undone, not retried, and the response is the normal success. There is no durable queue: a crash
 * between the update and the send loses that notification (documented; a transactional outbox is future work).
 *
 * AUDIT (Sprint 4.5 P2-C, decisions D-P2-1 / O-6 / O-8). After the committed decision (and after the session revocation of a
 * rejection), the decision is recorded as `teacher.approved` / `teacher.rejected` on a BEST-EFFORT basis: the audit block has
 * its own error boundary and can never change the decision, its answer, its errors, the sessions or the email. Without the
 * unique audit index the event is skipped (never written without the uniqueness guarantee) and `admin.audit.skipped` is
 * logged; a failed write logs `admin.audit.write_failed`. Both lines hold ids and a `category` only, never the rejection
 * reason, an email, a token or a driver message. There is no retry, no repair and no backfill: a decision made while the
 * audit was unavailable simply has no event, and decisions made before the audit existed get none either.
 *
 * Only Sprint 1 documents (`schemaVersion: 1`) are read or changed; legacy documents are invisible (Sprint 1 §6.5).
 */

export type TeacherDecision = "approved" | "rejected";

export interface TeacherListResult {
  teachers: AdminTeacherSummaryDto[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface TeacherApprovalService {
  list(query: ListTeachersQuery): Promise<TeacherListResult>;
  get(teacherId: string): Promise<AdminTeacherDetailsDto>;
  approve(teacherId: string, adminId: Types.ObjectId): Promise<AdminTeacherDetailsDto>;
  reject(teacherId: string, adminId: Types.ObjectId, reason: string | null): Promise<AdminTeacherDetailsDto>;
}

export interface TeacherApprovalServiceOptions {
  sessions: SessionService;
  now?: Clock;
  /** Defaults to the environment's mail service (local outbox in development when enabled; unconfigured in production). */
  mail?: MailService;
  /** Public login page linked from the approval email. Defaults to `{FRONTEND_URL}/login`. */
  loginUrl?: string;
  /** The audit service (best effort here). The application shares one instance with the student status actions. */
  audit?: AuditService;
}

/** Fields the admin API reads from `users`. Secrets are `select: false` on the model and are never requested. */
const USER_FIELDS = "fullName email phone status statusReason statusChangedAt emailVerifiedAt createdAt lastLoginAt";
type DecidedTeacher = { _id: Types.ObjectId; fullName: string; email: string; status: AccountStatus; statusReason?: string | null };
const PROFILE_FIELDS = "userId subjects gradeLevels yearsOfExperience bio";

/** Every query of this module is limited to Sprint 1 teacher documents. */
const TEACHERS = { role: "teacher", schemaVersion: SCHEMA_VERSION } as const;

const notFound = () => new AppError(404, "NOT_FOUND", "Teacher not found");

const conflict = (status: AccountStatus) =>
  new AppError(409, "TEACHER_STATUS_CONFLICT", "The teacher's status does not allow this decision", { status });

const profileMissing = () =>
  new AppError(409, "TEACHER_PROFILE_MISSING", "The teacher's profile is missing; no decision can be recorded");

type LeanUser = AdminTeacherUserSource & { _id: Types.ObjectId };

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "unknown");
type LeanProfile = AdminTeacherProfileSource & { userId: Types.ObjectId };

export function createTeacherApprovalService(options: TeacherApprovalServiceOptions): TeacherApprovalService {
  const now = options.now ?? systemClock;
  const mail = options.mail ?? createMailService(env.NODE_ENV, { localOutbox: env.MAIL_LOCAL_OUTBOX });
  const loginUrl = options.loginUrl ?? buildLoginUrl(env.FRONTEND_URL);
  const audit = options.audit ?? createAuditService({ now });

  /**
   * Best effort, after the commit: records the decision, or logs why it could not. Its boundary covers ONLY the audit calls
   * (the decision is already stored and is never undone or retried); it never throws. The index gate answers the same `503`
   * for a missing index and for an index inspection that failed, so the category says "unavailable", not "missing" (the gate's
   * own `audit.index_unavailable` / `audit.readiness_failed` line tells which).
   */
  async function recordDecision(teacherId: Types.ObjectId, adminId: Types.ObjectId, to: TeacherDecision, stamp: Date, reason: string | null): Promise<void> {
    const action = to === "approved" ? "teacher.approved" : "teacher.rejected";
    const ids = `action=${action} teacherId=${teacherId.toString()} adminId=${adminId.toString()}`;
    try {
      await audit.ensureWritable();
    } catch (error) {
      const category = error instanceof AppError && error.statusCode === 503 ? "index_unavailable" : "unexpected";
      logger.warn(`admin.audit.skipped category=${category} ${ids}${category === "unexpected" ? ` error=${errorName(error)}` : ""}`);
      return;
    }
    try {
      const result = await audit.record({
        actorType: "admin",
        actorId: adminId,
        action,
        targetType: "teacher",
        targetId: teacherId,
        before: { status: "pending_approval" },
        after: { status: to },
        reason: to === "rejected" ? reason : null,
        meta: {},
        dedupeKey: `${action}:${teacherId.toString()}:${stamp.getTime()}`,
      });
      if (result.status === "duplicate") logger.warn(`admin.audit.skipped category=duplicate ${ids}`);
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 503) logger.warn(`admin.audit.skipped category=index_unavailable ${ids}`);
      else if (error instanceof AuditWriteError) logger.error(`admin.audit.write_failed category=write_failed ${ids} error=${error.errorName}`);
      else if (error instanceof AuditInputError) logger.error(`admin.audit.write_failed category=invalid_event ${ids}`);
      else logger.error(`admin.audit.write_failed category=unexpected ${ids} error=${errorName(error)}`);
    }
  }

  /** Best effort, after the commit. Never throws; logs ids, the decision and the error class only. */
  async function notify(teacher: DecidedTeacher, decision: TeacherDecision): Promise<void> {
    try {
      await mail.sendTeacherDecisionEmail({
        to: teacher.email,
        fullName: teacher.fullName,
        decision,
        reason: decision === "rejected" ? (teacher.statusReason ?? null) : null,
        loginUrl,
      });
    } catch (error) {
      logger.error(
        `admin.teachers.notification_failed teacherId=${teacher._id.toString()} decision=${decision} error=${error instanceof Error ? error.name : "unknown"}`,
      );
    }
  }

  async function findTeacher(teacherId: string): Promise<LeanUser | null> {
    return User.findOne({ _id: new Types.ObjectId(teacherId), ...TEACHERS }).select(USER_FIELDS).lean<LeanUser>();
  }

  async function findProfile(userId: Types.ObjectId): Promise<LeanProfile | null> {
    return TeacherProfile.findOne({ userId }).select(PROFILE_FIELDS).lean<LeanProfile>();
  }

  async function decide(teacherId: string, adminId: Types.ObjectId, to: TeacherDecision, reason: string | null) {
    // 1. Clear answers before writing (none of them decides anything).
    const teacher = await findTeacher(teacherId);
    if (!teacher) throw notFound();
    if (teacher.status !== "pending_approval") throw conflict(teacher.status);
    const profile = await findProfile(teacher._id);
    if (!profile) {
      logger.error(`admin.teachers.integrity.missing_profile teacherId=${teacher._id.toString()}`);
      throw profileMissing();
    }

    // 2. The decision: one atomic conditional update. Only a teacher STILL pending can match.
    const at = now();
    const updated = await User.findOneAndUpdate(
      { _id: teacher._id, ...TEACHERS, status: "pending_approval" },
      {
        $set: {
          status: to,
          statusReason: to === "rejected" ? reason : null,
          statusChangedAt: at,
          statusChangedBy: adminId,
        },
      },
      { returnDocument: "after", runValidators: true, projection: USER_FIELDS },
    ).lean<LeanUser>();

    if (!updated) {
      // Another decision won the race (or the document vanished): report the status as it is now.
      const current = await findTeacher(teacherId);
      if (!current) throw notFound();
      throw conflict(current.status);
    }

    logger.info(`admin.teachers.${to} teacherId=${updated._id.toString()} adminId=${adminId.toString()}`);

    // 3. Rejection: revoke every live session. Defence in depth, not the guarantee (see the module comment).
    if (to === "rejected") {
      try {
        await options.sessions.revokeAllForUser(updated._id);
      } catch (error) {
        logger.error(
          `admin.teachers.revoke_failed teacherId=${updated._id.toString()} error=${error instanceof Error ? error.name : "unknown"}`,
        );
      }
    }

    // 4. Audit, best effort (its own error boundary; see the module comment). The stored reason, never the request's.
    if (updated.status === "approved" || updated.status === "rejected") {
      await recordDecision(updated._id, adminId, updated.status, at, updated.status === "rejected" ? (updated.statusReason ?? null) : null);
    }

    // 5. Notify the teacher about the decision that was actually stored (the persisted status decides which email).
    if (updated.status === "approved" || updated.status === "rejected") await notify(updated as DecidedTeacher, updated.status);

    return toAdminTeacherDetails(updated, profile);
  }

  return {
    async list({ status, page, pageSize }) {
      const filter = { ...TEACHERS, ...(status ? { status } : {}) };
      const [total, users] = await Promise.all([
        User.countDocuments(filter),
        User.find(filter)
          // Stable order: newest first, `_id` breaks ties between equal timestamps.
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .select(USER_FIELDS)
          .lean<LeanUser[]>(),
      ]);
      const profiles = users.length
        ? await TeacherProfile.find({ userId: { $in: users.map((user) => user._id) } })
            .select(PROFILE_FIELDS)
            .lean<LeanProfile[]>()
        : [];
      const byUser = new Map(profiles.map((profile) => [profile.userId.toString(), profile]));
      return {
        teachers: users.map((user) => toAdminTeacherSummary(user, byUser.get(user._id.toString()) ?? null)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async get(teacherId) {
      const teacher = await findTeacher(teacherId);
      if (!teacher) throw notFound();
      return toAdminTeacherDetails(teacher, await findProfile(teacher._id));
    },

    approve: (teacherId, adminId) => decide(teacherId, adminId, "approved", null),
    reject: (teacherId, adminId, reason) => decide(teacherId, adminId, "rejected", reason),
  };
}

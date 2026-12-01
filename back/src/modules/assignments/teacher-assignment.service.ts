import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { User } from "../auth/models/user.model.js";
import { ownedGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { MEMBERSHIP_SCHEMA_VERSION } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import { groupHasWorkspace } from "../quizzes/quiz-access.js";
import { ASSIGNMENT_SCHEMA_VERSION } from "./assignment.constants.js";
import {
  assignmentLocked,
  assignmentNotFound,
  assignmentRevisionConflict,
  assignmentStatusConflict,
  assignmentWorkspaceUnsupported,
  gradeRevisionConflict,
  submissionNotFound,
  submissionRevisionConflict,
} from "./assignment.errors.js";
import {
  toTeacherAssignment,
  toTeacherAssignmentSummary,
  toTeacherSubmission,
  toTeacherSubmissionRow,
  type Participation,
  type TeacherAssignmentDto,
  type TeacherAssignmentSummaryDto,
  type TeacherSubmissionDto,
  type TeacherSubmissionRowDto,
} from "./assignment.mapper.js";
import { isValidScore } from "./assignment-rules.js";
import { createAssignmentIndexGuard, ownedAssignment } from "./assignment-access.js";
import type { CreateAssignmentInput, GradeInput, UpdateAssignmentInput } from "./assignment.schemas.js";
import { Assignment, type AssignmentLean } from "./models/assignment.model.js";
import { Submission, type SubmissionLean } from "./models/submission.model.js";
import { AppError } from "../../utils/app-error.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * Teacher assignment management and grading (contract §5–§8, §10). Ownership: `teacherId` from the session in every
 * filter. Every state change is ONE conditional update holding the expected `revision` (and `gradeRevision` for grades);
 * losers get `409`. No multi-document transaction is used or claimed.
 */

export interface TeacherAssignmentList {
  group: { id: string; name: string };
  assignments: TeacherAssignmentSummaryDto[];
  pagination: Pagination;
}

export interface TeacherSubmissionList {
  assignment: { id: string; title: string; maxScore: number };
  submissions: TeacherSubmissionRowDto[];
  pagination: Pagination;
  participation: Participation & { members: number };
}

/** What a download needs: the stored key and the name to offer — never exposed in a response body. */
export interface SubmissionFileRef {
  _id: Types.ObjectId;
  pdf: { storageKey: string; originalName: string };
}

export interface TeacherAssignmentService {
  list(teacherId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<TeacherAssignmentList>;
  create(teacherId: Types.ObjectId, groupId: string, input: CreateAssignmentInput): Promise<TeacherAssignmentDto>;
  get(teacherId: Types.ObjectId, assignmentId: string): Promise<{ assignment: TeacherAssignmentDto; group: { id: string; name: string } }>;
  update(teacherId: Types.ObjectId, assignmentId: string, input: UpdateAssignmentInput): Promise<TeacherAssignmentDto>;
  publish(teacherId: Types.ObjectId, assignmentId: string, revision: number): Promise<TeacherAssignmentDto>;
  submissions(teacherId: Types.ObjectId, assignmentId: string, query: { page: number; pageSize: number }): Promise<TeacherSubmissionList>;
  submission(teacherId: Types.ObjectId, assignmentId: string, submissionId: string): Promise<{ assignment: { id: string; title: string; maxScore: number }; submission: TeacherSubmissionDto }>;
  grade(teacherId: Types.ObjectId, assignmentId: string, submissionId: string, input: GradeInput): Promise<TeacherSubmissionDto>;
  fileOf(teacherId: Types.ObjectId, assignmentId: string, submissionId: string): Promise<SubmissionFileRef>;
}

export interface TeacherAssignmentServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  notifier?: NotificationDispatcher;
}

const MINE = { schemaVersion: ASSIGNMENT_SCHEMA_VERSION } as const;
const NONE: Participation = { submissions: 0, graded: 0 };

/** Submitted / graded counts per assignment (one aggregate over the `assignmentId_1_studentId_1` prefix). */
async function participationOf(assignmentIds: Types.ObjectId[]): Promise<Map<string, Participation>> {
  const map = new Map<string, Participation>();
  if (assignmentIds.length === 0) return map;
  const rows = await Submission.aggregate<{ _id: { assignmentId: Types.ObjectId; status: string }; n: number }>([
    { $match: { assignmentId: { $in: assignmentIds }, ...MINE } },
    { $group: { _id: { assignmentId: "$assignmentId", status: "$status" }, n: { $sum: 1 } } },
  ]);
  for (const row of rows) {
    const key = row._id.assignmentId.toString();
    const entry = map.get(key) ?? { submissions: 0, graded: 0 };
    entry.submissions += row.n;
    if (row._id.status === "graded") entry.graded += row.n;
    map.set(key, entry);
  }
  return map;
}

export function createTeacherAssignmentService(options: TeacherAssignmentServiceOptions = {}): TeacherAssignmentService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createAssignmentIndexGuard();
  const notifier = options.notifier;

  const members = (groupId: Types.ObjectId) => Membership.countDocuments({ groupId, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION });

  async function view(a: AssignmentLean, at: Date): Promise<TeacherAssignmentDto> {
    const [participation, count] = await Promise.all([participationOf([a._id]), members(a.groupId)]);
    return toTeacherAssignment(a, participation.get(a._id.toString()) ?? NONE, count, at);
  }

  async function nameOf(studentId: Types.ObjectId): Promise<string> {
    const user = await User.findById(studentId).select("fullName").lean<{ fullName: string }>();
    return user?.fullName ?? "";
  }

  return {
    async list(teacherId, groupId, { page, pageSize }) {
      const group = await ownedGroup(teacherId, groupId);
      const at = now();
      const filter = { groupId: group._id, teacherId, ...MINE };
      const [total, rows] = await Promise.all([Assignment.countDocuments(filter), Assignment.find(filter).sort({ _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<AssignmentLean[]>()]);
      const participation = await participationOf(rows.map((r) => r._id));
      return {
        group: { id: group._id.toString(), name: group.name },
        assignments: rows.map((r) => toTeacherAssignmentSummary(r, participation.get(r._id.toString()) ?? NONE, at)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async create(teacherId, groupId, input) {
      await ensureIndexes();
      const group = await ownedGroup(teacherId, groupId);
      if (await groupHasWorkspace(group._id)) throw assignmentWorkspaceUnsupported();
      const created = await Assignment.create({
        groupId: group._id,
        teacherId,
        title: input.title,
        instructions: input.instructions,
        status: "draft",
        submissionMode: input.submissionMode,
        maxScore: input.maxScore,
        dueAt: input.dueAt,
        revision: 1,
        schemaVersion: ASSIGNMENT_SCHEMA_VERSION,
      });
      logger.info(`assignments.created assignmentId=${created._id.toString()} groupId=${group._id.toString()}`);
      return view(created.toObject() as AssignmentLean, now());
    },

    async get(teacherId, assignmentId) {
      const assignment = await ownedAssignment(teacherId, assignmentId);
      const group = await ownedGroup(teacherId, assignment.groupId.toString());
      return { assignment: await view(assignment, now()), group: { id: group._id.toString(), name: group.name } };
    },

    async update(teacherId, assignmentId, input) {
      const _id = new Types.ObjectId(assignmentId);
      const editable = { title: input.title, instructions: input.instructions, dueAt: input.dueAt };
      // 1. Nothing locks the assignment yet: every field may change.
      const open = await Assignment.findOneAndUpdate(
        { _id, teacherId, ...MINE, lockedAt: null, revision: input.revision },
        { $set: { ...editable, submissionMode: input.submissionMode, maxScore: input.maxScore }, $inc: { revision: 1 } },
        { returnDocument: "after", runValidators: true },
      ).lean<AssignmentLean>();
      if (open) return view(open, now());

      const current = await Assignment.findOne({ _id, teacherId, ...MINE }).lean<AssignmentLean>();
      if (!current) throw assignmentNotFound();
      if (current.revision !== input.revision) throw assignmentRevisionConflict(current.revision);
      // 2. Locked (a submission exists): only title / instructions / deadline; the filter PINS the frozen fields.
      if (current.lockedAt !== null && (current.maxScore !== input.maxScore || current.submissionMode !== input.submissionMode)) throw assignmentLocked();
      const pinned = await Assignment.findOneAndUpdate(
        { _id, teacherId, ...MINE, revision: input.revision, maxScore: current.maxScore, submissionMode: current.submissionMode },
        { $set: editable, $inc: { revision: 1 } },
        { returnDocument: "after", runValidators: true },
      ).lean<AssignmentLean>();
      if (pinned) return view(pinned, now());
      const after = await Assignment.findOne({ _id, teacherId, ...MINE }).select("revision").lean<{ revision: number }>();
      throw assignmentRevisionConflict(after?.revision ?? current.revision);
    },

    async publish(teacherId, assignmentId, revision) {
      const _id = new Types.ObjectId(assignmentId);
      const at = now();
      const published = await Assignment.findOneAndUpdate(
        { _id, teacherId, ...MINE, status: "draft", revision },
        { $set: { status: "published", publishedAt: at }, $inc: { revision: 1 } },
        { returnDocument: "after" },
      ).lean<AssignmentLean>();
      if (!published) {
        const current = await Assignment.findOne({ _id, teacherId, ...MINE }).select("status revision").lean<Pick<AssignmentLean, "status" | "revision">>();
        if (!current) throw assignmentNotFound();
        if (current.status !== "draft") throw assignmentStatusConflict(current.status);
        throw assignmentRevisionConflict(current.revision);
      }
      logger.info(`assignments.published assignmentId=${assignmentId} teacherId=${teacherId.toString()}`);
      await notifyGroupEvent(notifier, published.groupId, (groupName) => ({
        type: "assignment_published",
        assignmentId: published._id,
        groupId: published.groupId,
        groupName,
        teacherId,
        title: published.title,
      }));
      return view(published, at);
    },

    async submissions(teacherId, assignmentId, { page, pageSize }) {
      const assignment = await ownedAssignment(teacherId, assignmentId);
      const filter = { assignmentId: assignment._id, ...MINE };
      const [total, rows, participation, count] = await Promise.all([
        Submission.countDocuments(filter),
        Submission.find(filter).sort({ _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean<SubmissionLean[]>(),
        participationOf([assignment._id]),
        members(assignment.groupId),
      ]);
      const users = rows.length ? await User.find({ _id: { $in: rows.map((r) => r.studentId) } }).select("fullName").lean<Array<{ _id: Types.ObjectId; fullName: string }>>() : [];
      const names = new Map(users.map((u) => [u._id.toString(), u.fullName]));
      return {
        assignment: { id: assignment._id.toString(), title: assignment.title, maxScore: assignment.maxScore },
        submissions: rows.map((r) => toTeacherSubmissionRow(r, names.get(r.studentId.toString()) ?? "", assignment.maxScore)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        participation: { ...(participation.get(assignment._id.toString()) ?? NONE), members: count },
      };
    },

    async submission(teacherId, assignmentId, submissionId) {
      const assignment = await ownedAssignment(teacherId, assignmentId);
      const found = await Submission.findOne({ _id: new Types.ObjectId(submissionId), assignmentId: assignment._id, ...MINE }).lean<SubmissionLean>();
      if (!found) throw submissionNotFound();
      return {
        assignment: { id: assignment._id.toString(), title: assignment.title, maxScore: assignment.maxScore },
        submission: toTeacherSubmission(found, await nameOf(found.studentId), assignment.maxScore),
      };
    },

    async grade(teacherId, assignmentId, submissionId, input) {
      const assignment = await ownedAssignment(teacherId, assignmentId);
      if (!isValidScore(input.score, assignment.maxScore)) {
        throw new AppError(400, "VALIDATION_ERROR", "Request validation failed", [{ path: "score", code: "out_of_range", message: "Value is out of the allowed range" }]);
      }
      const _id = new Types.ObjectId(submissionId);
      const at = now();
      const graded = await Submission.findOneAndUpdate(
        { _id, assignmentId: assignment._id, teacherId, ...MINE, revision: input.revision, gradeRevision: input.gradeRevision },
        { $set: { status: "graded", score: input.score, feedback: input.feedback, gradedAt: at }, $inc: { gradeRevision: 1 } },
        { returnDocument: "after", runValidators: true },
      ).lean<SubmissionLean>();
      if (!graded) {
        const current = await Submission.findOne({ _id, assignmentId: assignment._id, teacherId, ...MINE }).select("revision gradeRevision").lean<Pick<SubmissionLean, "revision" | "gradeRevision">>();
        if (!current) throw submissionNotFound();
        if (current.revision !== input.revision) throw submissionRevisionConflict(current.revision);
        throw gradeRevisionConflict(current.gradeRevision);
      }
      logger.info(`assignments.graded assignmentId=${assignmentId} teacherId=${teacherId.toString()}`);
      // The FIRST grade only (S7-06): a later correction notifies nobody.
      if (input.gradeRevision === 0) {
        await notifyGroupEvent(notifier, assignment.groupId, (groupName) => ({
          type: "assignment_graded",
          submissionId: graded._id,
          assignmentId: assignment._id,
          assignmentTitle: assignment.title,
          groupId: assignment.groupId,
          groupName,
          studentId: graded.studentId,
        }));
      }
      return toTeacherSubmission(graded, await nameOf(graded.studentId), assignment.maxScore);
    },

    async fileOf(teacherId, assignmentId, submissionId) {
      const assignment = await ownedAssignment(teacherId, assignmentId);
      const found = await Submission.findOne({ _id: new Types.ObjectId(submissionId), assignmentId: assignment._id, ...MINE }).lean<SubmissionLean>();
      if (!found?.file) throw submissionNotFound();
      return { _id: found._id, pdf: { storageKey: found.file.storageKey, originalName: found.file.originalName } };
    },
  };
}

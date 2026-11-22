import type { Types } from "mongoose";

import { systemClock, type Clock } from "../auth/clock.js";
import { requireStudentGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { ASSIGNMENT_SCHEMA_VERSION } from "./assignment.constants.js";
import { assignmentClosed, submissionInvalid, submissionNotFound } from "./assignment.errors.js";
import { toStudentAssignment, toStudentAssignmentSummary, toStudentSubmission, type StudentAssignmentDto, type StudentAssignmentSummaryDto, type StudentSubmissionDto } from "./assignment.mapper.js";
import { isClosed, modeAllowsText } from "./assignment-rules.js";
import { createAssignmentIndexGuard, readableAssignment } from "./assignment-access.js";
import type { SubmitTextInput } from "./assignment.schemas.js";
import { Assignment, type AssignmentLean } from "./models/assignment.model.js";
import { Submission, type SubmissionLean } from "./models/submission.model.js";
import { createFirstSubmission, currentSubmission, replaceSubmission } from "./submission-writes.js";
import type { SubmissionFileRef } from "./teacher-assignment.service.js";

/**
 * Student assignments (contract §5–§8). The student of every query is the session user. A submission belongs to the
 * student alone; the grade and the feedback appear only once saved by the teacher. The deadline is decided by the server
 * clock only. Replacement is ONE conditional update guarded by `revision`.
 */

export interface StudentAssignmentList {
  group: { id: string; name: string };
  assignments: StudentAssignmentSummaryDto[];
  pagination: Pagination;
}

export interface StudentAssignmentService {
  list(studentId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<StudentAssignmentList>;
  get(studentId: Types.ObjectId, assignmentId: string): Promise<StudentAssignmentDto & { group: { id: string; name: string } }>;
  submitText(studentId: Types.ObjectId, assignmentId: string, input: SubmitTextInput): Promise<StudentSubmissionDto>;
  fileOf(studentId: Types.ObjectId, assignmentId: string): Promise<SubmissionFileRef>;
}

export interface StudentAssignmentServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
}

const MINE = { schemaVersion: ASSIGNMENT_SCHEMA_VERSION } as const;

export function createStudentAssignmentService(options: StudentAssignmentServiceOptions = {}): StudentAssignmentService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createAssignmentIndexGuard();

  return {
    async list(studentId, groupId, { page, pageSize }) {
      const group = await requireStudentGroup(studentId, groupId);
      const at = now();
      const filter = { groupId: group._id, status: "published" as const, ...MINE };
      const [total, rows] = await Promise.all([Assignment.countDocuments(filter), Assignment.find(filter).sort({ _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<AssignmentLean[]>()]);
      const submissions = rows.length ? await Submission.find({ assignmentId: { $in: rows.map((r) => r._id) }, studentId, ...MINE }).lean<SubmissionLean[]>() : [];
      const byAssignment = new Map(submissions.map((s) => [s.assignmentId.toString(), s]));
      return {
        group: { id: group._id.toString(), name: group.name },
        assignments: rows.map((r) => toStudentAssignmentSummary(r, byAssignment.get(r._id.toString()) ?? null, at)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async get(studentId, assignmentId) {
      const { assignment, group } = await readableAssignment(studentId, assignmentId);
      const submission = await currentSubmission(assignment._id, studentId);
      return { ...toStudentAssignment(assignment, submission, now()), group: { id: group._id.toString(), name: group.name } };
    },

    async submitText(studentId, assignmentId, input) {
      await ensureIndexes();
      const { assignment } = await readableAssignment(studentId, assignmentId);
      if (!modeAllowsText(assignment.submissionMode)) throw submissionInvalid("mode_text_not_allowed");
      const at = now();
      if (isClosed(assignment.dueAt, at)) throw assignmentClosed(assignment.dueAt);
      const saved =
        input.revision === 0
          ? await createFirstSubmission(assignment, studentId, { text: input.text, file: null }, at)
          : await replaceSubmission(assignment, studentId, input.revision, { text: input.text }, at);
      return toStudentSubmission(saved, assignment.maxScore);
    },

    async fileOf(studentId, assignmentId) {
      const { assignment } = await readableAssignment(studentId, assignmentId);
      const submission = await currentSubmission(assignment._id, studentId);
      if (!submission?.file) throw submissionNotFound();
      return { _id: submission._id, pdf: { storageKey: submission.file.storageKey, originalName: submission.file.originalName } };
    },
  };
}

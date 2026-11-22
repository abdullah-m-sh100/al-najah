import type { AssignmentStatus, SubmissionMode, SubmissionStatus } from "./assignment.constants.js";
import { isClosed, percentOfScore } from "./assignment-rules.js";
import type { AssignmentLean } from "./models/assignment.model.js";
import type { SubmissionLean } from "./models/submission.model.js";

/**
 * The only shapes assignments leave the server in (contract §10): explicit allow-lists. Never returned: `teacherId`,
 * `studentId`, `storageKey`, `sha256`, any path, `schemaVersion`, `__v`. A student's grade and feedback appear only once
 * the submission is `graded` (S6-13); other students' data never appears in any student DTO.
 */

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

export interface FileDto {
  fileName: string;
  sizeBytes: number;
}

export interface ScoreDto {
  score: number;
  maxScore: number;
  percent: number;
}

export interface GradeDto extends ScoreDto {
  feedback: string | null;
  gradedAt: string;
}

export interface Participation {
  submissions: number;
  graded: number;
}

export interface TeacherAssignmentSummaryDto {
  id: string;
  title: string;
  instructions: string | null;
  status: AssignmentStatus;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: string | null;
  closed: boolean;
  revision: number;
  locked: boolean;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  participation: Participation;
}

export interface TeacherAssignmentDto extends TeacherAssignmentSummaryDto {
  /** Approved members of the group right now (for "who has not submitted"). */
  members: number;
}

export interface StudentSubmissionDto {
  status: SubmissionStatus;
  revision: number;
  text: string | null;
  file: FileDto | null;
  submittedAt: string;
  replacedAt: string | null;
  /** Present ONLY once the teacher saved a grade. */
  grade: GradeDto | null;
}

export interface StudentSubmissionSummaryDto {
  status: SubmissionStatus;
  submittedAt: string;
  grade: ScoreDto | null;
}

export interface StudentAssignmentSummaryDto {
  id: string;
  title: string;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: string | null;
  closed: boolean;
  submission: StudentSubmissionSummaryDto | null;
}

export interface StudentAssignmentDto extends Omit<StudentAssignmentSummaryDto, "submission"> {
  instructions: string | null;
  submission: StudentSubmissionDto | null;
}

export interface TeacherSubmissionRowDto {
  id: string;
  student: { fullName: string };
  status: SubmissionStatus;
  hasText: boolean;
  hasFile: boolean;
  submittedAt: string;
  replacedAt: string | null;
  revision: number;
  gradeRevision: number;
  grade: ScoreDto | null;
}

export interface TeacherSubmissionDto extends TeacherSubmissionRowDto {
  text: string | null;
  file: FileDto | null;
  feedback: string | null;
  gradedAt: string | null;
}

export function toTeacherAssignmentSummary(a: AssignmentLean, participation: Participation, at: Date): TeacherAssignmentSummaryDto {
  return {
    id: a._id.toString(),
    title: a.title,
    instructions: a.instructions,
    status: a.status,
    submissionMode: a.submissionMode,
    maxScore: a.maxScore,
    dueAt: iso(a.dueAt),
    closed: isClosed(a.dueAt, at),
    revision: a.revision,
    locked: a.lockedAt !== null,
    publishedAt: iso(a.publishedAt),
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    participation,
  };
}

export const toTeacherAssignment = (a: AssignmentLean, participation: Participation, members: number, at: Date): TeacherAssignmentDto => ({
  ...toTeacherAssignmentSummary(a, participation, at),
  members,
});

const fileOf = (s: SubmissionLean): FileDto | null => (s.file ? { fileName: s.file.originalName, sizeBytes: s.file.sizeBytes } : null);

function scoreOf(s: SubmissionLean, maxScore: number): ScoreDto | null {
  if (s.status !== "graded" || s.score === null) return null;
  return { score: s.score, maxScore, percent: percentOfScore(s.score, maxScore) };
}

export function toStudentSubmission(s: SubmissionLean, maxScore: number): StudentSubmissionDto {
  const score = scoreOf(s, maxScore);
  return {
    status: s.status,
    revision: s.revision,
    text: s.text,
    file: fileOf(s),
    submittedAt: s.submittedAt.toISOString(),
    replacedAt: iso(s.replacedAt),
    grade: score && s.gradedAt ? { ...score, feedback: s.feedback, gradedAt: s.gradedAt.toISOString() } : null,
  };
}

export function toStudentAssignmentSummary(a: AssignmentLean, s: SubmissionLean | null, at: Date): StudentAssignmentSummaryDto {
  return {
    id: a._id.toString(),
    title: a.title,
    submissionMode: a.submissionMode,
    maxScore: a.maxScore,
    dueAt: iso(a.dueAt),
    closed: isClosed(a.dueAt, at),
    submission: s ? { status: s.status, submittedAt: s.submittedAt.toISOString(), grade: scoreOf(s, a.maxScore) } : null,
  };
}

export function toStudentAssignment(a: AssignmentLean, s: SubmissionLean | null, at: Date): StudentAssignmentDto {
  const { submission: _summary, ...rest } = toStudentAssignmentSummary(a, s, at);
  void _summary;
  return { ...rest, instructions: a.instructions, submission: s ? toStudentSubmission(s, a.maxScore) : null };
}

export function toTeacherSubmissionRow(s: SubmissionLean, fullName: string, maxScore: number): TeacherSubmissionRowDto {
  return {
    id: s._id.toString(),
    student: { fullName },
    status: s.status,
    hasText: s.text !== null,
    hasFile: s.file !== null,
    submittedAt: s.submittedAt.toISOString(),
    replacedAt: iso(s.replacedAt),
    revision: s.revision,
    gradeRevision: s.gradeRevision,
    grade: scoreOf(s, maxScore),
  };
}

export const toTeacherSubmission = (s: SubmissionLean, fullName: string, maxScore: number): TeacherSubmissionDto => ({
  ...toTeacherSubmissionRow(s, fullName, maxScore),
  text: s.text,
  file: fileOf(s),
  feedback: s.feedback,
  gradedAt: iso(s.gradedAt),
});

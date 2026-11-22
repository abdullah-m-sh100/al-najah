/**
 * Assignments — mirror of `back/docs/contracts/sprint6-assignments-discussions-contract.md` §10 (and `assignment.mapper.ts`).
 * Only fields the API returns exist here: no storage key, digest, path or user id. A student's grade and feedback exist only
 * once the teacher saved a grade.
 */

export type AssignmentStatus = "draft" | "published";
export type SubmissionMode = "text" | "pdf" | "text_or_pdf";
export type SubmissionStatus = "submitted" | "graded";

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface FileInfo {
  fileName: string;
  sizeBytes: number;
}

export interface Score {
  score: number;
  maxScore: number;
  percent: number;
}

export interface Grade extends Score {
  feedback: string | null;
  gradedAt: string;
}

export interface Participation {
  submissions: number;
  graded: number;
}

export interface TeacherAssignmentSummary {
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

export interface TeacherAssignment extends TeacherAssignmentSummary {
  members: number;
}

export interface TeacherAssignmentListResponse {
  group: { id: string; name: string };
  assignments: TeacherAssignmentSummary[];
  pagination: Pagination;
}

export interface TeacherAssignmentResponse {
  assignment: TeacherAssignment;
  group: { id: string; name: string };
}

export interface TeacherSubmissionRow {
  id: string;
  student: { fullName: string };
  status: SubmissionStatus;
  hasText: boolean;
  hasFile: boolean;
  submittedAt: string;
  replacedAt: string | null;
  revision: number;
  gradeRevision: number;
  grade: Score | null;
}

export interface TeacherSubmission extends TeacherSubmissionRow {
  text: string | null;
  file: FileInfo | null;
  feedback: string | null;
  gradedAt: string | null;
}

export interface TeacherSubmissionListResponse {
  assignment: { id: string; title: string; maxScore: number };
  submissions: TeacherSubmissionRow[];
  pagination: Pagination;
  participation: Participation & { members: number };
}

export interface TeacherSubmissionResponse {
  assignment: { id: string; title: string; maxScore: number };
  submission: TeacherSubmission;
}

export interface StudentSubmission {
  status: SubmissionStatus;
  revision: number;
  text: string | null;
  file: FileInfo | null;
  submittedAt: string;
  replacedAt: string | null;
  grade: Grade | null;
}

export interface StudentSubmissionSummary {
  status: SubmissionStatus;
  submittedAt: string;
  grade: Score | null;
}

export interface StudentAssignmentSummary {
  id: string;
  title: string;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: string | null;
  closed: boolean;
  submission: StudentSubmissionSummary | null;
}

export interface StudentAssignmentListResponse {
  group: { id: string; name: string };
  assignments: StudentAssignmentSummary[];
  pagination: Pagination;
}

export interface StudentAssignment {
  id: string;
  title: string;
  instructions: string | null;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: string | null;
  closed: boolean;
  submission: StudentSubmission | null;
  group: { id: string; name: string };
}

/** The body a teacher sends (create); update adds `revision`. Mirrors `assignment.schemas.ts`. */
export interface AssignmentBody {
  title: string;
  instructions: string | null;
  submissionMode: SubmissionMode;
  maxScore: number;
  dueAt: string | null;
}

export interface GradeBody {
  revision: number;
  gradeRevision: number;
  score: number;
  feedback: string | null;
}

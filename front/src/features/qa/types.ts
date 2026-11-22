/**
 * Private student-to-teacher Q&A — mirror of `back/docs/contracts/sprint6-assignments-discussions-contract.md` §9–§10 (and
 * `qa.mapper.ts`). A thread is a PRIVATE conversation between one student and the owning teacher. A deleted post or thread
 * carries no text (`body` / `title` are `null`): the text is erased on the server at the moment of deletion.
 */

export type QaRole = "student" | "teacher";

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface QaPost {
  id: string;
  authorRole: QaRole;
  /** The viewer wrote it. */
  mine: boolean;
  isOpening: boolean;
  body: string | null;
  edited: boolean;
  deleted: boolean;
  deletedBy: QaRole | null;
  revision: number;
  createdAt: string;
}

export interface QaThreadSummary {
  id: string;
  title: string | null;
  createdBy: QaRole;
  /** Teacher views only. */
  student?: { fullName: string };
  postCount: number;
  lastPostAt: string;
  createdAt: string;
  deleted: boolean;
  deletedBy: QaRole | null;
}

export interface ThreadListResponse {
  group: { id: string; name: string };
  threads: QaThreadSummary[];
  pagination: Pagination;
}

export interface ThreadViewResponse {
  thread: QaThreadSummary;
  group: { id: string; name: string };
  posts: QaPost[];
  pagination: Pagination;
}

/** One approved student a teacher may address: the MEMBERSHIP id (never a user id) and the name. */
export interface StudentChoice {
  membershipId: string;
  fullName: string;
}

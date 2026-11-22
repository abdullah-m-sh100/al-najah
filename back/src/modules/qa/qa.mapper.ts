import type { Types } from "mongoose";

import type { QaAuthorRole } from "./qa.constants.js";
import type { QaPostLean } from "./models/qa-post.model.js";
import type { QaThreadLean } from "./models/qa-thread.model.js";

/**
 * The only shapes the Q&A leaves the server in (contract §9, §10): explicit allow-lists. Never returned: `teacherId`,
 * `studentId`, `authorId`, `schemaVersion`, `__v`. A deleted post or thread carries NO text — the text is erased at the
 * moment of deletion and the mapper never reads it for a deleted record (defence in depth).
 */

export interface QaPostDto {
  id: string;
  authorRole: QaAuthorRole;
  /** The viewer wrote it (decides whether the edit/delete controls appear). */
  mine: boolean;
  isOpening: boolean;
  body: string | null;
  edited: boolean;
  deleted: boolean;
  deletedBy: QaAuthorRole | null;
  revision: number;
  createdAt: string;
}

export interface QaThreadSummaryDto {
  id: string;
  title: string | null;
  createdBy: QaAuthorRole;
  /** Teacher views only: the student's full name (nothing else about them). */
  student?: { fullName: string };
  postCount: number;
  lastPostAt: string;
  createdAt: string;
  deleted: boolean;
  deletedBy: QaAuthorRole | null;
}

export function toPost(post: QaPostLean, viewerId: Types.ObjectId): QaPostDto {
  const deleted = post.deletedAt !== null;
  return {
    id: post._id.toString(),
    authorRole: post.authorRole,
    mine: post.authorId.equals(viewerId),
    isOpening: post.isOpening,
    body: deleted ? null : post.body,
    edited: !deleted && post.editedAt !== null,
    deleted,
    deletedBy: deleted ? post.deletedBy : null,
    revision: post.revision,
    createdAt: post.createdAt.toISOString(),
  };
}

export function toThreadSummary(thread: QaThreadLean, postCount: number, studentName?: string): QaThreadSummaryDto {
  const deleted = thread.deletedAt !== null;
  return {
    id: thread._id.toString(),
    title: deleted ? null : thread.title,
    createdBy: thread.createdBy,
    ...(studentName === undefined ? {} : { student: { fullName: studentName } }),
    postCount: deleted ? 0 : postCount,
    lastPostAt: thread.lastPostAt.toISOString(),
    createdAt: thread.createdAt.toISOString(),
    deleted,
    deletedBy: deleted ? thread.deletedBy : null,
  };
}

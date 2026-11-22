import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { QA_SCHEMA_VERSION, type QaAuthorRole } from "./qa.constants.js";
import { postNotFound, qaPostRevisionConflict } from "./qa.errors.js";
import { QaPost, type QaPostLean } from "./models/qa-post.model.js";
import { QaThread, type QaThreadLean } from "./models/qa-thread.model.js";

/**
 * The shared Q&A operations (contract §9). They take an ALREADY AUTHORISED context: the callers (the teacher and the
 * student service) decide who may touch which thread or post. Every write is a single conditional operation; deleting
 * ERASES the text (`body` / `title` become `null`) and keeps the record as a tombstone.
 */

const MINE = { schemaVersion: QA_SCHEMA_VERSION } as const;

export interface NewThread {
  group: { _id: Types.ObjectId; teacherId: Types.ObjectId };
  studentId: Types.ObjectId;
  createdBy: QaAuthorRole;
  authorId: Types.ObjectId;
  title: string;
  body: string;
  at: Date;
}

/**
 * Thread, then its opening post. A failure of the second write removes the just-created, still empty thread (nothing was
 * committed from the user's point of view); if that removal also fails an empty thread remains (documented limitation).
 */
export async function createThread(input: NewThread): Promise<{ thread: QaThreadLean; post: QaPostLean }> {
  const created = await QaThread.create({
    groupId: input.group._id,
    teacherId: input.group.teacherId,
    studentId: input.studentId,
    createdBy: input.createdBy,
    title: input.title,
    lastPostAt: input.at,
    schemaVersion: QA_SCHEMA_VERSION,
  });
  const thread = created.toObject() as QaThreadLean;
  try {
    const post = await QaPost.create({
      threadId: thread._id,
      groupId: thread.groupId,
      teacherId: thread.teacherId,
      studentId: thread.studentId,
      authorId: input.authorId,
      authorRole: input.createdBy,
      body: input.body,
      isOpening: true,
      revision: 1,
      schemaVersion: QA_SCHEMA_VERSION,
    });
    return { thread, post: post.toObject() as QaPostLean };
  } catch (error) {
    await QaThread.deleteOne({ _id: thread._id }).catch(() => undefined);
    throw error;
  }
}

/** A reply. `lastPostAt` is advanced afterwards with `$max` (idempotent; a lost update only delays the sort position). */
export async function addPost(thread: QaThreadLean, authorId: Types.ObjectId, authorRole: QaAuthorRole, body: string, at: Date): Promise<QaPostLean> {
  const created = await QaPost.create({
    threadId: thread._id,
    groupId: thread.groupId,
    teacherId: thread.teacherId,
    studentId: thread.studentId,
    authorId,
    authorRole,
    body,
    isOpening: false,
    revision: 1,
    schemaVersion: QA_SCHEMA_VERSION,
  });
  await QaThread.updateOne({ _id: thread._id }, { $max: { lastPostAt: at } }).catch((error: unknown) =>
    logger.error(`qa.last_post_update_failed error=${error instanceof Error ? error.name : "unknown"}`),
  );
  return created.toObject() as QaPostLean;
}

/** The posts of one thread in order (bounded page). */
export async function listPosts(threadId: Types.ObjectId, page: number, pageSize: number): Promise<{ rows: QaPostLean[]; total: number }> {
  const filter = { threadId, ...MINE };
  const [total, rows] = await Promise.all([QaPost.countDocuments(filter), QaPost.find(filter).sort({ _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QaPostLean[]>()]);
  return { rows, total };
}

/** Visible (not deleted) post counts of the listed threads — computed, never trusted from the thread. */
export async function postCounts(threadIds: Types.ObjectId[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (threadIds.length === 0) return map;
  const rows = await QaPost.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { threadId: { $in: threadIds }, deletedAt: null, ...MINE } },
    { $group: { _id: "$threadId", n: { $sum: 1 } } },
  ]);
  for (const row of rows) map.set(row._id.toString(), row.n);
  return map;
}

/** The author edits their own live post: ONE conditional update guarded by `revision`. */
export async function editOwnPost(post: QaPostLean, authorId: Types.ObjectId, revision: number, body: string, at: Date): Promise<QaPostLean> {
  const updated = await QaPost.findOneAndUpdate(
    { _id: post._id, authorId, deletedAt: null, revision, ...MINE },
    { $set: { body, editedAt: at }, $inc: { revision: 1 } },
    { returnDocument: "after", runValidators: true },
  ).lean<QaPostLean>();
  if (updated) return updated;
  const current = await QaPost.findById(post._id).lean<QaPostLean>();
  if (!current || current.deletedAt !== null || !current.authorId.equals(authorId)) throw postNotFound();
  throw qaPostRevisionConflict(current.revision);
}

/** Soft delete of one post: the text is erased. Idempotent: an already deleted post stays as it is. */
export async function softDeletePost(post: QaPostLean, by: QaAuthorRole, at: Date): Promise<QaPostLean> {
  const deleted = await QaPost.findOneAndUpdate(
    { _id: post._id, deletedAt: null, ...MINE },
    { $set: { deletedAt: at, deletedBy: by, body: null } },
    { returnDocument: "after" },
  ).lean<QaPostLean>();
  if (deleted) return deleted;
  const current = await QaPost.findById(post._id).lean<QaPostLean>();
  if (!current) throw postNotFound();
  return current;
}

/** Soft delete of a thread: its title and ALL its posts' texts are erased (the posts part is best effort and idempotent). */
export async function softDeleteThread(thread: QaThreadLean, by: QaAuthorRole, at: Date): Promise<QaThreadLean> {
  const deleted = await QaThread.findOneAndUpdate(
    { _id: thread._id, deletedAt: null, ...MINE },
    { $set: { deletedAt: at, deletedBy: by, title: null } },
    { returnDocument: "after" },
  ).lean<QaThreadLean>();
  const current = deleted ?? (await QaThread.findById(thread._id).lean<QaThreadLean>());
  if (!current) return thread;
  await QaPost.updateMany({ threadId: thread._id, deletedAt: null, ...MINE }, { $set: { deletedAt: at, deletedBy: by, body: null } }).catch((error: unknown) =>
    logger.error(`qa.thread_posts_erase_failed error=${error instanceof Error ? error.name : "unknown"}`),
  );
  return current;
}

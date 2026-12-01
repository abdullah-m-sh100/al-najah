import { Types } from "mongoose";

import { systemClock, type Clock } from "../auth/clock.js";
import { requireStudentGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { groupHasWorkspace } from "../quizzes/quiz-access.js";
import { QA_SCHEMA_VERSION } from "./qa.constants.js";
import { postNotFound, qaWorkspaceUnsupported, threadNotFound } from "./qa.errors.js";
import { toPost, toThreadSummary, type QaPostDto, type QaThreadSummaryDto } from "./qa.mapper.js";
import { createQaIndexGuard } from "./qa-access.js";
import { addPost, createThread, editOwnPost, listPosts, postCounts, softDeletePost, softDeleteThread } from "./qa-core.js";
import type { EditPostInput, PostBodyInput, StudentCreateThreadInput } from "./qa.schemas.js";
import { QaPost, type QaPostLean } from "./models/qa-post.model.js";
import { QaThread, type QaThreadLean } from "./models/qa-thread.model.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * The student's side of the private Q&A (contract §9). The student of every query is the session user; a student reaches
 * ONLY the threads whose `studentId` is theirs, and only while their membership of the thread's group is approved. Anything
 * else is `404`, identical to "missing": no other student can learn that a thread exists.
 */

export interface StudentThreadList {
  group: { id: string; name: string };
  threads: QaThreadSummaryDto[];
  pagination: Pagination;
}

export interface StudentThreadView {
  thread: QaThreadSummaryDto;
  group: { id: string; name: string };
  posts: QaPostDto[];
  pagination: Pagination;
}

export interface StudentQaService {
  list(studentId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<StudentThreadList>;
  create(studentId: Types.ObjectId, input: StudentCreateThreadInput): Promise<StudentThreadView>;
  get(studentId: Types.ObjectId, threadId: string, query: { page: number; pageSize: number }): Promise<StudentThreadView>;
  reply(studentId: Types.ObjectId, threadId: string, input: PostBodyInput): Promise<QaPostDto>;
  editPost(studentId: Types.ObjectId, postId: string, input: EditPostInput): Promise<QaPostDto>;
  deletePost(studentId: Types.ObjectId, postId: string): Promise<QaPostDto>;
  deleteThread(studentId: Types.ObjectId, threadId: string): Promise<QaThreadSummaryDto>;
}

export interface StudentQaServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  notifier?: NotificationDispatcher;
}

const MINE = { schemaVersion: QA_SCHEMA_VERSION } as const;

export function createStudentQaService(options: StudentQaServiceOptions = {}): StudentQaService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createQaIndexGuard();
  const notifier = options.notifier;

  /** The student's own thread, with the group they may still read; `404` otherwise. */
  async function ownThread(studentId: Types.ObjectId, threadId: string): Promise<{ thread: QaThreadLean; group: { _id: Types.ObjectId; name: string } }> {
    const thread = await QaThread.findOne({ _id: new Types.ObjectId(threadId), studentId, ...MINE }).lean<QaThreadLean>();
    if (!thread) throw threadNotFound();
    const group = await requireStudentGroup(studentId, thread.groupId.toString()).catch(() => {
      throw threadNotFound();
    });
    return { thread, group };
  }

  /** The student's own post of a live thread they may still read; `404` otherwise. */
  async function ownPost(studentId: Types.ObjectId, postId: string): Promise<{ post: QaPostLean; thread: QaThreadLean }> {
    const post = await QaPost.findOne({ _id: new Types.ObjectId(postId), studentId, authorId: studentId, ...MINE }).lean<QaPostLean>();
    if (!post) throw postNotFound();
    const { thread } = await ownThread(studentId, post.threadId.toString()).catch(() => {
      throw postNotFound();
    });
    return { post, thread };
  }

  async function view(studentId: Types.ObjectId, thread: QaThreadLean, group: { _id: Types.ObjectId; name: string }, page: number, pageSize: number): Promise<StudentThreadView> {
    const { rows, total } = thread.deletedAt === null ? await listPosts(thread._id, page, pageSize) : { rows: [], total: 0 };
    const counts = await postCounts([thread._id]);
    return {
      thread: toThreadSummary(thread, counts.get(thread._id.toString()) ?? 0),
      group: { id: group._id.toString(), name: group.name },
      posts: rows.map((row) => toPost(row, studentId)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  return {
    async list(studentId, groupId, { page, pageSize }) {
      const group = await requireStudentGroup(studentId, groupId);
      const filter = { groupId: group._id, studentId, ...MINE };
      const [total, rows] = await Promise.all([
        QaThread.countDocuments(filter),
        QaThread.find(filter).sort({ lastPostAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QaThreadLean[]>(),
      ]);
      const counts = await postCounts(rows.map((r) => r._id));
      return {
        group: { id: group._id.toString(), name: group.name },
        threads: rows.map((r) => toThreadSummary(r, counts.get(r._id.toString()) ?? 0)),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async create(studentId, input) {
      await ensureIndexes();
      const group = await requireStudentGroup(studentId, input.groupId);
      if (await groupHasWorkspace(group._id)) throw qaWorkspaceUnsupported();
      const { thread } = await createThread({ group, studentId, createdBy: "student", authorId: studentId, title: input.title, body: input.body, at: now() });
      await notifyGroupEvent(notifier, group._id, (groupName) => ({
        type: "qa_thread_created",
        threadId: thread._id,
        groupId: group._id,
        groupName,
        teacherId: thread.teacherId,
      }));
      return view(studentId, thread, group, 1, 50);
    },

    async get(studentId, threadId, { page, pageSize }) {
      const { thread, group } = await ownThread(studentId, threadId);
      return view(studentId, thread, group, page, pageSize);
    },

    async reply(studentId, threadId, input) {
      await ensureIndexes();
      const { thread } = await ownThread(studentId, threadId);
      if (thread.deletedAt !== null) throw threadNotFound();
      const post = await addPost(thread, studentId, "student", input.body, now());
      await notifyGroupEvent(notifier, thread.groupId, (groupName) => ({
        type: "qa_student_replied",
        threadId: thread._id,
        postId: post._id,
        groupId: thread.groupId,
        groupName,
        teacherId: thread.teacherId,
      }));
      return toPost(post, studentId);
    },

    async editPost(studentId, postId, input) {
      const { post, thread } = await ownPost(studentId, postId);
      if (thread.deletedAt !== null) throw postNotFound();
      return toPost(await editOwnPost(post, studentId, input.revision, input.body, now()), studentId);
    },

    async deletePost(studentId, postId) {
      const { post, thread } = await ownPost(studentId, postId);
      // Deleting the OPENING post is deleting the thread (the student's own thread only: ownPost already required authorship).
      if (post.isOpening) {
        await softDeleteThread(thread, "student", now());
        const refreshed = await QaPost.findById(post._id).lean<QaPostLean>();
        return toPost(refreshed ?? post, studentId);
      }
      return toPost(await softDeletePost(post, "student", now()), studentId);
    },

    async deleteThread(studentId, threadId) {
      const { thread } = await ownThread(studentId, threadId);
      // A student deletes only a thread THEY created; a thread the teacher started is the teacher's to delete.
      if (thread.createdBy !== "student") throw threadNotFound();
      const deleted = await softDeleteThread(thread, "student", now());
      return toThreadSummary(deleted, 0);
    },
  };
}

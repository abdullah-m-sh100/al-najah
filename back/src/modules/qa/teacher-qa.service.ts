import { Types } from "mongoose";

import { systemClock, type Clock } from "../auth/clock.js";
import { User } from "../auth/models/user.model.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { ownedGroup } from "../content/content-access.js";
import type { Pagination } from "../content/teacher-content.service.js";
import { MEMBERSHIP_SCHEMA_VERSION } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import { groupHasWorkspace } from "../quizzes/quiz-access.js";
import { QA_SCHEMA_VERSION } from "./qa.constants.js";
import { postNotFound, qaWorkspaceUnsupported, threadNotFound } from "./qa.errors.js";
import { toPost, toThreadSummary, type QaPostDto, type QaThreadSummaryDto } from "./qa.mapper.js";
import { createQaIndexGuard } from "./qa-access.js";
import { addPost, createThread, editOwnPost, listPosts, postCounts, softDeletePost, softDeleteThread } from "./qa-core.js";
import type { EditPostInput, PostBodyInput, TeacherCreateThreadInput } from "./qa.schemas.js";
import { QaPost, type QaPostLean } from "./models/qa-post.model.js";
import { QaThread, type QaThreadLean } from "./models/qa-thread.model.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * The teacher's side of the private Q&A (contract §9). A teacher reaches a thread only through `teacherId` (the stored
 * owner of its group); every other teacher gets `404`. The student of a thread the teacher starts is derived from an
 * APPROVED membership of the teacher's own group (the teacher sends the membership id — teacher DTOs carry no user id).
 */

export interface TeacherThreadList {
  group: { id: string; name: string };
  threads: QaThreadSummaryDto[];
  pagination: Pagination;
}

export interface TeacherThreadView {
  thread: QaThreadSummaryDto;
  group: { id: string; name: string };
  posts: QaPostDto[];
  pagination: Pagination;
}

export interface TeacherQaService {
  inbox(teacherId: Types.ObjectId, groupId: string, query: { page: number; pageSize: number }): Promise<TeacherThreadList>;
  create(teacherId: Types.ObjectId, groupId: string, input: TeacherCreateThreadInput): Promise<TeacherThreadView>;
  get(teacherId: Types.ObjectId, threadId: string, query: { page: number; pageSize: number }): Promise<TeacherThreadView>;
  reply(teacherId: Types.ObjectId, threadId: string, input: PostBodyInput): Promise<QaPostDto>;
  editPost(teacherId: Types.ObjectId, postId: string, input: EditPostInput): Promise<QaPostDto>;
  deletePost(teacherId: Types.ObjectId, postId: string): Promise<QaPostDto>;
  deleteThread(teacherId: Types.ObjectId, threadId: string): Promise<QaThreadSummaryDto>;
}

export interface TeacherQaServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  notifier?: NotificationDispatcher;
}

const MINE = { schemaVersion: QA_SCHEMA_VERSION } as const;

export function createTeacherQaService(options: TeacherQaServiceOptions = {}): TeacherQaService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createQaIndexGuard();
  const notifier = options.notifier;

  async function ownedThread(teacherId: Types.ObjectId, threadId: string): Promise<QaThreadLean> {
    const thread = await QaThread.findOne({ _id: new Types.ObjectId(threadId), teacherId, ...MINE }).lean<QaThreadLean>();
    if (!thread) throw threadNotFound();
    return thread;
  }

  async function namesOf(ids: Types.ObjectId[]): Promise<Map<string, string>> {
    const unique = [...new Map(ids.map((id) => [id.toString(), id])).values()];
    const users = unique.length ? await User.find({ _id: { $in: unique } }).select("fullName").lean<Array<{ _id: Types.ObjectId; fullName: string }>>() : [];
    return new Map(users.map((u) => [u._id.toString(), u.fullName]));
  }

  async function view(teacherId: Types.ObjectId, thread: QaThreadLean, page: number, pageSize: number): Promise<TeacherThreadView> {
    const group = await ownedGroup(teacherId, thread.groupId.toString());
    const { rows, total } = thread.deletedAt === null ? await listPosts(thread._id, page, pageSize) : { rows: [], total: 0 };
    const [counts, names] = await Promise.all([postCounts([thread._id]), namesOf([thread.studentId])]);
    return {
      thread: toThreadSummary(thread, counts.get(thread._id.toString()) ?? 0, names.get(thread.studentId.toString()) ?? ""),
      group: { id: group._id.toString(), name: group.name },
      posts: rows.map((row) => toPost(row, teacherId)),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  /** A post of one of the teacher's own threads (any author — moderation), or `404`. */
  async function postInOwnGroup(teacherId: Types.ObjectId, postId: string): Promise<QaPostLean> {
    const post = await QaPost.findOne({ _id: new Types.ObjectId(postId), teacherId, ...MINE }).lean<QaPostLean>();
    if (!post) throw postNotFound();
    return post;
  }

  return {
    async inbox(teacherId, groupId, { page, pageSize }) {
      const group = await ownedGroup(teacherId, groupId);
      const filter = { groupId: group._id, teacherId, ...MINE };
      const [total, rows] = await Promise.all([
        QaThread.countDocuments(filter),
        QaThread.find(filter).sort({ lastPostAt: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean<QaThreadLean[]>(),
      ]);
      const [counts, names] = await Promise.all([postCounts(rows.map((r) => r._id)), namesOf(rows.map((r) => r.studentId))]);
      return {
        group: { id: group._id.toString(), name: group.name },
        threads: rows.map((r) => toThreadSummary(r, counts.get(r._id.toString()) ?? 0, names.get(r.studentId.toString()) ?? "")),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async create(teacherId, groupId, input) {
      await ensureIndexes();
      const group = await ownedGroup(teacherId, groupId);
      if (await groupHasWorkspace(group._id)) throw qaWorkspaceUnsupported();
      // The student comes from an APPROVED membership of THIS teacher's group; an unknown, foreign, pending, rejected or
      // removed membership, or a student account that is not approved, is the same `404`.
      const membership = await Membership.findOne({ _id: new Types.ObjectId(input.membershipId), groupId: group._id, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION })
        .select("studentId")
        .lean<{ studentId: Types.ObjectId }>();
      if (!membership) throw threadNotFound();
      const student = await User.exists({ _id: membership.studentId, role: "student", status: "approved", schemaVersion: SCHEMA_VERSION });
      if (student === null) throw threadNotFound();
      const { thread } = await createThread({ group, studentId: membership.studentId, createdBy: "teacher", authorId: teacherId, title: input.title, body: input.body, at: now() });
      return view(teacherId, thread, 1, 50);
    },

    async get(teacherId, threadId, { page, pageSize }) {
      return view(teacherId, await ownedThread(teacherId, threadId), page, pageSize);
    },

    async reply(teacherId, threadId, input) {
      await ensureIndexes();
      const thread = await ownedThread(teacherId, threadId);
      if (thread.deletedAt !== null) throw threadNotFound();
      const post = await addPost(thread, teacherId, "teacher", input.body, now());
      await notifyGroupEvent(notifier, thread.groupId, (groupName) => ({
        type: "qa_reply_received",
        threadId: thread._id,
        postId: post._id,
        groupId: thread.groupId,
        groupName,
        studentId: thread.studentId,
      }));
      return toPost(post, teacherId);
    },

    async editPost(teacherId, postId, input) {
      const post = await postInOwnGroup(teacherId, postId);
      const thread = await ownedThread(teacherId, post.threadId.toString());
      if (thread.deletedAt !== null) throw postNotFound();
      // Only the teacher's OWN posts: a student's text is never edited by the teacher (S6-22).
      return toPost(await editOwnPost(post, teacherId, input.revision, input.body, now()), teacherId);
    },

    async deletePost(teacherId, postId) {
      const post = await postInOwnGroup(teacherId, postId);
      if (post.isOpening) {
        const thread = await ownedThread(teacherId, post.threadId.toString());
        await softDeleteThread(thread, "teacher", now());
        return toPost((await QaPost.findById(post._id).lean<QaPostLean>()) ?? post, teacherId);
      }
      return toPost(await softDeletePost(post, "teacher", now()), teacherId);
    },

    async deleteThread(teacherId, threadId) {
      const deleted = await softDeleteThread(await ownedThread(teacherId, threadId), "teacher", now());
      return toThreadSummary(deleted, 0);
    },
  };
}

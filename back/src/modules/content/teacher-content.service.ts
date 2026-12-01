import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { Group } from "../groups/models/group.model.js";
import { createContentIndexGuard, ownedGroup, ownedLesson } from "./content-access.js";
import { releaseAttachmentSlot, releaseLessonSlot, reserveAttachmentSlot, reserveLessonSlot } from "./content-slots.js";
import { CONTENT_LIMITS, CONTENT_SCHEMA_VERSION, LESSON_HISTORY_MAX, type LessonStatus } from "./content.constants.js";
import { attachmentNotFound, lessonNotFound, lessonStatusConflict, orderConflict, revisionConflict, videoLinkInvalid } from "./content.errors.js";
import {
  toAttachment,
  toTeacherLesson,
  toTeacherLessonSummary,
  type AttachmentDto,
  type AttachmentLean,
  type LessonLean,
  type TeacherLessonDto,
  type TeacherLessonSummaryDto,
} from "./content.mapper.js";
import type { AddVideoInput, CreateLessonInput, ListQuery, MoveLessonInput, UpdateLessonInput } from "./content.schemas.js";
import { LessonAttachment } from "./models/lesson-attachment.model.js";
import { Lesson, type LessonHistoryEntry } from "./models/lesson.model.js";
import { parseVideoLink } from "./video-links.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";

/**
 * Teacher content management (contract §2–§7). Ownership: `teacherId` from the session in every filter. Every state
 * change is ONE conditional update holding the expected `revision` and/or `status`; losers get `409`. Quotas use the
 * atomic slots of `content-slots.ts`. No multi-document transaction is used or claimed.
 */

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface TeacherLessonList {
  group: { id: string; name: string };
  lessons: TeacherLessonSummaryDto[];
  pagination: Pagination;
  quota: { lessons: number; max: number };
  orderVersion: number;
}

export interface TeacherContentService {
  list(teacherId: Types.ObjectId, groupId: string, query: ListQuery): Promise<TeacherLessonList>;
  create(teacherId: Types.ObjectId, groupId: string, input: CreateLessonInput): Promise<TeacherLessonDto>;
  get(teacherId: Types.ObjectId, lessonId: string): Promise<{ lesson: TeacherLessonDto; group: { id: string; name: string } }>;
  update(teacherId: Types.ObjectId, lessonId: string, input: UpdateLessonInput): Promise<TeacherLessonDto>;
  publish(teacherId: Types.ObjectId, lessonId: string, revision: number): Promise<TeacherLessonDto>;
  unpublish(teacherId: Types.ObjectId, lessonId: string, revision: number): Promise<TeacherLessonDto>;
  remove(teacherId: Types.ObjectId, lessonId: string, revision: number): Promise<void>;
  move(teacherId: Types.ObjectId, lessonId: string, input: MoveLessonInput): Promise<{ orderVersion: number }>;
  addVideo(teacherId: Types.ObjectId, lessonId: string, input: AddVideoInput): Promise<AttachmentDto>;
  removeAttachment(teacherId: Types.ObjectId, attachmentId: string): Promise<void>;
}

export interface TeacherContentServiceOptions {
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  notifier?: NotificationDispatcher;
}

const MINE = { schemaVersion: CONTENT_SCHEMA_VERSION } as const;
const LIVE = { $in: ["draft", "published"] as LessonStatus[] };
const history = (action: LessonHistoryEntry["action"], at: Date, actorId: Types.ObjectId) => ({
  $push: { history: { $each: [{ action, at, actorId }], $slice: -LESSON_HISTORY_MAX } },
});

export async function attachmentCounts(lessonIds: Types.ObjectId[]): Promise<Map<string, { pdf: number; video: number }>> {
  const rows = lessonIds.length
    ? await LessonAttachment.aggregate<{ _id: { lessonId: Types.ObjectId; kind: string }; n: number }>([
        { $match: { lessonId: { $in: lessonIds }, status: "ready", schemaVersion: CONTENT_SCHEMA_VERSION } },
        { $group: { _id: { lessonId: "$lessonId", kind: "$kind" }, n: { $sum: 1 } } },
      ])
    : [];
  const map = new Map<string, { pdf: number; video: number }>();
  for (const row of rows) {
    const key = row._id.lessonId.toString();
    const entry = map.get(key) ?? { pdf: 0, video: 0 };
    if (row._id.kind === "pdf") entry.pdf = row.n;
    else entry.video = row.n;
    map.set(key, entry);
  }
  return map;
}

export async function readyAttachments(lessonId: Types.ObjectId): Promise<AttachmentLean[]> {
  return LessonAttachment.find({ lessonId, status: "ready", ...MINE }).sort({ position: 1, _id: 1 }).lean<AttachmentLean[]>();
}

export function createTeacherContentService(options: TeacherContentServiceOptions = {}): TeacherContentService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createContentIndexGuard();
  const notifier = options.notifier;

  /** Explains why a conditional lesson update did not match. */
  async function explain(teacherId: Types.ObjectId, lessonId: Types.ObjectId, expected: { revision?: number; status?: LessonStatus }): Promise<never> {
    const current = await Lesson.findOne({ _id: lessonId, teacherId, ...MINE, status: LIVE }).select("status revision").lean<{ status: LessonStatus; revision: number }>();
    if (!current) throw lessonNotFound();
    if (expected.status && current.status !== expected.status) throw lessonStatusConflict(current.status);
    throw revisionConflict(current.revision);
  }

  async function view(lesson: LessonLean): Promise<TeacherLessonDto> {
    return toTeacherLesson(lesson, await readyAttachments(lesson._id));
  }

  async function transition(teacherId: Types.ObjectId, lessonId: string, revision: number, from: LessonStatus, to: LessonStatus, action: LessonHistoryEntry["action"]) {
    const _id = new Types.ObjectId(lessonId);
    const at = now();
    const updated = await Lesson.findOneAndUpdate(
      { _id, teacherId, ...MINE, status: from, revision },
      { $set: { status: to, ...(to === "published" ? { publishedAt: at } : {}) }, $inc: { revision: 1 }, ...history(action, at, teacherId) },
      { returnDocument: "after" },
    ).lean<LessonLean>();
    if (!updated) return explain(teacherId, _id, { revision, status: from });
    logger.info(`content.lesson_${action} lessonId=${lessonId} teacherId=${teacherId.toString()}`);
    if (action === "published") {
      await notifyGroupEvent(notifier, updated.groupId, (groupName) => ({
        type: "lesson_published",
        lessonId: updated._id,
        publishedAt: at,
        groupId: updated.groupId,
        groupName,
        teacherId,
        title: updated.title,
      }));
    }
    return view(updated);
  }

  return {
    async list(teacherId, groupId, { page, pageSize }) {
      const group = await ownedGroup(teacherId, groupId);
      const filter = { groupId: group._id, teacherId, ...MINE, status: LIVE };
      const [total, rows, state] = await Promise.all([
        Lesson.countDocuments(filter),
        Lesson.find(filter).sort({ position: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).select("-history -attachmentSlots").lean<LessonLean[]>(),
        Group.findById(group._id).select("content.orderVersion").lean<{ content?: { orderVersion?: number } }>(),
      ]);
      const counts = await attachmentCounts(rows.map((r) => r._id));
      return {
        group: { id: group._id.toString(), name: group.name },
        lessons: rows.map((r) => toTeacherLessonSummary(r, counts.get(r._id.toString()) ?? { pdf: 0, video: 0 })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        quota: { lessons: total, max: CONTENT_LIMITS.lessonsPerGroup },
        orderVersion: state?.content?.orderVersion ?? 0,
      };
    },

    async create(teacherId, groupId, input) {
      await ensureIndexes();
      const group = await ownedGroup(teacherId, groupId);
      const lessonId = new Types.ObjectId();
      const at = now();
      // 1. The quota slot (atomic, ≤ 300) — it also hands out the position. 2. The lesson.
      const position = await reserveLessonSlot(group._id, teacherId, lessonId, at);
      try {
        const created = await Lesson.create({
          _id: lessonId,
          groupId: group._id,
          teacherId,
          title: input.title,
          description: input.description,
          status: "draft",
          position,
          revision: 1,
          history: [{ action: "created", at, actorId: teacherId }],
          schemaVersion: CONTENT_SCHEMA_VERSION,
        });
        logger.info(`content.lesson_created lessonId=${lessonId.toString()} groupId=${group._id.toString()}`);
        return toTeacherLesson(created.toObject() as LessonLean, []);
      } catch (error) {
        await releaseLessonSlot(group._id, lessonId, "insert_failed");
        throw error;
      }
    },

    async get(teacherId, lessonId) {
      const lesson = await ownedLesson(teacherId, lessonId);
      const group = await ownedGroup(teacherId, lesson.groupId.toString());
      return { lesson: await view(lesson), group: { id: group._id.toString(), name: group.name } };
    },

    async update(teacherId, lessonId, input) {
      const _id = new Types.ObjectId(lessonId);
      const at = now();
      const updated = await Lesson.findOneAndUpdate(
        { _id, teacherId, ...MINE, status: LIVE, revision: input.revision },
        { $set: { title: input.title, description: input.description }, $inc: { revision: 1 }, ...history("edited", at, teacherId) },
        { returnDocument: "after", runValidators: true },
      ).lean<LessonLean>();
      if (!updated) return explain(teacherId, _id, { revision: input.revision });
      return view(updated);
    },

    publish: (teacherId, lessonId, revision) => transition(teacherId, lessonId, revision, "draft", "published", "published"),
    unpublish: (teacherId, lessonId, revision) => transition(teacherId, lessonId, revision, "published", "draft", "unpublished"),

    async remove(teacherId, lessonId, revision) {
      const _id = new Types.ObjectId(lessonId);
      const at = now();
      const deleted = await Lesson.findOneAndUpdate(
        { _id, teacherId, ...MINE, status: LIVE, revision },
        { $set: { status: "deleted", deletedAt: at }, $inc: { revision: 1 }, ...history("deleted", at, teacherId) },
        { returnDocument: "after", projection: { groupId: 1 } },
      ).lean<{ _id: Types.ObjectId; groupId: Types.ObjectId }>();
      if (!deleted) return explain(teacherId, _id, { revision });
      // Students lose access with the update above (every read requires a non-deleted, published lesson). The rest is
      // bookkeeping: attachments become deleted (their files are kept for the retention period), the quota slot is freed.
      try {
        await LessonAttachment.updateMany({ lessonId: _id, ...MINE, status: { $in: ["ready", "uploading"] } }, { $set: { status: "deleted", deletedAt: at } });
      } catch (error) {
        logger.error(`content.lesson_delete_attachments_failed lessonId=${lessonId} error=${error instanceof Error ? error.name : "unknown"}`);
      }
      await releaseLessonSlot(deleted.groupId, _id, "deleted");
      logger.info(`content.lesson_deleted lessonId=${lessonId} teacherId=${teacherId.toString()}`);
    },

    async move(teacherId, lessonId, { direction, orderVersion }) {
      const lesson = await ownedLesson(teacherId, lessonId);
      const before = direction === "up";
      const neighbor = await Lesson.findOne({
        groupId: lesson.groupId,
        teacherId,
        ...MINE,
        status: LIVE,
        $or: before
          ? [{ position: { $lt: lesson.position } }, { position: lesson.position, _id: { $lt: lesson._id } }]
          : [{ position: { $gt: lesson.position } }, { position: lesson.position, _id: { $gt: lesson._id } }],
      })
        .sort(before ? { position: -1, _id: -1 } : { position: 1, _id: 1 })
        .select("position")
        .lean<{ _id: Types.ObjectId; position: number }>();
      // Serialise: the move claims the group's order version; a concurrent move/create/delete changed it → 409.
      const claimed = await Group.collection.findOneAndUpdate(
        { _id: lesson.groupId, teacherId, "content.orderVersion": orderVersion },
        { $inc: { "content.orderVersion": 1 } },
        { returnDocument: "after", projection: { "content.orderVersion": 1 } },
      );
      if (!claimed) throw orderConflict();
      const version = (claimed as { content?: { orderVersion?: number } }).content?.orderVersion ?? orderVersion + 1;
      if (!neighbor) return { orderVersion: version }; // already first / last: nothing to swap
      // Swap positions. Two single-document updates: after a crash between them both share a position and the order
      // falls back to `_id` — still total and deterministic; the next move repairs it.
      const moverTo = neighbor.position === lesson.position ? neighbor.position + (before ? -0.5 : 0.5) : neighbor.position;
      await Lesson.updateOne({ _id: lesson._id, teacherId }, { $set: { position: moverTo } });
      await Lesson.updateOne({ _id: neighbor._id, teacherId }, { $set: { position: lesson.position } });
      return { orderVersion: version };
    },

    async addVideo(teacherId, lessonId, input) {
      await ensureIndexes();
      const parsed = parseVideoLink(input.url);
      if (!parsed) throw videoLinkInvalid();
      const lesson = await ownedLesson(teacherId, lessonId);
      const attachmentId = new Types.ObjectId();
      const position = await reserveAttachmentSlot(lesson._id, teacherId, attachmentId, now());
      try {
        const created = await LessonAttachment.create({
          _id: attachmentId,
          lessonId: lesson._id,
          groupId: lesson.groupId,
          teacherId,
          kind: "video_link",
          title: input.title,
          position,
          status: "ready",
          pdf: null,
          video: parsed,
          schemaVersion: CONTENT_SCHEMA_VERSION,
        });
        return toAttachment(created.toObject() as AttachmentLean);
      } catch (error) {
        await releaseAttachmentSlot(lesson._id, attachmentId, "insert_failed");
        throw error;
      }
    },

    async removeAttachment(teacherId, attachmentId) {
      const _id = new Types.ObjectId(attachmentId);
      const at = now();
      const removed = await LessonAttachment.findOneAndUpdate(
        { _id, teacherId, ...MINE, status: "ready" },
        { $set: { status: "deleted", deletedAt: at } },
        { returnDocument: "after", projection: { lessonId: 1 } },
      ).lean<{ _id: Types.ObjectId; lessonId: Types.ObjectId }>();
      if (!removed) throw attachmentNotFound();
      await releaseAttachmentSlot(removed.lessonId, _id, "deleted");
      logger.info(`content.attachment_deleted attachmentId=${attachmentId} teacherId=${teacherId.toString()}`);
    },
  };
}

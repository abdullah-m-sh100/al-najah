import { Types } from "mongoose";

import { readableLesson, requireStudentGroup } from "./content-access.js";
import { CONTENT_SCHEMA_VERSION } from "./content.constants.js";
import { attachmentNotFound } from "./content.errors.js";
import { toAttachment, toStudentLessonSummary, type AttachmentLean, type LessonLean, type StudentLessonDto, type StudentLessonSummaryDto } from "./content.mapper.js";
import type { ListQuery } from "./content.schemas.js";
import { LessonAttachment } from "./models/lesson-attachment.model.js";
import { Lesson } from "./models/lesson.model.js";
import { attachmentCounts, readyAttachments, type Pagination } from "./teacher-content.service.js";

/**
 * Student reading (contract §2): only PUBLISHED lessons and READY attachments of groups where the student's membership
 * is `approved` — re-checked on every request. Drafts, deleted items and other groups are `404`.
 */

export interface StudentContentService {
  list(studentId: Types.ObjectId, groupId: string, query: ListQuery): Promise<{ group: { id: string; name: string }; lessons: StudentLessonSummaryDto[]; pagination: Pagination }>;
  get(studentId: Types.ObjectId, lessonId: string): Promise<StudentLessonDto>;
  /** The PDF attachment a student may open (authorization only; the route streams it). */
  pdfFor(studentId: Types.ObjectId, attachmentId: string): Promise<AttachmentLean>;
}

const MINE = { schemaVersion: CONTENT_SCHEMA_VERSION } as const;

export function createStudentContentService(): StudentContentService {
  return {
    async list(studentId, groupId, { page, pageSize }) {
      const group = await requireStudentGroup(studentId, groupId);
      const filter = { groupId: group._id, ...MINE, status: "published" as const };
      const [total, rows] = await Promise.all([
        Lesson.countDocuments(filter),
        Lesson.find(filter).sort({ position: 1, _id: 1 }).skip((page - 1) * pageSize).limit(pageSize).select("title description position publishedAt").lean<LessonLean[]>(),
      ]);
      const counts = await attachmentCounts(rows.map((r) => r._id));
      return {
        group: { id: group._id.toString(), name: group.name },
        lessons: rows.map((r) => toStudentLessonSummary(r, counts.get(r._id.toString()) ?? { pdf: 0, video: 0 })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      };
    },

    async get(studentId, lessonId) {
      const { lesson, group } = await readableLesson(studentId, new Types.ObjectId(lessonId));
      const published = { groupId: lesson.groupId, ...MINE, status: "published" as const };
      const [attachments, previous, next] = await Promise.all([
        readyAttachments(lesson._id),
        Lesson.findOne({ ...published, $or: [{ position: { $lt: lesson.position } }, { position: lesson.position, _id: { $lt: lesson._id } }] })
          .sort({ position: -1, _id: -1 })
          .select("_id")
          .lean<{ _id: Types.ObjectId }>(),
        Lesson.findOne({ ...published, $or: [{ position: { $gt: lesson.position } }, { position: lesson.position, _id: { $gt: lesson._id } }] })
          .sort({ position: 1, _id: 1 })
          .select("_id")
          .lean<{ _id: Types.ObjectId }>(),
      ]);
      const summary = toStudentLessonSummary(lesson, { pdf: 0, video: 0 });
      return {
        id: summary.id,
        title: summary.title,
        description: summary.description,
        position: summary.position,
        publishedAt: summary.publishedAt,
        attachments: attachments.map(toAttachment),
        group: { id: group._id.toString(), name: group.name },
        navigation: { previousId: previous?._id.toString() ?? null, nextId: next?._id.toString() ?? null },
      };
    },

    async pdfFor(studentId, attachmentId) {
      const attachment = await LessonAttachment.findOne({ _id: new Types.ObjectId(attachmentId), ...MINE, kind: "pdf", status: "ready" }).lean<AttachmentLean>();
      if (!attachment) throw attachmentNotFound();
      try {
        await readableLesson(studentId, attachment.lessonId); // published, not deleted, approved membership
      } catch {
        throw attachmentNotFound();
      }
      return attachment;
    },
  };
}

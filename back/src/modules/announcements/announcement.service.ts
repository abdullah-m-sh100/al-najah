import mongoose, { Types } from "mongoose";

import { ownedGroup, studentReadableGroup } from "../content/content-access.js";
import { notifyGroupEvent, type NotificationDispatcher } from "../notifications/notification-dispatcher.js";
import { ANNOUNCEMENT_SCHEMA_VERSION } from "./announcement.constants.js";
import {
  createAnnouncementIndexGuard,
  ownedAnnouncement,
  ownedGroupForAnnouncement,
  readableAnnouncement,
} from "./announcement-access.js";
import { clampPagination } from "./announcement-rules.js";
import {
  announcementAlreadyPublished,
  announcementNotFound,
  announcementRevisionConflict,
} from "./announcement.errors.js";
import {
  toStudentAnnouncementDto,
  toTeacherAnnouncementDto,
  type StudentAnnouncementDto,
  type TeacherAnnouncementDto,
} from "./announcement.mapper.js";
import { Announcement, type AnnouncementLean } from "./models/announcement.model.js";

export interface AnnouncementService {
  createDraft(
    teacherId: Types.ObjectId,
    groupId: string,
    input: { title: string; body: string },
  ): Promise<TeacherAnnouncementDto>;
  update(
    teacherId: Types.ObjectId,
    announcementId: string,
    input: { revision: number; title: string; body: string },
  ): Promise<TeacherAnnouncementDto>;
  publish(
    teacherId: Types.ObjectId,
    announcementId: string,
    input: { revision: number },
  ): Promise<TeacherAnnouncementDto>;
  softDelete(
    teacherId: Types.ObjectId,
    announcementId: string,
    input: { revision: number },
  ): Promise<{ success: true }>;
  listTeacherAnnouncements(
    teacherId: Types.ObjectId,
    groupId: string,
    page?: number,
    limit?: number,
  ): Promise<{
    announcements: TeacherAnnouncementDto[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  getTeacherAnnouncement(
    teacherId: Types.ObjectId,
    announcementId: string,
  ): Promise<TeacherAnnouncementDto>;
  listStudentAnnouncements(
    studentId: Types.ObjectId,
    groupId: string,
    page?: number,
    limit?: number,
  ): Promise<{
    announcements: StudentAnnouncementDto[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  getStudentAnnouncement(
    studentId: Types.ObjectId,
    announcementId: string,
  ): Promise<StudentAnnouncementDto>;
}

export function createAnnouncementService(
  notifier: NotificationDispatcher,
  indexGuard: () => Promise<void> = createAnnouncementIndexGuard(),
): AnnouncementService {
  return {
    async createDraft(teacherId, groupId, input) {
      await indexGuard();
      if (!mongoose.isValidObjectId(groupId)) throw announcementNotFound();
      const group = await ownedGroupForAnnouncement(teacherId, groupId);

      const created = await Announcement.create({
        groupId: group._id,
        teacherId,
        title: input.title,
        body: input.body,
        status: "draft",
        publishedAt: null,
        revision: 1,
        deletedAt: null,
        deletedBy: null,
      });

      return toTeacherAnnouncementDto(created.toObject() as AnnouncementLean);
    },

    async update(teacherId, announcementId, input) {
      await indexGuard();
      if (!mongoose.isValidObjectId(announcementId)) throw announcementNotFound();
      const existing = await ownedAnnouncement(teacherId, announcementId);

      const updated = await Announcement.findOneAndUpdate(
        {
          _id: existing._id,
          teacherId,
          revision: input.revision,
          deletedAt: null,
        },
        {
          $set: { title: input.title, body: input.body },
          $inc: { revision: 1 },
        },
        { new: true },
      ).lean<AnnouncementLean>();

      if (!updated) {
        // Re-read to check if revision conflict
        const check = await Announcement.findOne({ _id: existing._id, teacherId, deletedAt: null }).lean<AnnouncementLean>();
        if (!check) throw announcementNotFound();
        throw announcementRevisionConflict(check.revision);
      }

      return toTeacherAnnouncementDto(updated);
    },

    async publish(teacherId, announcementId, input) {
      await indexGuard();
      if (!mongoose.isValidObjectId(announcementId)) throw announcementNotFound();
      const existing = await ownedAnnouncement(teacherId, announcementId);
      if (existing.status === "published") throw announcementAlreadyPublished();

      const now = new Date();
      const updated = await Announcement.findOneAndUpdate(
        {
          _id: existing._id,
          teacherId,
          status: "draft",
          revision: input.revision,
          deletedAt: null,
        },
        {
          $set: { status: "published", publishedAt: now },
          $inc: { revision: 1 },
        },
        { new: true },
      ).lean<AnnouncementLean>();

      if (!updated) {
        const check = await Announcement.findOne({ _id: existing._id, teacherId, deletedAt: null }).lean<AnnouncementLean>();
        if (!check) throw announcementNotFound();
        if (check.status === "published") throw announcementAlreadyPublished();
        throw announcementRevisionConflict(check.revision);
      }

      // Best effort notification dispatch (S7-06, S7-09)
      await notifyGroupEvent(notifier, updated.groupId, (groupName) => ({
        type: "announcement_published",
        announcementId: updated._id,
        groupId: updated.groupId,
        groupName,
        teacherId,
        title: updated.title,
      }));

      return toTeacherAnnouncementDto(updated);
    },

    async softDelete(teacherId, announcementId, input) {
      await indexGuard();
      if (!mongoose.isValidObjectId(announcementId)) throw announcementNotFound();
      const existing = await ownedAnnouncement(teacherId, announcementId);

      const deleted = await Announcement.findOneAndUpdate(
        {
          _id: existing._id,
          teacherId,
          revision: input.revision,
          deletedAt: null,
        },
        {
          $set: { deletedAt: new Date(), deletedBy: teacherId },
          $inc: { revision: 1 },
        },
        { new: true },
      ).lean<AnnouncementLean>();

      if (!deleted) {
        const check = await Announcement.findOne({ _id: existing._id, teacherId, deletedAt: null }).lean<AnnouncementLean>();
        if (!check) throw announcementNotFound();
        throw announcementRevisionConflict(check.revision);
      }

      return { success: true };
    },

    async listTeacherAnnouncements(teacherId, groupId, page, limit) {
      if (!mongoose.isValidObjectId(groupId)) throw announcementNotFound();
      await ownedGroup(teacherId, groupId);

      const { page: p, limit: l, skip } = clampPagination(page, limit);
      const filter = {
        groupId: new Types.ObjectId(groupId),
        teacherId,
        deletedAt: null,
        schemaVersion: ANNOUNCEMENT_SCHEMA_VERSION,
      };

      const [items, total] = await Promise.all([
        Announcement.find(filter)
          .sort({ _id: -1 })
          .skip(skip)
          .limit(l)
          .lean<AnnouncementLean[]>(),
        Announcement.countDocuments(filter),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / l));
      return {
        announcements: items.map(toTeacherAnnouncementDto),
        pagination: { page: p, limit: l, total, totalPages },
      };
    },

    async getTeacherAnnouncement(teacherId, announcementId) {
      if (!mongoose.isValidObjectId(announcementId)) throw announcementNotFound();
      const announcement = await ownedAnnouncement(teacherId, announcementId);
      return toTeacherAnnouncementDto(announcement);
    },

    async listStudentAnnouncements(studentId, groupId, page, limit) {
      if (!mongoose.isValidObjectId(groupId)) throw announcementNotFound();
      const gId = new Types.ObjectId(groupId);
      const readable = await studentReadableGroup(studentId, gId);
      if (!readable) throw announcementNotFound();

      const { page: p, limit: l, skip } = clampPagination(page, limit);
      const filter = {
        groupId: gId,
        status: "published" as const,
        deletedAt: null,
        schemaVersion: ANNOUNCEMENT_SCHEMA_VERSION,
      };

      const [items, total] = await Promise.all([
        Announcement.find(filter)
          .sort({ publishedAt: -1, _id: -1 })
          .skip(skip)
          .limit(l)
          .lean<AnnouncementLean[]>(),
        Announcement.countDocuments(filter),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / l));
      return {
        announcements: items.map(toStudentAnnouncementDto),
        pagination: { page: p, limit: l, total, totalPages },
      };
    },

    async getStudentAnnouncement(studentId, announcementId) {
      if (!mongoose.isValidObjectId(announcementId)) throw announcementNotFound();
      const { announcement } = await readableAnnouncement(studentId, announcementId);
      return toStudentAnnouncementDto(announcement);
    },
  };
}

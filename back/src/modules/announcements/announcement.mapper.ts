import type { AnnouncementLean } from "./models/announcement.model.js";

export interface TeacherAnnouncementDto {
  id: string;
  groupId: string;
  teacherId: string;
  title: string;
  body: string;
  status: "draft" | "published";
  publishedAt: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudentAnnouncementDto {
  id: string;
  groupId: string;
  title: string;
  body: string;
  publishedAt: string;
  createdAt: string;
}

export function toTeacherAnnouncementDto(record: AnnouncementLean): TeacherAnnouncementDto {
  return {
    id: record._id.toString(),
    groupId: record.groupId.toString(),
    teacherId: record.teacherId.toString(),
    title: record.title,
    body: record.body,
    status: record.status,
    publishedAt: record.publishedAt?.toISOString() ?? null,
    revision: record.revision,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function toStudentAnnouncementDto(record: AnnouncementLean): StudentAnnouncementDto {
  return {
    id: record._id.toString(),
    groupId: record.groupId.toString(),
    title: record.title,
    body: record.body,
    publishedAt: (record.publishedAt ?? record.createdAt).toISOString(),
    createdAt: record.createdAt.toISOString(),
  };
}

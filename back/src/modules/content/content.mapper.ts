import type { Types } from "mongoose";

import type { AttachmentKind, LessonStatus, VideoProvider } from "./content.constants.js";
import type { LessonAttachmentRecord } from "./models/lesson-attachment.model.js";
import type { LessonRecord } from "./models/lesson.model.js";
import { embedUrl } from "./video-links.js";

/**
 * The only shapes content leaves the server in (contract §9): explicit allow-lists. Never returned: `teacherId`,
 * `storageKey`, any path, `sha256` to students, `history`, slots, `schemaVersion`, `__v`.
 */

export type LessonLean = LessonRecord & { _id: Types.ObjectId };
export type AttachmentLean = LessonAttachmentRecord & { _id: Types.ObjectId };

export interface AttachmentDto {
  id: string;
  kind: AttachmentKind;
  title: string;
  position: number;
  createdAt: string;
  pdf?: { fileName: string; sizeBytes: number };
  video?: { provider: VideoProvider; embedUrl: string };
}

export interface TeacherLessonSummaryDto {
  id: string;
  title: string;
  description: string | null;
  status: Exclude<LessonStatus, "deleted">;
  position: number;
  revision: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: { pdf: number; video: number };
}

export interface TeacherLessonDto extends Omit<TeacherLessonSummaryDto, "attachments"> {
  attachments: AttachmentDto[];
}

export interface StudentLessonSummaryDto {
  id: string;
  title: string;
  description: string | null;
  position: number;
  publishedAt: string | null;
  attachments: { pdf: number; video: number };
}

export interface StudentLessonDto extends Omit<StudentLessonSummaryDto, "attachments"> {
  attachments: AttachmentDto[];
  group: { id: string; name: string };
  navigation: { previousId: string | null; nextId: string | null };
}

export function toAttachment(a: AttachmentLean): AttachmentDto {
  const dto: AttachmentDto = { id: a._id.toString(), kind: a.kind, title: a.title, position: a.position, createdAt: a.createdAt.toISOString() };
  if (a.kind === "pdf" && a.pdf) dto.pdf = { fileName: a.pdf.originalName, sizeBytes: a.pdf.sizeBytes ?? 0 };
  if (a.kind === "video_link" && a.video) dto.video = { provider: a.video.provider, embedUrl: embedUrl({ provider: a.video.provider, videoId: a.video.videoId, hash: a.video.hash }) };
  return dto;
}

const visibleStatus = (status: LessonStatus): Exclude<LessonStatus, "deleted"> => (status === "published" ? "published" : "draft");

export function toTeacherLessonSummary(l: LessonLean, counts: { pdf: number; video: number }): TeacherLessonSummaryDto {
  return {
    id: l._id.toString(),
    title: l.title,
    description: l.description ?? null,
    status: visibleStatus(l.status),
    position: l.position,
    revision: l.revision,
    publishedAt: l.publishedAt ? l.publishedAt.toISOString() : null,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    attachments: counts,
  };
}

export function toTeacherLesson(l: LessonLean, attachments: AttachmentLean[]): TeacherLessonDto {
  const { attachments: _counts, ...summary } = toTeacherLessonSummary(l, { pdf: 0, video: 0 });
  void _counts;
  return { ...summary, attachments: attachments.map(toAttachment) };
}

export function toStudentLessonSummary(l: LessonLean, counts: { pdf: number; video: number }): StudentLessonSummaryDto {
  return {
    id: l._id.toString(),
    title: l.title,
    description: l.description ?? null,
    position: l.position,
    publishedAt: l.publishedAt ? l.publishedAt.toISOString() : null,
    attachments: counts,
  };
}

/**
 * Educational content — mirror of `back/docs/contracts/sprint4-content-contract.md` §9 (and `content.mapper.ts`).
 * Only fields the API returns exist here: no storage key, path, digest or teacher id.
 */

export type LessonStatus = "draft" | "published";
export type AttachmentKind = "pdf" | "video_link";
export type VideoProvider = "youtube" | "vimeo";

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  title: string;
  position: number;
  createdAt: string;
  pdf?: { fileName: string; sizeBytes: number };
  video?: { provider: VideoProvider; embedUrl: string };
}

export interface AttachmentCounts {
  pdf: number;
  video: number;
}

export interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface TeacherLessonSummary {
  id: string;
  title: string;
  description: string | null;
  status: LessonStatus;
  position: number;
  revision: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  attachments: AttachmentCounts;
}

export interface TeacherLesson extends Omit<TeacherLessonSummary, "attachments"> {
  attachments: Attachment[];
}

export interface TeacherLessonListResponse {
  group: { id: string; name: string };
  lessons: TeacherLessonSummary[];
  pagination: Pagination;
  quota: { lessons: number; max: number };
  orderVersion: number;
}

export interface TeacherLessonResponse {
  lesson: TeacherLesson;
  group: { id: string; name: string };
}

export interface StudentLessonSummary {
  id: string;
  title: string;
  description: string | null;
  position: number;
  publishedAt: string | null;
  attachments: AttachmentCounts;
}

export interface StudentLessonListResponse {
  group: { id: string; name: string };
  lessons: StudentLessonSummary[];
  pagination: Pagination;
}

export interface StudentLesson extends Omit<StudentLessonSummary, "attachments"> {
  attachments: Attachment[];
  group: { id: string; name: string };
  navigation: { previousId: string | null; nextId: string | null };
}

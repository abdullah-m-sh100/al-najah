/**
 * Announcements types — mirror of `back/docs/contracts/sprint7-announcements-notifications-contract.md` §3, §10.
 * Plain text titles (3–120 chars) and bodies (1–5000 chars), revision-controlled, draft -> published.
 */

export type AnnouncementStatus = "draft" | "published";

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface TeacherAnnouncement {
  id: string;
  groupId: string;
  teacherId: string;
  title: string;
  body: string;
  status: AnnouncementStatus;
  revision: number;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentAnnouncement {
  id: string;
  groupId: string;
  title: string;
  body: string;
  publishedAt: string;
  createdAt: string;
}

export interface TeacherAnnouncementListResponse {
  announcements: TeacherAnnouncement[];
  pagination: Pagination;
}

export interface StudentAnnouncementListResponse {
  announcements: StudentAnnouncement[];
  pagination: Pagination;
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
}

export interface UpdateAnnouncementInput {
  revision: number;
  title: string;
  body: string;
}

export interface PublishAnnouncementInput {
  revision: number;
}

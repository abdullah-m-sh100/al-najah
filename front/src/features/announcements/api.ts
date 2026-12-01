import { apiRequest } from "@/lib/api-client";

import {
  studentAnnouncementApiPath,
  studentAnnouncementsApiPath,
  teacherAnnouncementApiPath,
  teacherAnnouncementsApiPath,
} from "./announcements";
import type {
  CreateAnnouncementInput,
  PublishAnnouncementInput,
  StudentAnnouncement,
  StudentAnnouncementListResponse,
  TeacherAnnouncement,
  TeacherAnnouncementListResponse,
  UpdateAnnouncementInput,
} from "./types";

const enc = encodeURIComponent;
const opt = (signal?: AbortSignal) => (signal ? { signal } : {});

// ----------------------------------------------------------------- teacher
export const listTeacherAnnouncements = (
  groupId: string,
  page = 1,
  signal?: AbortSignal,
) =>
  apiRequest<TeacherAnnouncementListResponse>(
    teacherAnnouncementsApiPath(groupId, page),
    opt(signal),
  );

export const getTeacherAnnouncement = (id: string, signal?: AbortSignal) =>
  apiRequest<{ announcement: TeacherAnnouncement }>(
    teacherAnnouncementApiPath(id),
    opt(signal),
  );

export const createAnnouncementDraft = (
  groupId: string,
  input: CreateAnnouncementInput,
) =>
  apiRequest<{ announcement: TeacherAnnouncement }>(
    `/teacher/groups/${enc(groupId)}/announcements`,
    {
      method: "POST",
      body: input,
    },
  );

export const updateAnnouncement = (
  id: string,
  input: UpdateAnnouncementInput,
) =>
  apiRequest<{ announcement: TeacherAnnouncement }>(
    `/teacher/announcements/${enc(id)}/update`,
    {
      method: "POST",
      body: input,
    },
  );

export const publishAnnouncement = (
  id: string,
  input: PublishAnnouncementInput,
) =>
  apiRequest<{ announcement: TeacherAnnouncement }>(
    `/teacher/announcements/${enc(id)}/publish`,
    {
      method: "POST",
      body: input,
    },
  );

export const deleteAnnouncement = (id: string, input: { revision: number }) =>
  apiRequest<{ success: true }>(
    `/teacher/announcements/${enc(id)}/delete`,
    {
      method: "POST",
      body: input,
    },
  );

// ----------------------------------------------------------------- student
export const listStudentAnnouncements = (
  groupId: string,
  page = 1,
  signal?: AbortSignal,
) =>
  apiRequest<StudentAnnouncementListResponse>(
    studentAnnouncementsApiPath(groupId, page),
    opt(signal),
  );

export const getStudentAnnouncement = (id: string, signal?: AbortSignal) =>
  apiRequest<{ announcement: StudentAnnouncement }>(
    studentAnnouncementApiPath(id),
    opt(signal),
  );

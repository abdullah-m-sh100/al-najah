export const ANNOUNCEMENT_COLLECTION = "announcements";
export const ANNOUNCEMENT_SCHEMA_VERSION = 1;

export const ANNOUNCEMENT_STATUSES = ["draft", "published"] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

export const ANNOUNCEMENT_LIMITS = {
  titleMin: 3,
  titleMax: 120,
  bodyMin: 1,
  bodyMax: 5000,
  pageSizeDefault: 20,
  pageSizeMax: 50,
  pageMax: 1000,
} as const;

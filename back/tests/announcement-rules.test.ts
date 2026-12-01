import { describe, expect, it } from "vitest";

import {
  canDeleteAnnouncement,
  canEditAnnouncement,
  canPublishAnnouncement,
  clampPagination,
} from "../src/modules/announcements/announcement-rules.js";
import {
  announcementListQuerySchema,
  createAnnouncementSchema,
  deleteAnnouncementSchema,
  publishAnnouncementSchema,
  updateAnnouncementSchema,
} from "../src/modules/announcements/announcement.schemas.js";

describe("Sprint 7 — Announcement pure rules and schemas", () => {
  describe("lifecycle predicates", () => {
    it("canPublishAnnouncement only allows draft non-deleted", () => {
      expect(canPublishAnnouncement("draft", false)).toBe(true);
      expect(canPublishAnnouncement("published", false)).toBe(false);
      expect(canPublishAnnouncement("draft", true)).toBe(false);
      expect(canPublishAnnouncement("published", true)).toBe(false);
    });

    it("canEditAnnouncement allows live announcements only", () => {
      expect(canEditAnnouncement(false)).toBe(true);
      expect(canEditAnnouncement(true)).toBe(false);
    });

    it("canDeleteAnnouncement allows live announcements only", () => {
      expect(canDeleteAnnouncement(false)).toBe(true);
      expect(canDeleteAnnouncement(true)).toBe(false);
    });
  });

  describe("clampPagination", () => {
    it("clamps page and limit to safe bounded ranges", () => {
      expect(clampPagination()).toEqual({ page: 1, limit: 20, skip: 0 });
      expect(clampPagination(0, -5)).toEqual({ page: 1, limit: 1, skip: 0 });
      expect(clampPagination(3, 15)).toEqual({ page: 3, limit: 15, skip: 30 });
      expect(clampPagination(2, 100)).toEqual({ page: 2, limit: 50, skip: 50 });
    });
  });

  describe("createAnnouncementSchema", () => {
    it("accepts valid title and body", () => {
      const res = createAnnouncementSchema.safeParse({
        title: "  إعلان هام للاختبار القادم  ",
        body: "يرجى من جميع الطلاب مراجعة الوحدة الأولى بعناية.",
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.title).toBe("إعلان هام للاختبار القادم");
        expect(res.data.body).toBe("يرجى من جميع الطلاب مراجعة الوحدة الأولى بعناية.");
      }
    });

    it("rejects title shorter than 3 characters or longer than 120", () => {
      expect(createAnnouncementSchema.safeParse({ title: "أه", body: "محتوى الإعلان" }).success).toBe(false);
      expect(createAnnouncementSchema.safeParse({ title: "أ".repeat(121), body: "محتوى الإعلان" }).success).toBe(false);
    });

    it("rejects body longer than 5000 characters", () => {
      expect(createAnnouncementSchema.safeParse({ title: "عنوان سليم", body: "أ".repeat(5001) }).success).toBe(false);
    });

    it("rejects control characters and bidirectional overrides in title and body", () => {
      expect(createAnnouncementSchema.safeParse({ title: "عنوان\u0000خبيث", body: "نص سليم" }).success).toBe(false);
      expect(createAnnouncementSchema.safeParse({ title: "عنوان سليم", body: "نص\u202Eمعكوس" }).success).toBe(false);
    });

    it("normalizes CRLF into LF in body", () => {
      const res = createAnnouncementSchema.safeParse({
        title: "عنوان مناسب",
        body: "سطر أول\r\nسطر ثان\r\nسطر ثالث",
      });
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.body).toBe("سطر أول\nسطر ثان\nسطر ثالث");
      }
    });

    it("rejects unrecognized keys", () => {
      expect(
        createAnnouncementSchema.safeParse({
          title: "عنوان سليم",
          body: "محتوى سليم",
          status: "published",
        }).success,
      ).toBe(false);
    });
  });

  describe("updateAnnouncementSchema", () => {
    it("requires positive revision, title, and body", () => {
      expect(
        updateAnnouncementSchema.safeParse({
          revision: 1,
          title: "عنوان محدث",
          body: "محتوى محدث",
        }).success,
      ).toBe(true);

      expect(
        updateAnnouncementSchema.safeParse({
          revision: 0,
          title: "عنوان محدث",
          body: "محتوى محدث",
        }).success,
      ).toBe(false);
    });
  });

  describe("publishAnnouncementSchema & deleteAnnouncementSchema", () => {
    it("require positive revision", () => {
      expect(publishAnnouncementSchema.safeParse({ revision: 1 }).success).toBe(true);
      expect(publishAnnouncementSchema.safeParse({ revision: -1 }).success).toBe(false);
      expect(deleteAnnouncementSchema.safeParse({ revision: 2 }).success).toBe(true);
      expect(deleteAnnouncementSchema.safeParse({ revision: 0 }).success).toBe(false);
    });
  });

  describe("announcementListQuerySchema", () => {
    it("parses query parameters with defaults", () => {
      const res = announcementListQuerySchema.safeParse({});
      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.page).toBe(1);
        expect(res.data.limit).toBe(20);
      }
    });

    it("clamps limit at 50", () => {
      expect(announcementListQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
      const ok = announcementListQuerySchema.safeParse({ limit: "50" });
      expect(ok.success).toBe(true);
    });
  });
});

import { Router, type Request } from "express";
import type { Types } from "mongoose";
import { z } from "zod";

import { authenticatedUserKey, createRateLimiter } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { idParamsSchema } from "../content/content.schemas.js";
import {
  announcementListQuerySchema,
  createAnnouncementSchema,
  deleteAnnouncementSchema,
  publishAnnouncementSchema,
  updateAnnouncementSchema,
} from "./announcement.schemas.js";
import type { AnnouncementService } from "./announcement.service.js";

const MINUTE = 60_000;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface AnnouncementRateLimiters {
  teacherWrite: ReturnType<typeof createRateLimiter>;
  studentRead: ReturnType<typeof createRateLimiter>;
}

export function createAnnouncementRateLimiters(now?: () => number): AnnouncementRateLimiters {
  const clock = now ? { now } : {};
  return {
    teacherWrite: createRateLimiter({
      name: "announcement-teacher-write",
      windowMs: MINUTE,
      max: 120,
      key: authenticatedUserKey,
      methods: ["POST"],
      ...clock,
    }),
    studentRead: createRateLimiter({
      name: "announcement-student-read",
      windowMs: MINUTE,
      max: 120,
      key: authenticatedUserKey,
      methods: ["GET", "HEAD"],
      ...clock,
    }),
  };
}

export function registerTeacherAnnouncementRoutes(
  router: Router,
  svc: AnnouncementService,
  limits: AnnouncementRateLimiters,
): void {
  const write = limits.teacherWrite.middleware;

  router.get("/groups/:id/announcements", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(announcementListQuerySchema, { ...req.query });
    sendSuccess(res, await svc.listTeacherAnnouncements(userOf(req), id, query.page, query.limit));
  });

  router.post("/groups/:id/announcements", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(createAnnouncementSchema, req.body);
    sendSuccess(
      res,
      { announcement: await svc.createDraft(userOf(req), id, input) },
      "Announcement draft created",
      201,
    );
  });

  router.get("/announcements/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, { announcement: await svc.getTeacherAnnouncement(userOf(req), id) });
  });

  router.post("/announcements/:id/update", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(updateAnnouncementSchema, req.body);
    sendSuccess(res, { announcement: await svc.update(userOf(req), id, input) }, "Announcement updated");
  });

  router.post("/announcements/:id/publish", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { revision } = parseBody(publishAnnouncementSchema, req.body);
    sendSuccess(res, { announcement: await svc.publish(userOf(req), id, { revision }) }, "Announcement published");
  });

  router.post("/announcements/:id/delete", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { revision } = parseBody(deleteAnnouncementSchema, req.body);
    sendSuccess(res, await svc.softDelete(userOf(req), id, { revision }), "Announcement deleted");
  });
}

export function registerStudentAnnouncementRoutes(
  router: Router,
  svc: AnnouncementService,
  limits: AnnouncementRateLimiters,
): void {
  const read = limits.studentRead.middleware;

  router.get("/groups/:id/announcements", read, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(announcementListQuerySchema, { ...req.query });
    sendSuccess(res, await svc.listStudentAnnouncements(userOf(req), id, query.page, query.limit));
  });

  router.get("/announcements/:id", read, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, { announcement: await svc.getStudentAnnouncement(userOf(req), id) });
  });
}

import { Router, type Request } from "express";
import type { Types } from "mongoose";

import { authenticatedUserKey, createRateLimiter } from "../../middlewares/rate-limit.js";
import { sendSuccess } from "../../utils/api-response.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import { idParamsSchema } from "../content/content.schemas.js";
import { emptySchema } from "../memberships/memberships.schemas.js";
import { notificationListQuerySchema } from "./notification.schemas.js";
import type { NotificationService } from "./notification.service.js";

const MINUTE = 60_000;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface NotificationRateLimiters {
  read: ReturnType<typeof createRateLimiter>;
  write: ReturnType<typeof createRateLimiter>;
}

export function createNotificationRateLimiters(now?: () => number): NotificationRateLimiters {
  const clock = now ? { now } : {};
  return {
    read: createRateLimiter({
      name: "notifications-read",
      windowMs: MINUTE,
      max: 120,
      key: authenticatedUserKey,
      methods: ["GET", "HEAD"],
      ...clock,
    }),
    write: createRateLimiter({
      name: "notifications-write",
      windowMs: MINUTE,
      max: 120,
      key: authenticatedUserKey,
      methods: ["POST"],
      ...clock,
    }),
  };
}

/**
 * The caller's own inbox (contract §7.3): the recipient is ALWAYS the session user. `base` is "/notifications" on the
 * teacher router and "" on the student's own router.
 */
export function registerNotificationRoutes(
  router: Router,
  svc: NotificationService,
  limits: NotificationRateLimiters,
  base = "/notifications",
): void {
  const readLimiter = limits.read.middleware;
  const writeLimiter = limits.write.middleware;

  router.get(base || "/", readLimiter, async (req, res) => {
    const query = parseBody(notificationListQuerySchema, { ...req.query });
    sendSuccess(res, await svc.list(userOf(req), query.page, query.limit, query.unreadOnly));
  });

  router.get(`${base}/unread-count`, readLimiter, async (req, res) => {
    sendSuccess(res, await svc.countUnread(userOf(req)));
  });

  router.post(`${base}/:id/read`, writeLimiter, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    const notification = await svc.markRead(userOf(req), id);
    sendSuccess(res, { notification, readAt: notification.readAt }, "Notification marked as read");
  });

  router.post(`${base}/read-all`, writeLimiter, async (req, res) => {
    parseBody(emptySchema, req.body);
    sendSuccess(res, await svc.markAllRead(userOf(req)), "All notifications marked as read");
  });
}

/**
 * `/api/v1/student/notifications`. Its own router, mounted BEFORE the Sprint 3 student router, so reading notifications
 * never spends that router's 30-per-hour join/leave budget.
 */
export function createStudentNotificationRouter(
  auth: AuthMiddleware,
  svc: NotificationService,
  limits: NotificationRateLimiters,
): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("student"), auth.requireApproved);
  registerNotificationRoutes(router, svc, limits, "");
  return router;
}

import type { NotificationDispatcher } from "../notifications/notification-dispatcher.js";
import {
  createAnnouncementRateLimiters,
  type AnnouncementRateLimiters,
} from "./announcement.routes.js";
import {
  createAnnouncementService,
  type AnnouncementService,
} from "./announcement.service.js";

export interface AnnouncementModule {
  service: AnnouncementService;
  limits: AnnouncementRateLimiters;
}

export function createAnnouncementModule(
  notifier: NotificationDispatcher,
  options?: { now?: () => number },
): AnnouncementModule {
  return {
    service: createAnnouncementService(notifier),
    limits: createAnnouncementRateLimiters(options?.now),
  };
}

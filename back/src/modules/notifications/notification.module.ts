import {
  createNotificationDispatcher,
  type NotificationDispatcher,
} from "./notification-dispatcher.js";
import {
  createNotificationRateLimiters,
  type NotificationRateLimiters,
} from "./notification.routes.js";
import {
  createNotificationIndexGuard,
  createNotificationService,
  type NotificationService,
} from "./notification.service.js";

export interface NotificationModule {
  service: NotificationService;
  dispatcher: NotificationDispatcher;
  limits: NotificationRateLimiters;
}

export function createNotificationModule(options: { now?: () => number; ensureIndexes?: () => Promise<void> } = {}): NotificationModule {
  // One guard for the direct mutations and the fan-out, so both share one readiness answer.
  const ensureIndexes = options.ensureIndexes ?? createNotificationIndexGuard();
  return {
    service: createNotificationService(ensureIndexes),
    dispatcher: createNotificationDispatcher(ensureIndexes),
    limits: createNotificationRateLimiters(options.now),
  };
}

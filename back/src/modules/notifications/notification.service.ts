import mongoose, { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { clampPagination } from "../announcements/announcement-rules.js";
import { notificationNotFound } from "./notification.errors.js";
import { REQUIRED_NOTIFICATION_INDEXES } from "./notification-indexes.js";
import { toNotificationDto, type NotificationDto } from "./notification.mapper.js";
import { Notification, type NotificationLean } from "./models/notification.model.js";

export function createNotificationIndexGuard(
  probe: (collection: string, index: string) => Promise<boolean> = async (collection, index) => {
    try {
      return await mongoose.connection.collection(collection).indexExists(index);
    } catch {
      return false;
    }
  },
): () => Promise<void> {
  let confirmed = false;
  return async () => {
    if (confirmed) return;
    for (const req of REQUIRED_NOTIFICATION_INDEXES) {
      const exists = await probe(req.collection, req.name);
      if (!exists) {
        logger.error(`notifications.index_missing index=${req.collection}.${req.name} (run db:ensure-indexes --scope notifications after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Notifications are not available yet");
      }
    }
    confirmed = true;
  };
}

export interface NotificationService {
  list(
    recipientId: Types.ObjectId,
    page?: number,
    limit?: number,
    unreadOnly?: boolean,
  ): Promise<{
    notifications: NotificationDto[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }>;
  countUnread(recipientId: Types.ObjectId): Promise<{ count: number }>;
  markRead(recipientId: Types.ObjectId, notificationId: string): Promise<NotificationDto>;
  markAllRead(recipientId: Types.ObjectId): Promise<{ readCount: number }>;
}

export function createNotificationService(
  indexGuard: () => Promise<void> = createNotificationIndexGuard(),
): NotificationService {
  return {
    async list(recipientId, page, limit, unreadOnly = false) {
      const { page: p, limit: l, skip } = clampPagination(page, limit);
      const filter = {
        recipientId,
        ...(unreadOnly ? { readAt: null } : {}),
      };

      const [items, total] = await Promise.all([
        Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(l).lean<NotificationLean[]>(),
        Notification.countDocuments(filter),
      ]);

      const totalPages = Math.max(1, Math.ceil(total / l));
      return {
        notifications: items.map(toNotificationDto),
        pagination: { page: p, limit: l, total, totalPages },
      };
    },

    async countUnread(recipientId) {
      const count = await Notification.countDocuments({ recipientId, readAt: null });
      return { count };
    },

    async markRead(recipientId, notificationId) {
      await indexGuard();
      if (!mongoose.isValidObjectId(notificationId)) throw notificationNotFound();

      const notifId = new Types.ObjectId(notificationId);
      // Attempt atomic update if unread
      const updated = await Notification.findOneAndUpdate(
        { _id: notifId, recipientId, readAt: null },
        { $set: { readAt: new Date() } },
        { new: true },
      ).lean<NotificationLean>();

      if (updated) return toNotificationDto(updated);

      // If not updated, verify if it was already read or if it belongs to another/missing
      const existing = await Notification.findOne({ _id: notifId, recipientId }).lean<NotificationLean>();
      if (!existing) throw notificationNotFound();

      return toNotificationDto(existing);
    },

    async markAllRead(recipientId) {
      await indexGuard();
      const res = await Notification.updateMany(
        { recipientId, readAt: null },
        { $set: { readAt: new Date() } },
      );
      return { readCount: res.modifiedCount };
    },
  };
}

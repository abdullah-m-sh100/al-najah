import type { NotificationTargetType, NotificationType } from "./notification.constants.js";
import type { NotificationLean } from "./models/notification.model.js";

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  targetType: NotificationTargetType;
  targetId: string;
  groupId: string;
  groupName: string;
  read: boolean;
  readAt: string | null;
  createdAt: string;
}

export function toNotificationDto(record: NotificationLean): NotificationDto {
  return {
    id: record._id.toString(),
    type: record.type,
    title: record.title,
    body: record.body,
    targetType: record.targetType,
    targetId: record.targetId.toString(),
    groupId: record.groupId.toString(),
    groupName: record.groupName,
    read: record.readAt !== null,
    readAt: record.readAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

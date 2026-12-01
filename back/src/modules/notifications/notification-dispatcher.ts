import { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { User } from "../auth/models/user.model.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { GROUP_MAX_APPROVED, MEMBERSHIP_SCHEMA_VERSION } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import {
  NOTIFICATION_LIMITS,
  NOTIFICATION_SCHEMA_VERSION,
  type NotificationTargetType,
  type NotificationType,
} from "./notification.constants.js";
import { Notification } from "./models/notification.model.js";
import { createNotificationIndexGuard } from "./notification.service.js";

export type NotificationEvent =
  | {
      type: "announcement_published";
      announcementId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
      title: string;
    }
  | {
      type: "lesson_published";
      lessonId: Types.ObjectId;
      /** Part of the event identity: a lesson published again after an unpublish is a new event (contract §6.2). */
      publishedAt: Date;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
      title: string;
    }
  | {
      type: "quiz_published";
      quizId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
      title: string;
    }
  | {
      type: "assignment_published";
      assignmentId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
      title: string;
    }
  | {
      type: "assignment_graded";
      submissionId: Types.ObjectId;
      assignmentId: Types.ObjectId;
      assignmentTitle: string;
      groupId: Types.ObjectId;
      groupName: string;
      studentId: Types.ObjectId;
    }
  | {
      type: "qa_reply_received";
      threadId: Types.ObjectId;
      postId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      studentId: Types.ObjectId;
    }
  | {
      type: "membership_approved";
      membershipId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      studentId: Types.ObjectId;
    }
  | {
      type: "qa_thread_created";
      threadId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
    }
  | {
      type: "qa_student_replied";
      threadId: Types.ObjectId;
      postId: Types.ObjectId;
      groupId: Types.ObjectId;
      groupName: string;
      teacherId: Types.ObjectId;
    };

export interface NotificationDispatcher {
  dispatch(event: NotificationEvent): Promise<void>;
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "UnknownError");

export function createNotificationDispatcher(
  ensureIndexes: () => Promise<void> = createNotificationIndexGuard(),
): NotificationDispatcher {
  return {
    async dispatch(event: NotificationEvent): Promise<void> {
      try {
        // Without the unique {sourceEventId, recipientId} index a retry would duplicate records, so nothing is written
        // until it exists (contract §8.3). The source operation is unaffected.
        await ensureIndexes();
        await executeDispatch(event);
      } catch (error: unknown) {
        // Contract S7-09: Best-effort delivery. Notification failure never throws or rolls back source operation.
        logger.warn(`notifications.dispatch_failed type=${event.type} error=${errorName(error)}`);
      }
    },
  };
}

/**
 * The hook of the source services, called AFTER their write committed: reads the stored group name and dispatches.
 * It never throws (S7-09), whatever fails: the lookup, the event construction or the dispatcher.
 */
export async function notifyGroupEvent(
  notifier: NotificationDispatcher | undefined,
  groupId: Types.ObjectId,
  build: (groupName: string) => NotificationEvent,
): Promise<void> {
  if (!notifier) return;
  try {
    const group = await Group.findOne({ _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION })
      .select("name")
      .lean<{ name: string }>();
    if (!group) return;
    await notifier.dispatch(build(group.name));
  } catch (error: unknown) {
    logger.warn(`notifications.hook_failed groupId=${groupId.toString()} error=${errorName(error)}`);
  }
}

/** Keeps composed titles and bodies inside the contract bounds (§6.1), counting characters, not UTF-16 units. */
export function clipText(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : `${chars.slice(0, max - 1).join("")}\u2026`;
}

async function executeDispatch(event: NotificationEvent): Promise<void> {
  const payloads: Array<{
    recipientId: Types.ObjectId;
    recipientRole: "teacher" | "student";
    sourceEventId: string;
    type: NotificationType;
    title: string;
    body: string;
    targetType: NotificationTargetType;
    targetId: Types.ObjectId;
    groupId: Types.ObjectId;
    groupName: string;
  }> = [];

  switch (event.type) {
    case "announcement_published": {
      const sourceEventId = `announcement:${event.announcementId.toString()}:publish`;
      const studentIds = await resolveApprovedGroupStudents(event.groupId);
      for (const studentId of studentIds) {
        payloads.push({
          recipientId: studentId,
          recipientRole: "student",
          sourceEventId,
          type: event.type,
          title: `\u0625\u0639\u0644\u0627\u0646 \u062c\u062f\u064a\u062f: ${event.title}`,
          body: `\u0646\u0634\u0631 \u0627\u0644\u0645\u0639\u0644\u0645 \u0625\u0639\u0644\u0627\u0646\u0627\u064b \u062c\u062f\u064a\u062f\u0627\u064b \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "announcement",
          targetId: event.announcementId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "lesson_published": {
      const sourceEventId = `lesson:${event.lessonId.toString()}:publish:${event.publishedAt.getTime()}`;
      const studentIds = await resolveApprovedGroupStudents(event.groupId);
      for (const studentId of studentIds) {
        payloads.push({
          recipientId: studentId,
          recipientRole: "student",
          sourceEventId,
          type: event.type,
          title: `\u062f\u0631\u0633 \u062c\u062f\u064a\u062f: ${event.title}`,
          body: `\u0623\u0636\u0627\u0641 \u0627\u0644\u0645\u0639\u0644\u0645 \u062f\u0631\u0633\u0627\u064b \u062c\u062f\u064a\u062f\u0627\u064b \u0625\u0644\u0649 \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "lesson",
          targetId: event.lessonId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "quiz_published": {
      const sourceEventId = `quiz:${event.quizId.toString()}:publish`;
      const studentIds = await resolveApprovedGroupStudents(event.groupId);
      for (const studentId of studentIds) {
        payloads.push({
          recipientId: studentId,
          recipientRole: "student",
          sourceEventId,
          type: event.type,
          title: `\u0627\u062e\u062a\u0628\u0627\u0631 \u062c\u062f\u064a\u062f: ${event.title}`,
          body: `\u0623\u0635\u0628\u062d \u0627\u0644\u0627\u062e\u062a\u0628\u0627\u0631 \u0645\u062a\u0627\u062d\u0627\u064b \u0627\u0644\u0622\u0646 \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "quiz",
          targetId: event.quizId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "assignment_published": {
      const sourceEventId = `assignment:${event.assignmentId.toString()}:publish`;
      const studentIds = await resolveApprovedGroupStudents(event.groupId);
      for (const studentId of studentIds) {
        payloads.push({
          recipientId: studentId,
          recipientRole: "student",
          sourceEventId,
          type: event.type,
          title: `\u0648\u0627\u062c\u0628 \u062c\u062f\u064a\u062f: ${event.title}`,
          body: `\u062a\u0645 \u0646\u0634\u0631 \u0648\u0627\u062c\u0628 \u062c\u062f\u064a\u062f \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "assignment",
          targetId: event.assignmentId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "assignment_graded": {
      // S7-06 & S7-07: Initial grade only. Stable ID: submission:<id>:grade:1
      const isApproved = await isActiveMember(event.studentId, event.groupId);
      if (isApproved) {
        payloads.push({
          recipientId: event.studentId,
          recipientRole: "student",
          sourceEventId: `submission:${event.submissionId.toString()}:grade:1`,
          type: event.type,
          title: `\u062a\u0645 \u062a\u0635\u062d\u064a\u062d \u0627\u0644\u0648\u0627\u062c\u0628: ${event.assignmentTitle}`,
          body: `\u0642\u0627\u0645 \u0627\u0644\u0645\u0639\u0644\u0645 \u0628\u0631\u0635\u062f \u062f\u0631\u062c\u062a\u0643 \u0648\u0645\u0644\u0627\u062d\u0638\u0627\u062a\u0647 \u0639\u0644\u0649 \u0627\u0644\u0648\u0627\u062c\u0628 \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "assignment",
          targetId: event.assignmentId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    // The three Q&A events are private conversation: their text is fixed and generic. A thread title or a message body is
    // never part of the event, so it cannot reach a record, a response or a log (owner decision 2026-12-01, contract §10.1).
    case "qa_reply_received": {
      const isApproved = await isActiveMember(event.studentId, event.groupId);
      if (isApproved) {
        payloads.push({
          recipientId: event.studentId,
          recipientRole: "student",
          sourceEventId: `qa_post:${event.postId.toString()}:created`,
          type: event.type,
          title: "\u0631\u062f \u0627\u0644\u0645\u0639\u0644\u0645 \u0639\u0644\u0649 \u0627\u0633\u062a\u0641\u0633\u0627\u0631\u0643",
          body: `\u064a\u0648\u062c\u062f \u0631\u062f \u062c\u062f\u064a\u062f \u0645\u0646 \u0627\u0644\u0645\u0639\u0644\u0645 \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "qa",
          targetId: event.threadId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "membership_approved": {
      const isApproved = await isActiveMember(event.studentId, event.groupId);
      if (isApproved) {
        payloads.push({
          recipientId: event.studentId,
          recipientRole: "student",
          sourceEventId: `membership:${event.membershipId.toString()}:approved`,
          type: event.type,
          title: "\u062a\u0645 \u0642\u0628\u0648\u0644 \u0627\u0646\u0636\u0645\u0627\u0645\u0643 \u0644\u0644\u0645\u062c\u0645\u0648\u0639\u0629",
          body: `\u0648\u0627\u0641\u0642 \u0627\u0644\u0645\u0639\u0644\u0645 \u0639\u0644\u0649 \u0627\u0646\u0636\u0645\u0627\u0645\u0643 \u0625\u0644\u0649 \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "membership",
          targetId: event.groupId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "qa_thread_created": {
      const isApproved = await isApprovedUser(event.teacherId, "teacher");
      if (isApproved) {
        payloads.push({
          recipientId: event.teacherId,
          recipientRole: "teacher",
          sourceEventId: `qa_thread:${event.threadId.toString()}:created`,
          type: event.type,
          title: "\u0644\u062f\u064a\u0643 \u0627\u0633\u062a\u0641\u0633\u0627\u0631 \u062c\u062f\u064a\u062f",
          body: `\u0648\u0635\u0644\u0643 \u0627\u0633\u062a\u0641\u0633\u0627\u0631 \u062c\u062f\u064a\u062f \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "qa",
          targetId: event.threadId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }

    case "qa_student_replied": {
      const isApproved = await isApprovedUser(event.teacherId, "teacher");
      if (isApproved) {
        payloads.push({
          recipientId: event.teacherId,
          recipientRole: "teacher",
          sourceEventId: `qa_post:${event.postId.toString()}:created`,
          type: event.type,
          title: "\u064a\u0648\u062c\u062f \u0631\u062f \u062c\u062f\u064a\u062f \u0639\u0644\u0649 \u0627\u0633\u062a\u0641\u0633\u0627\u0631",
          body: `\u0623\u0636\u0627\u0641 \u0627\u0644\u0637\u0627\u0644\u0628 \u0631\u062f\u064b\u0627 \u062c\u062f\u064a\u062f\u064b\u0627 \u0639\u0644\u0649 \u0627\u0633\u062a\u0641\u0633\u0627\u0631 \u0641\u064a \u0645\u062c\u0645\u0648\u0639\u0629 ${event.groupName}`,
          targetType: "qa",
          targetId: event.threadId,
          groupId: event.groupId,
          groupName: event.groupName,
        });
      }
      break;
    }
  }

  if (payloads.length === 0) return;

  const docs = payloads.map((p) => ({
    ...p,
    title: clipText(p.title, NOTIFICATION_LIMITS.titleMax),
    body: clipText(p.body, NOTIFICATION_LIMITS.bodyMax),
    readAt: null,
    schemaVersion: NOTIFICATION_SCHEMA_VERSION,
  }));

  try {
    // S7-07: insertMany with ordered: false ensures partial success and ignores duplicates gracefully
    await Notification.insertMany(docs, { ordered: false });
  } catch (error: unknown) {
    if (!isOnlyDuplicates(error)) {
      logger.warn(`notifications.insert_partial_failure type=${event.type} error=${errorName(error)}`);
    }
  }
}

/** True only when EVERY failed write of the batch was a duplicate key (an expected retry). */
function isOnlyDuplicates(error: unknown): boolean {
  const failure = error as { code?: number; writeErrors?: Array<{ code?: number; err?: { code?: number } }> };
  if (Array.isArray(failure.writeErrors) && failure.writeErrors.length > 0) {
    return failure.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
  }
  return failure.code === 11000;
}

async function resolveApprovedGroupStudents(groupId: Types.ObjectId): Promise<Types.ObjectId[]> {
  const memberships = await Membership.find({
    groupId,
    status: "approved",
    schemaVersion: MEMBERSHIP_SCHEMA_VERSION,
  })
    .select("studentId")
    .limit(GROUP_MAX_APPROVED)
    .lean<{ studentId: Types.ObjectId }[]>();

  if (memberships.length === 0) return [];

  const studentIds = memberships.map((m) => m.studentId);
  const activeUsers = await User.find({
    _id: { $in: studentIds },
    role: "student",
    status: "approved",
    schemaVersion: SCHEMA_VERSION,
  })
    .select("_id")
    .lean<{ _id: Types.ObjectId }[]>();

  return activeUsers.map((u) => u._id);
}

async function isApprovedUser(userId: Types.ObjectId, role: "teacher" | "student"): Promise<boolean> {
  const exists = await User.exists({
    _id: userId,
    role,
    status: "approved",
    schemaVersion: SCHEMA_VERSION,
  });
  return exists !== null;
}

/** An approved student who is still an approved member of the group: anyone else could not open the target. */
async function isActiveMember(studentId: Types.ObjectId, groupId: Types.ObjectId): Promise<boolean> {
  const member = await Membership.exists({ groupId, studentId, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION });
  return member !== null && (await isApprovedUser(studentId, "student"));
}

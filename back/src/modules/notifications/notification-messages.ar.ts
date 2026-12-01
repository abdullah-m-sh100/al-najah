import type { NotificationType } from "./notification.constants.js";

/**
 * The Arabic catalogue of the nine in-app notification messages (Sprint 7 contract §6; Sprint 1 §12 L-6).
 *
 * `AC-LANG-05` names THIS EXACT FILE as the one place outside `modules/mail/` where back/src may hold Arabic
 * (docs/ac-lang-05-localization-exception.md). It holds message templates only: no logic, identifiers or data access.
 * The three Q&A messages accept the group name only, so a private thread title or message cannot be handed to them
 * (contract §10.1). Changing a text is a product change; `tests/notification-messages.test.ts` pins every one.
 */
export interface NotificationMessage {
  title: string;
  body: string;
}

type InGroup = { groupName: string };
type ItemInGroup = InGroup & { itemTitle: string };

export const NOTIFICATION_MESSAGES_AR = {
  announcement_published: ({ itemTitle, groupName }: ItemInGroup): NotificationMessage => ({
    title: `إعلان جديد: ${itemTitle}`,
    body: `نشر المعلم إعلاناً جديداً في مجموعة ${groupName}`,
  }),
  lesson_published: ({ itemTitle, groupName }: ItemInGroup): NotificationMessage => ({
    title: `درس جديد: ${itemTitle}`,
    body: `أضاف المعلم درساً جديداً إلى مجموعة ${groupName}`,
  }),
  quiz_published: ({ itemTitle, groupName }: ItemInGroup): NotificationMessage => ({
    title: `اختبار جديد: ${itemTitle}`,
    body: `أصبح الاختبار متاحاً الآن في مجموعة ${groupName}`,
  }),
  assignment_published: ({ itemTitle, groupName }: ItemInGroup): NotificationMessage => ({
    title: `واجب جديد: ${itemTitle}`,
    body: `تم نشر واجب جديد في مجموعة ${groupName}`,
  }),
  assignment_graded: ({ itemTitle, groupName }: ItemInGroup): NotificationMessage => ({
    title: `تم تصحيح الواجب: ${itemTitle}`,
    body: `قام المعلم برصد درجتك وملاحظاته على الواجب في مجموعة ${groupName}`,
  }),
  qa_reply_received: ({ groupName }: InGroup): NotificationMessage => ({
    title: "رد المعلم على استفسارك",
    body: `يوجد رد جديد من المعلم في مجموعة ${groupName}`,
  }),
  membership_approved: ({ groupName }: InGroup): NotificationMessage => ({
    title: "تم قبول انضمامك للمجموعة",
    body: `وافق المعلم على انضمامك إلى مجموعة ${groupName}`,
  }),
  qa_thread_created: ({ groupName }: InGroup): NotificationMessage => ({
    title: "لديك استفسار جديد",
    body: `وصلك استفسار جديد في مجموعة ${groupName}`,
  }),
  qa_student_replied: ({ groupName }: InGroup): NotificationMessage => ({
    title: "يوجد رد جديد على استفسار",
    body: `أضاف الطالب ردًا جديدًا على استفسار في مجموعة ${groupName}`,
  }),
} satisfies Record<NotificationType, (args: never) => NotificationMessage>;

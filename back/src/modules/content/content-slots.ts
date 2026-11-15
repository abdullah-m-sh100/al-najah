import type { Types } from "mongoose";

import { logger } from "../../utils/logger.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { CONTENT_LIMITS, CONTENT_SCHEMA_VERSION, CONTENT_SLOT_GRACE_MS } from "./content.constants.js";
import { attachmentLimitReached, lessonLimitReached, lessonNotFound, groupNotFound } from "./content.errors.js";
import { LessonAttachment } from "./models/lesson-attachment.model.js";
import { Lesson } from "./models/lesson.model.js";

/**
 * Atomic quotas on a standalone MongoDB (contract §5) — the bounded-slots pattern of Sprint 3's group seats, applied to
 * NEW fields (the seat algorithm itself is untouched):
 *
 *  - lessons: `groups.content.lessonSlots` (≤ 300). A lesson's slot is pushed BEFORE the lesson is inserted, by one
 *    conditional update that only matches while position 300 is empty; the same update hands out the position
 *    (`lessonSeq`) and bumps `orderVersion`.
 *  - attachments: `lessons.attachmentSlots` (≤ 10), the same way, before the attachment is inserted.
 *
 * INVARIANT: every non-deleted lesson / non-failed, non-deleted attachment holds a slot. Every failure therefore leaves
 * at most an EXTRA slot (a stricter quota, never a higher one). Extra slots are reclaimed when a quota looks full: a slot
 * whose record is deleted/failed at once, a slot whose record does not exist only after a grace period (a creation in
 * flight takes milliseconds), with pulls conditional on `reservedAt`. Native-driver updates on purpose: Mongoose's cast of
 * `$pull` conditions on subdocument arrays drops clauses (found in Sprint 3).
 */

const groups = () => Group.collection;
const lessons = () => Lesson.collection;

type SlotDoc = { content?: { lessonSlots?: Array<{ id: Types.ObjectId; reservedAt: Date }>; lessonSeq?: number } };

/** Reserves a lesson slot in an OWNED group; returns the new lesson's position. */
export async function reserveLessonSlot(groupId: Types.ObjectId, teacherId: Types.ObjectId, lessonId: Types.ObjectId, at: Date): Promise<number> {
  const attempt = async () =>
    groups().findOneAndUpdate(
      {
        _id: groupId,
        teacherId,
        schemaVersion: GROUP_SCHEMA_VERSION,
        "content.lessonSlots.id": { $ne: lessonId },
        [`content.lessonSlots.${CONTENT_LIMITS.lessonsPerGroup - 1}`]: { $exists: false },
      },
      { $push: { "content.lessonSlots": { id: lessonId, reservedAt: at } }, $inc: { "content.lessonSeq": 1, "content.orderVersion": 1 } } as never,
      { returnDocument: "after", projection: { "content.lessonSeq": 1 } },
    ) as Promise<SlotDoc | null>;

  let updated = await attempt();
  if (!updated) {
    if ((await Group.exists({ _id: groupId, teacherId, schemaVersion: GROUP_SCHEMA_VERSION })) === null) throw groupNotFound();
    if ((await reclaimStaleLessonSlots(groupId, at)) > 0) updated = await attempt();
    if (!updated) {
      logger.info(`content.lesson_limit_reached groupId=${groupId.toString()}`);
      throw lessonLimitReached();
    }
  }
  return updated.content?.lessonSeq ?? 1;
}

/** Releases a lesson slot (after a failed insert or a soft delete). Never throws: a failure leaves an extra slot. */
export async function releaseLessonSlot(groupId: Types.ObjectId, lessonId: Types.ObjectId, reason: string): Promise<void> {
  try {
    await groups().updateOne({ _id: groupId }, { $pull: { "content.lessonSlots": { id: lessonId } }, $inc: { "content.orderVersion": 1 } } as never);
  } catch (error) {
    logger.error(`content.lesson_slot_release_failed groupId=${groupId.toString()} lessonId=${lessonId.toString()} reason=${reason} error=${error instanceof Error ? error.name : "unknown"}`);
  }
}

export async function reclaimStaleLessonSlots(groupId: Types.ObjectId, at: Date): Promise<number> {
  const group = (await groups().findOne({ _id: groupId }, { projection: { "content.lessonSlots": 1 } })) as SlotDoc | null;
  const slots = group?.content?.lessonSlots ?? [];
  if (slots.length === 0) return 0;
  const cutoff = new Date(at.getTime() - CONTENT_SLOT_GRACE_MS);
  const found = await Lesson.find({ _id: { $in: slots.map((s) => s.id) }, schemaVersion: CONTENT_SCHEMA_VERSION }).select("status").lean<Array<{ _id: Types.ObjectId; status: string }>>();
  const byId = new Map(found.map((l) => [l._id.toString(), l.status]));
  const deleted = slots.filter((s) => byId.get(s.id.toString()) === "deleted").map((s) => s.id);
  const missingOld = slots.filter((s) => !byId.has(s.id.toString()) && s.reservedAt < cutoff).map((s) => s.id);
  let removed = 0;
  if (deleted.length > 0) {
    const r = await groups().updateOne({ _id: groupId }, { $pull: { "content.lessonSlots": { id: { $in: deleted } } } } as never);
    if (r.modifiedCount > 0) removed += deleted.length;
  }
  if (missingOld.length > 0) {
    const r = await groups().updateOne({ _id: groupId }, { $pull: { "content.lessonSlots": { id: { $in: missingOld }, reservedAt: { $lt: cutoff } } } } as never);
    if (r.modifiedCount > 0) removed += missingOld.length;
  }
  if (removed > 0) logger.warn(`content.stale_lesson_slots_reclaimed groupId=${groupId.toString()} count=${removed}`);
  return removed;
}

type LessonSlotDoc = { attachmentSlots?: Array<{ id: Types.ObjectId; reservedAt: Date }>; attachmentSeq?: number };

/** Reserves an attachment slot on an OWNED, non-deleted lesson; returns the attachment's position. */
export async function reserveAttachmentSlot(lessonId: Types.ObjectId, teacherId: Types.ObjectId, attachmentId: Types.ObjectId, at: Date): Promise<number> {
  const attempt = async () =>
    lessons().findOneAndUpdate(
      {
        _id: lessonId,
        teacherId,
        schemaVersion: CONTENT_SCHEMA_VERSION,
        status: { $in: ["draft", "published"] },
        "attachmentSlots.id": { $ne: attachmentId },
        [`attachmentSlots.${CONTENT_LIMITS.attachmentsPerLesson - 1}`]: { $exists: false },
      },
      { $push: { attachmentSlots: { id: attachmentId, reservedAt: at } }, $inc: { attachmentSeq: 1 } } as never,
      { returnDocument: "after", projection: { attachmentSeq: 1 } },
    ) as Promise<LessonSlotDoc | null>;

  let updated = await attempt();
  if (!updated) {
    const exists = await Lesson.exists({ _id: lessonId, teacherId, schemaVersion: CONTENT_SCHEMA_VERSION, status: { $in: ["draft", "published"] } });
    if (exists === null) throw lessonNotFound();
    if ((await reclaimStaleAttachmentSlots(lessonId, at)) > 0) updated = await attempt();
    if (!updated) throw attachmentLimitReached();
  }
  return updated.attachmentSeq ?? 1;
}

export async function releaseAttachmentSlot(lessonId: Types.ObjectId, attachmentId: Types.ObjectId, reason: string): Promise<void> {
  try {
    await lessons().updateOne({ _id: lessonId }, { $pull: { attachmentSlots: { id: attachmentId } } } as never);
  } catch (error) {
    logger.error(`content.attachment_slot_release_failed lessonId=${lessonId.toString()} attachmentId=${attachmentId.toString()} reason=${reason} error=${error instanceof Error ? error.name : "unknown"}`);
  }
}

export async function reclaimStaleAttachmentSlots(lessonId: Types.ObjectId, at: Date): Promise<number> {
  const lesson = (await lessons().findOne({ _id: lessonId }, { projection: { attachmentSlots: 1 } })) as LessonSlotDoc | null;
  const slots = lesson?.attachmentSlots ?? [];
  if (slots.length === 0) return 0;
  const cutoff = new Date(at.getTime() - CONTENT_SLOT_GRACE_MS);
  const found = await LessonAttachment.find({ _id: { $in: slots.map((s) => s.id) }, schemaVersion: CONTENT_SCHEMA_VERSION }).select("status").lean<Array<{ _id: Types.ObjectId; status: string }>>();
  const byId = new Map(found.map((a) => [a._id.toString(), a.status]));
  const finished = slots.filter((s) => ["deleted", "failed"].includes(byId.get(s.id.toString()) ?? "")).map((s) => s.id);
  const missingOld = slots.filter((s) => !byId.has(s.id.toString()) && s.reservedAt < cutoff).map((s) => s.id);
  let removed = 0;
  if (finished.length > 0) {
    const r = await lessons().updateOne({ _id: lessonId }, { $pull: { attachmentSlots: { id: { $in: finished } } } } as never);
    if (r.modifiedCount > 0) removed += finished.length;
  }
  if (missingOld.length > 0) {
    const r = await lessons().updateOne({ _id: lessonId }, { $pull: { attachmentSlots: { id: { $in: missingOld }, reservedAt: { $lt: cutoff } } } } as never);
    if (r.modifiedCount > 0) removed += missingOld.length;
  }
  if (removed > 0) logger.warn(`content.stale_attachment_slots_reclaimed lessonId=${lessonId.toString()} count=${removed}`);
  return removed;
}

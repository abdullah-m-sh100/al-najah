import mongoose, { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { SCHEMA_VERSION } from "../auth/auth.constants.js";
import { User } from "../auth/models/user.model.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { MEMBERSHIP_SCHEMA_VERSION } from "../memberships/membership.constants.js";
import { Membership } from "../memberships/models/membership.model.js";
import { REQUIRED_CONTENT_INDEXES } from "./content-indexes.js";
import { CONTENT_SCHEMA_VERSION, type LessonStatus } from "./content.constants.js";
import { groupNotFound, lessonNotFound } from "./content.errors.js";
import type { LessonLean } from "./content.mapper.js";
import { Lesson } from "./models/lesson.model.js";

/**
 * Content authorization (contract §2), evaluated on EVERY request from stored records only — never from request fields
 * and never cached:
 *  - teacher: the group's (or lesson's) `teacherId` equals the session user;
 *  - student: an `approved` membership for THAT group, and the group's owner is still an approved teacher (SAFE DEFAULT,
 *    consistent with the Sprint 3 rule that codes of a non-approved teacher's group are invalid).
 * Anything else is `404`, identical to "missing" — no disclosure of other groups, drafts or deleted items.
 * The role/approval part (`requireAuth → requireRole → requireApproved`) runs before, in the routers.
 */

export type GroupLean = { _id: Types.ObjectId; name: string; teacherId: Types.ObjectId };

export async function ownedGroup(teacherId: Types.ObjectId, groupId: string): Promise<GroupLean> {
  const group = await Group.findOne({ _id: new Types.ObjectId(groupId), teacherId, schemaVersion: GROUP_SCHEMA_VERSION }).select("name teacherId").lean<GroupLean>();
  if (!group) throw groupNotFound();
  return group;
}

const LIVE = { $in: ["draft", "published"] as LessonStatus[] };

export async function ownedLesson(teacherId: Types.ObjectId, lessonId: string): Promise<LessonLean> {
  const lesson = await Lesson.findOne({ _id: new Types.ObjectId(lessonId), teacherId, schemaVersion: CONTENT_SCHEMA_VERSION, status: LIVE }).lean<LessonLean>();
  if (!lesson) throw lessonNotFound();
  return lesson;
}

/** The group a student may read, or `null`. */
export async function studentReadableGroup(studentId: Types.ObjectId, groupId: Types.ObjectId): Promise<GroupLean | null> {
  const [membership, group] = await Promise.all([
    Membership.exists({ groupId, studentId, status: "approved", schemaVersion: MEMBERSHIP_SCHEMA_VERSION }),
    Group.findOne({ _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION }).select("name teacherId").lean<GroupLean>(),
  ]);
  if (membership === null || !group) return null;
  const owner = await User.exists({ _id: group.teacherId, role: "teacher", status: "approved", schemaVersion: SCHEMA_VERSION });
  return owner === null ? null : group;
}

export async function requireStudentGroup(studentId: Types.ObjectId, groupId: string): Promise<GroupLean> {
  const group = await studentReadableGroup(studentId, new Types.ObjectId(groupId));
  if (!group) throw groupNotFound();
  return group;
}

/** A published lesson the student may read (and its group), or `404`. */
export async function readableLesson(studentId: Types.ObjectId, lessonId: Types.ObjectId): Promise<{ lesson: LessonLean; group: GroupLean }> {
  const lesson = await Lesson.findOne({ _id: lessonId, schemaVersion: CONTENT_SCHEMA_VERSION, status: "published" }).lean<LessonLean>();
  if (!lesson) throw lessonNotFound();
  const group = await studentReadableGroup(studentId, lesson.groupId);
  if (!group) throw lessonNotFound();
  return { lesson, group };
}

/**
 * Index readiness (G-D-04 pattern): outside NODE_ENV=test nothing creates indexes, so content writes answer `503` until
 * `db:ensure-indexes --scope content` has run (owner-approved). The positive answer is cached per guard.
 */
export function createContentIndexGuard(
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
    for (const { collection, name } of REQUIRED_CONTENT_INDEXES) {
      if (!(await probe(collection, name))) {
        logger.error(`content.index_missing index=${collection}.${name} (run db:ensure-indexes --scope content after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Educational content is not available yet");
      }
    }
    confirmed = true;
  };
}

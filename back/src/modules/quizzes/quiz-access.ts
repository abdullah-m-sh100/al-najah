import mongoose, { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { studentReadableGroup, type GroupLean } from "../content/content-access.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { quizNotFound } from "./quiz.errors.js";
import { QUIZ_SCHEMA_VERSION } from "./quiz.constants.js";
import { REQUIRED_QUIZ_INDEXES } from "./quiz-indexes.js";
import { Quiz, type QuizLean } from "./models/quiz.model.js";

/**
 * Quiz authorization (contract §4), evaluated on EVERY request from stored records only — never from request fields and
 * never cached:
 *  - teacher: the quiz's (or its group's) `teacherId` equals the session user;
 *  - student: the quiz is `published`, the student's membership for THAT group is `approved`, and the group's owner is
 *    still an approved teacher (the Sprint 4 student rule, reused as is — `studentReadableGroup`).
 * Anything else is `404`, identical to "missing". The role/approval part (`requireAuth → requireRole → requireApproved`)
 * runs before, in the routers; an administrator never reaches these routes (403).
 */

export async function ownedQuiz(teacherId: Types.ObjectId, quizId: string): Promise<QuizLean> {
  const quiz = await Quiz.findOne({ _id: new Types.ObjectId(quizId), teacherId, schemaVersion: QUIZ_SCHEMA_VERSION }).lean<QuizLean>();
  if (!quiz) throw quizNotFound();
  return quiz;
}

/** A published quiz the student may read (and its group), or `404`. */
export async function readableQuiz(studentId: Types.ObjectId, quizId: string): Promise<{ quiz: QuizLean; group: GroupLean }> {
  const quiz = await Quiz.findOne({ _id: new Types.ObjectId(quizId), status: "published", schemaVersion: QUIZ_SCHEMA_VERSION }).lean<QuizLean>();
  if (!quiz) throw quizNotFound();
  const group = await studentReadableGroup(studentId, quiz.groupId);
  if (!group) throw quizNotFound();
  return { quiz, group };
}

/**
 * Q-12 (contract §3): quizzes are Group-based and carry no `workspaceId`. A group that ALREADY has a workspace association
 * cannot be validated (no Workspace model exists before P3), so it fails closed instead of being trusted.
 */
export async function groupHasWorkspace(groupId: Types.ObjectId): Promise<boolean> {
  const group = await Group.findOne({ _id: groupId, schemaVersion: GROUP_SCHEMA_VERSION }).select("workspaceId").lean<{ workspaceId?: unknown }>();
  return group?.workspaceId !== undefined && group.workspaceId !== null;
}

/**
 * Index readiness (G-D-04 pattern): outside NODE_ENV=test nothing creates indexes, so quiz writes that need them answer
 * `503` until `db:ensure-indexes --scope quizzes` has run (separate owner approval). The positive answer is cached.
 */
export function createQuizIndexGuard(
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
    for (const { collection, name } of REQUIRED_QUIZ_INDEXES) {
      if (!(await probe(collection, name))) {
        logger.error(`quizzes.index_missing index=${collection}.${name} (run db:ensure-indexes --scope quizzes after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Quizzes are not available yet");
      }
    }
    confirmed = true;
  };
}

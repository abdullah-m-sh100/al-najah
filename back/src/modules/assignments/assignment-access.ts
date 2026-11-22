import mongoose, { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { studentReadableGroup, type GroupLean } from "../content/content-access.js";
import { ASSIGNMENT_SCHEMA_VERSION } from "./assignment.constants.js";
import { assignmentNotFound } from "./assignment.errors.js";
import { REQUIRED_ASSIGNMENT_INDEXES } from "./assignment-indexes.js";
import { Assignment, type AssignmentLean } from "./models/assignment.model.js";

/**
 * Assignment authorization (contract §5), evaluated on EVERY request from stored records only — never from request
 * fields and never cached:
 *  - teacher: the assignment's `teacherId` equals the session user;
 *  - student: the assignment is `published`, the student's membership for THAT group is `approved`, and the group's
 *    owner is still an approved teacher (the Sprint 4 rule, reused as is — `studentReadableGroup`).
 * Anything else is `404`, identical to "missing". The role/approval part runs before, in the routers; an administrator
 * never reaches these routes (403).
 */

export async function ownedAssignment(teacherId: Types.ObjectId, assignmentId: string): Promise<AssignmentLean> {
  const found = await Assignment.findOne({ _id: new Types.ObjectId(assignmentId), teacherId, schemaVersion: ASSIGNMENT_SCHEMA_VERSION }).lean<AssignmentLean>();
  if (!found) throw assignmentNotFound();
  return found;
}

/** A published assignment the student may read (and its group), or `404`. */
export async function readableAssignment(studentId: Types.ObjectId, assignmentId: string): Promise<{ assignment: AssignmentLean; group: GroupLean }> {
  const assignment = await Assignment.findOne({ _id: new Types.ObjectId(assignmentId), status: "published", schemaVersion: ASSIGNMENT_SCHEMA_VERSION }).lean<AssignmentLean>();
  if (!assignment) throw assignmentNotFound();
  const group = await studentReadableGroup(studentId, assignment.groupId);
  if (!group) throw assignmentNotFound();
  return { assignment, group };
}

/**
 * Index readiness (G-D-04 pattern): outside NODE_ENV=test nothing creates indexes, so the writes that need them answer
 * `503` until `db:ensure-indexes --scope assignments` has run (separate owner approval). The positive answer is cached.
 */
export function createAssignmentIndexGuard(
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
    for (const { collection, name } of REQUIRED_ASSIGNMENT_INDEXES) {
      if (!(await probe(collection, name))) {
        logger.error(`assignments.index_missing index=${collection}.${name} (run db:ensure-indexes --scope assignments after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Assignments are not available yet");
      }
    }
    confirmed = true;
  };
}

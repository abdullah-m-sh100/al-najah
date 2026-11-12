import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { TeacherProfile } from "../auth/models/teacher-profile.model.js";
import { isDuplicateKeyError } from "../auth/registration.repository.js";
import { GROUP_CODE_MAX_ATTEMPTS, GROUP_SCHEMA_VERSION } from "./group.constants.js";
import { generateGroupCode } from "./group-code.js";
import { toTeacherGroup, type GroupSource, type TeacherGroupDto } from "./group.mapper.js";
import type { CreateGroupInput, ListGroupsQuery } from "./groups.schemas.js";
import { Group } from "./models/group.model.js";

/**
 * Teacher groups (Sprint 3 contract §A–§B, §K). Every query is scoped by the AUTHENTICATED teacher's id — the owner
 * is never taken from the request — and by `schemaVersion`. A group of another teacher is indistinguishable from a
 * missing one (`404 NOT_FOUND`).
 *
 * CODE UNIQUENESS. The unique index `code_1` is the guarantee. `create` inserts once per attempt with a fresh random
 * code; only a duplicate-key error ON THE CODE INDEX is retried (up to GROUP_CODE_MAX_ATTEMPTS in total), with a new
 * code. Any other error — another duplicate key, a lost connection, a validation failure — is not retried. One request
 * creates at most one group (the insert either fails or succeeds; a retry happens only after a failed insert). Two
 * independent requests create two groups: there is no idempotency key (documented, §K).
 */

export interface TeacherGroupsService {
  create(teacherId: Types.ObjectId, input: CreateGroupInput): Promise<TeacherGroupDto>;
  list(teacherId: Types.ObjectId, query: ListGroupsQuery): Promise<{
    groups: TeacherGroupDto[];
    pagination: { page: number; pageSize: number; total: number; totalPages: number };
  }>;
  get(teacherId: Types.ObjectId, groupId: string): Promise<TeacherGroupDto>;
}

export interface TeacherGroupsServiceOptions {
  /** Injectable for deterministic collision tests; defaults to the crypto generator. */
  generateCode?: () => string;
  maxAttempts?: number;
}

const OWNED = (teacherId: Types.ObjectId) => ({ teacherId, schemaVersion: GROUP_SCHEMA_VERSION });
const FIELDS = "name description code createdAt updatedAt";

const isCodeCollision = (error: unknown): boolean =>
  isDuplicateKeyError(error) && Object.keys((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {}).includes("code");

export function createTeacherGroupsService(options: TeacherGroupsServiceOptions = {}): TeacherGroupsService {
  const generate = options.generateCode ?? (() => generateGroupCode());
  const maxAttempts = options.maxAttempts ?? GROUP_CODE_MAX_ATTEMPTS;
  let codeIndexConfirmed = false;

  /**
   * The code invariant lives in the unique index `code_1`. Outside NODE_ENV=test nothing creates indexes by itself
   * (Sprint 1 R-DB4): until `db:ensure-indexes --scope groups` has run (owner-approved), an insert would silently
   * create a `groups` collection WITHOUT the index. So creation is refused until the index is seen once; the positive
   * answer is cached for the life of the process.
   */
  async function requireCodeIndex(): Promise<void> {
    if (codeIndexConfirmed) return;
    let present = false;
    try {
      present = await Group.collection.indexExists("code_1");
    } catch {
      present = false; // e.g. the collection does not exist yet
    }
    if (!present) {
      logger.error("groups.index_missing index=code_1 (run db:ensure-indexes --scope groups after owner approval)");
      throw new AppError(503, "SERVICE_UNAVAILABLE", "Groups are not available yet");
    }
    codeIndexConfirmed = true;
  }

  return {
    async create(teacherId, input) {
      await requireCodeIndex();
      // Sprint 1 invariant I-1: an approved teacher always has a profile. If it is missing the account is damaged:
      // refuse (nothing written) instead of creating groups for it.
      if ((await TeacherProfile.exists({ userId: teacherId })) === null) {
        logger.error(`groups.integrity.missing_profile teacherId=${teacherId.toString()}`);
        throw new AppError(409, "TEACHER_PROFILE_MISSING", "The teacher's profile is missing; no group can be created");
      }

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const code = generate();
        try {
          const created = await Group.create({ teacherId, name: input.name, description: input.description, code });
          logger.info(`groups.created groupId=${created._id.toString()} teacherId=${teacherId.toString()} attempts=${attempt}`);
          return toTeacherGroup(created);
        } catch (error) {
          if (!isCodeCollision(error)) throw error; // not a code collision: never retried as one
          logger.warn(`groups.code_collision teacherId=${teacherId.toString()} attempt=${attempt}`);
        }
      }
      // ~1.1e12 codes: exhaustion means a broken generator or an extraordinary state, not bad luck.
      logger.error(`groups.code_exhausted teacherId=${teacherId.toString()} attempts=${maxAttempts}`);
      throw new Error("No unique group code could be generated");
    },

    async list(teacherId, { page, pageSize }) {
      const filter = OWNED(teacherId);
      const [total, groups] = await Promise.all([
        Group.countDocuments(filter),
        Group.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .select(FIELDS)
          .lean<GroupSource[]>(),
      ]);
      return { groups: groups.map(toTeacherGroup), pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
    },

    async get(teacherId, groupId) {
      const group = await Group.findOne({ _id: new Types.ObjectId(groupId), ...OWNED(teacherId) })
        .select(FIELDS)
        .lean<GroupSource>();
      if (!group) throw new AppError(404, "NOT_FOUND", "Group not found");
      return toTeacherGroup(group);
    },
  };
}

import type { Types } from "mongoose";

import { COLLECTIONS, SCHEMA_VERSION } from "../auth/auth.constants.js";
import { GROUP_SCHEMA_VERSION } from "./group.constants.js";
import { normalizeGroupCode } from "./group-code.js";
import { Group } from "./models/group.model.js";

/** What a student-side code lookup may know about a group. Never returned to the client as such. */
export interface JoinableGroup {
  id: Types.ObjectId;
  teacherId: Types.ObjectId;
  name: string;
}

/**
 * Resolves a code typed by a student (Sprint 3 contract §B, §P.3; plan §7). Normalisation of §B, then ONE exact,
 * indexed lookup (`code_1`) that also requires the owning teacher to be a current, approved Sprint 1 teacher. A
 * malformed code, an unknown code and a group whose owner is no longer approved all give `null`, which callers answer
 * with the same generic `INVALID_GROUP_CODE`. There is no partial match, prefix search or listing.
 */
export async function findJoinableGroup(rawCode: string): Promise<JoinableGroup | null> {
  const code = normalizeGroupCode(rawCode);
  if (code === null) return null;
  const [found] = await Group.aggregate<{ _id: Types.ObjectId; teacherId: Types.ObjectId; name: string; owner: unknown[] }>([
    { $match: { code, schemaVersion: GROUP_SCHEMA_VERSION } },
    { $limit: 1 },
    {
      $lookup: {
        from: COLLECTIONS.users,
        let: { teacherId: "$teacherId" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$teacherId"] }, role: "teacher", status: "approved", schemaVersion: SCHEMA_VERSION } },
          { $project: { _id: 1 } },
        ],
        as: "owner",
      },
    },
    { $project: { teacherId: 1, name: 1, owner: 1 } },
  ]);
  if (!found || found.owner.length === 0) return null;
  return { id: found._id, teacherId: found.teacherId, name: found.name };
}

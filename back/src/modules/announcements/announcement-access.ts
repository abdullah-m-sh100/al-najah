import mongoose, { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { studentReadableGroup, type GroupLean } from "../content/content-access.js";
import { GROUP_SCHEMA_VERSION } from "../groups/group.constants.js";
import { Group } from "../groups/models/group.model.js";
import { ANNOUNCEMENT_SCHEMA_VERSION } from "./announcement.constants.js";
import {
  announcementNotFound,
  announcementWorkspaceUnsupported,
} from "./announcement.errors.js";
import { REQUIRED_ANNOUNCEMENT_INDEXES } from "./announcement-indexes.js";
import { Announcement, type AnnouncementLean } from "./models/announcement.model.js";

export type GroupWithWorkspace = GroupLean & { workspaceId?: Types.ObjectId | null };

/** Checks group ownership for announcements and fails closed if group has a workspace association (S7-04). */
export async function ownedGroupForAnnouncement(
  teacherId: Types.ObjectId,
  groupId: string,
): Promise<GroupLean> {
  const group = await Group.findOne({
    _id: new Types.ObjectId(groupId),
    teacherId,
    schemaVersion: GROUP_SCHEMA_VERSION,
  })
    .select("name teacherId workspaceId")
    .lean<GroupWithWorkspace>();

  if (!group) throw announcementNotFound();
  if (group.workspaceId != null) throw announcementWorkspaceUnsupported();
  return group;
}

export async function ownedAnnouncement(
  teacherId: Types.ObjectId,
  announcementId: string,
): Promise<AnnouncementLean> {
  const found = await Announcement.findOne({
    _id: new Types.ObjectId(announcementId),
    teacherId,
    deletedAt: null,
    schemaVersion: ANNOUNCEMENT_SCHEMA_VERSION,
  }).lean<AnnouncementLean>();

  if (!found) throw announcementNotFound();
  return found;
}

export async function readableAnnouncement(
  studentId: Types.ObjectId,
  announcementId: string,
): Promise<{ announcement: AnnouncementLean; group: GroupLean }> {
  const announcement = await Announcement.findOne({
    _id: new Types.ObjectId(announcementId),
    status: "published",
    deletedAt: null,
    schemaVersion: ANNOUNCEMENT_SCHEMA_VERSION,
  }).lean<AnnouncementLean>();

  if (!announcement) throw announcementNotFound();

  const group = await studentReadableGroup(studentId, announcement.groupId);
  if (!group) throw announcementNotFound();

  return { announcement, group };
}

export function createAnnouncementIndexGuard(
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
    for (const req of REQUIRED_ANNOUNCEMENT_INDEXES) {
      const exists = await probe(req.collection, req.name);
      if (!exists) {
        logger.error(`announcements.index_missing index=${req.collection}.${req.name} (run db:ensure-indexes --scope announcements after owner approval)`);
        throw new AppError(503, "SERVICE_UNAVAILABLE", "Announcements are not available yet");
      }
    }
    confirmed = true;
  };
}

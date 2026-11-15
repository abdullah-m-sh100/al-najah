import type { Types } from "mongoose";

import { Group } from "../groups/models/group.model.js";
import { reclaimStaleAttachmentSlots, reclaimStaleLessonSlots } from "./content-slots.js";
import type { ContentStorage } from "./content-storage.js";
import { CONTENT_SCHEMA_VERSION, ORPHAN_FILE_GRACE_MS, PDF_RETENTION_MS, UPLOAD_STALE_MS } from "./content.constants.js";
import { LessonAttachment } from "./models/lesson-attachment.model.js";
import { Lesson } from "./models/lesson.model.js";

/**
 * `npm run content:cleanup` core (contract §10). DRY RUN unless `execute`. Bounded (`maxActions`), idempotent (every
 * write is conditional and every file removal tolerates a missing file), auditable (the report lists ids and counts,
 * never names or paths). It can never remove the file of a `ready` attachment:
 *
 *  1. stale uploads: `uploading` older than 1 h → `failed` (conditional on still `uploading`), slot freed, temp removed;
 *  2. attachments of lessons deleted longer than the retention period that are still `ready` (a failed bookkeeping
 *     write at deletion) → `deleted` with the lesson's `deletedAt`;
 *  3. expired files: `deleted` / `failed` attachments older than 30 days with a file → claimed (`fileRemovedAt`, conditional
 *     on the status) THEN the file is removed — a crash between the two leaves a file whose record says removed,
 *     which step 4 treats as an orphan;
 *  4. orphan files: final files with no record, or whose record says `fileRemovedAt`, older than 24 h → removed;
 *     temp files whose record is not `uploading`, older than 24 h → removed;
 *  5. stale quota slots of lessons and groups are reclaimed.
 */

export interface CleanupReport {
  mode: "dry-run" | "execute";
  staleUploads: string[];
  orphanedReadyAttachments: string[];
  expiredFiles: string[];
  orphanFiles: number;
  orphanTempFiles: number;
  reclaimedSlots: number;
  truncated: boolean;
}

export interface CleanupOptions {
  storage: ContentStorage;
  now: Date;
  execute: boolean;
  maxActions?: number;
}

type AttachmentRow = { _id: Types.ObjectId; lessonId: Types.ObjectId; status: string; pdf?: { storageKey?: string } | null; fileRemovedAt?: Date | null };

export async function runContentCleanup({ storage, now, execute, maxActions = 500 }: CleanupOptions): Promise<CleanupReport> {
  const report: CleanupReport = { mode: execute ? "execute" : "dry-run", staleUploads: [], orphanedReadyAttachments: [], expiredFiles: [], orphanFiles: 0, orphanTempFiles: 0, reclaimedSlots: 0, truncated: false };
  let budget = maxActions;
  const spend = (): boolean => {
    if (budget <= 0) {
      report.truncated = true;
      return false;
    }
    budget -= 1;
    return true;
  };
  const MINE = { schemaVersion: CONTENT_SCHEMA_VERSION };

  // 1. stale uploads
  const stale = await LessonAttachment.find({ ...MINE, kind: "pdf", status: "uploading", createdAt: { $lt: new Date(now.getTime() - UPLOAD_STALE_MS) } })
    .limit(maxActions)
    .select("lessonId pdf.storageKey")
    .lean<AttachmentRow[]>();
  for (const a of stale) {
    if (!spend()) break;
    report.staleUploads.push(a._id.toString());
    if (!execute) continue;
    const r = await LessonAttachment.updateOne({ _id: a._id, status: "uploading" }, { $set: { status: "failed", failedAt: now } });
    if (r.modifiedCount === 1 && a.pdf?.storageKey) await storage.removeTemp(a.pdf.storageKey);
  }

  // 2. ready attachments of lessons deleted long ago
  const cutoff = new Date(now.getTime() - PDF_RETENTION_MS);
  const oldDeleted = await Lesson.find({ ...MINE, status: "deleted", deletedAt: { $lt: cutoff } }).select("_id deletedAt").limit(maxActions).lean<Array<{ _id: Types.ObjectId; deletedAt: Date }>>();
  for (const lesson of oldDeleted) {
    const left = await LessonAttachment.find({ ...MINE, lessonId: lesson._id, status: { $in: ["ready", "uploading"] } }).select("_id").lean<Array<{ _id: Types.ObjectId }>>();
    for (const a of left) {
      if (!spend()) break;
      report.orphanedReadyAttachments.push(a._id.toString());
      if (execute) await LessonAttachment.updateOne({ _id: a._id, status: { $in: ["ready", "uploading"] } }, { $set: { status: "deleted", deletedAt: lesson.deletedAt } });
    }
  }

  // 3. expired files
  const expired = await LessonAttachment.find({
    ...MINE,
    kind: "pdf",
    fileRemovedAt: null,
    $or: [
      { status: "deleted", deletedAt: { $lt: cutoff } },
      { status: "failed", failedAt: { $lt: cutoff } },
    ],
  })
    .limit(maxActions)
    .select("pdf.storageKey status")
    .lean<AttachmentRow[]>();
  for (const a of expired) {
    if (!spend()) break;
    report.expiredFiles.push(a._id.toString());
    if (!execute || !a.pdf?.storageKey) continue;
    const claimed = await LessonAttachment.updateOne({ _id: a._id, status: { $in: ["deleted", "failed"] }, fileRemovedAt: null }, { $set: { fileRemovedAt: now } });
    if (claimed.modifiedCount === 1) {
      await storage.removeFinal(a.pdf.storageKey);
      await storage.removeTemp(a.pdf.storageKey);
    }
  }

  // 4. orphan files
  const graceCutoff = now.getTime() - ORPHAN_FILE_GRACE_MS;
  const finals = (await storage.listFinal()).filter((f) => f.mtime.getTime() < graceCutoff);
  if (finals.length > 0) {
    const records = await LessonAttachment.find({ "pdf.storageKey": { $in: finals.map((f) => f.key) } }).select("pdf.storageKey status fileRemovedAt").lean<AttachmentRow[]>();
    const keep = new Set(records.filter((r) => !r.fileRemovedAt).map((r) => r.pdf?.storageKey));
    for (const f of finals) {
      if (keep.has(f.key)) continue;
      if (!spend()) break;
      report.orphanFiles += 1;
      if (execute) await storage.removeFinal(f.key);
    }
  }
  const temps = (await storage.listTemp()).filter((f) => f.mtime.getTime() < graceCutoff);
  if (temps.length > 0) {
    const uploading = await LessonAttachment.find({ "pdf.storageKey": { $in: temps.map((f) => f.key) }, status: "uploading" }).select("pdf.storageKey").lean<AttachmentRow[]>();
    const keep = new Set(uploading.map((r) => r.pdf?.storageKey));
    for (const f of temps) {
      if (keep.has(f.key)) continue;
      if (!spend()) break;
      report.orphanTempFiles += 1;
      if (execute) await storage.removeTemp(f.key);
    }
  }

  // 5. stale quota slots
  if (execute) {
    const lessons = await Lesson.find({ ...MINE, "attachmentSlots.0": { $exists: true } }).select("_id").limit(maxActions).lean<Array<{ _id: Types.ObjectId }>>();
    for (const l of lessons) report.reclaimedSlots += await reclaimStaleAttachmentSlots(l._id, now);
    const groups = await Group.find({ "content.lessonSlots.0": { $exists: true } }).select("_id").limit(maxActions).lean<Array<{ _id: Types.ObjectId }>>();
    for (const g of groups) report.reclaimedSlots += await reclaimStaleLessonSlots(g._id, now);
  }
  return report;
}

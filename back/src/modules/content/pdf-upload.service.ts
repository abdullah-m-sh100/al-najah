import type { Readable } from "node:stream";

import { Types } from "mongoose";

import { AppError } from "../../utils/app-error.js";
import { logger } from "../../utils/logger.js";
import { systemClock, type Clock } from "../auth/clock.js";
import { isDuplicateKeyError } from "../auth/registration.repository.js";
import { createContentIndexGuard, ownedLesson } from "./content-access.js";
import { releaseAttachmentSlot, reserveAttachmentSlot } from "./content-slots.js";
import { UploadRejectedError, type ContentStorage } from "./content-storage.js";
import { CONTENT_LIMITS, CONTENT_SCHEMA_VERSION, MAX_CONCURRENT_UPLOADS_PER_TEACHER } from "./content.constants.js";
import {
  attachmentDuplicate,
  attachmentInvalidFile,
  attachmentNotFound,
  attachmentTooLarge,
  lessonNotFound,
  uploadIncomplete,
  uploadsBusy,
} from "./content.errors.js";
import { toAttachment, type AttachmentDto, type AttachmentLean } from "./content.mapper.js";
import { sanitizeOriginalName } from "./content.schemas.js";
import { LessonAttachment } from "./models/lesson-attachment.model.js";

/**
 * PDF upload (contract §8) — a bounded RAW-BINARY request (`Content-Type: application/pdf`, the body is the file); no
 * multipart parser. Standalone MongoDB: no transaction spans the record and the file, so the protocol is ordered so that
 * every interruption leaves either nothing visible or something `content:cleanup` repairs:
 *
 *   authorise (owned, non-deleted lesson) → declared size ≤ 20 MiB → per-teacher concurrency ≤ 2
 *   → reserve an attachment slot (atomic, ≤ 10)            [failure: nothing written]
 *   → insert the record `uploading` with a random key      [failure: slot released]
 *   → stream to `tmp/<key>.part` (bounded, hashed, %PDF- … %%EOF checked)   [failure: temp removed, record `failed`, slot released]
 *   → fsync + atomic rename to `pdf/<key>`                  [failure: temp removed, record `failed`, slot released]
 *   → ONE conditional update `uploading → ready` (+ size, sha256); the unique (lessonId, sha256 | ready) index refuses a
 *     second copy of the same PDF in the lesson            [duplicate / lesson deleted meanwhile: file removed, record `failed`]
 *
 * Only `ready` records are ever served, so a reader never sees a partial file. A crash mid-way leaves an `uploading`
 * record and/or a temp file: `content:cleanup` marks records older than an hour `failed`, frees their slots and removes
 * the temp files.
 */

export interface PdfUploadInput {
  teacherId: Types.ObjectId;
  lessonId: string;
  title: string;
  fileName: string | undefined;
  declaredLength: number | null;
  body: Readable;
}

export interface PdfUploadService {
  upload(input: PdfUploadInput): Promise<AttachmentDto>;
  /** The PDF attachment a teacher may open (own, ready, lesson not deleted). */
  pdfForTeacher(teacherId: Types.ObjectId, attachmentId: string): Promise<AttachmentLean>;
}

export interface PdfUploadServiceOptions {
  storage: ContentStorage;
  now?: Clock;
  ensureIndexes?: () => Promise<void>;
  maxBytes?: number;
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "unknown");

export function createPdfUploadService(options: PdfUploadServiceOptions): PdfUploadService {
  const now = options.now ?? systemClock;
  const ensureIndexes = options.ensureIndexes ?? createContentIndexGuard();
  const maxBytes = options.maxBytes ?? CONTENT_LIMITS.pdfMaxBytes;
  const storage = options.storage;
  const active = new Map<string, number>();

  async function markFailed(attachmentId: Types.ObjectId, lessonId: Types.ObjectId, reason: string): Promise<void> {
    try {
      await LessonAttachment.updateOne({ _id: attachmentId, status: "uploading" }, { $set: { status: "failed", failedAt: now() } });
    } catch (error) {
      // The record stays `uploading`; content:cleanup marks it failed after an hour.
      logger.error(`content.upload_mark_failed_failed attachmentId=${attachmentId.toString()} error=${errorName(error)}`);
    }
    await releaseAttachmentSlot(lessonId, attachmentId, reason);
  }

  return {
    async upload({ teacherId, lessonId, title, fileName, declaredLength, body }) {
      await ensureIndexes();
      if (declaredLength !== null && declaredLength > maxBytes) throw attachmentTooLarge();
      const owner = teacherId.toString();
      if ((active.get(owner) ?? 0) >= MAX_CONCURRENT_UPLOADS_PER_TEACHER) throw uploadsBusy();
      active.set(owner, (active.get(owner) ?? 0) + 1);
      try {
        const lesson = await ownedLesson(teacherId, lessonId);
        const attachmentId = new Types.ObjectId();
        const position = await reserveAttachmentSlot(lesson._id, teacherId, attachmentId, now());
        const storageKey = storage.newKey();
        try {
          await LessonAttachment.create({
            _id: attachmentId,
            lessonId: lesson._id,
            groupId: lesson.groupId,
            teacherId,
            kind: "pdf",
            title,
            position,
            status: "uploading",
            pdf: { storageKey, originalName: sanitizeOriginalName(fileName, title), sizeBytes: null, sha256: null, mimeType: "application/pdf" },
            video: null,
            schemaVersion: CONTENT_SCHEMA_VERSION,
          });
        } catch (error) {
          await releaseAttachmentSlot(lesson._id, attachmentId, "insert_failed");
          throw error;
        }

        let info;
        try {
          info = await storage.writeTemp(storageKey, body, maxBytes);
        } catch (error) {
          await markFailed(attachmentId, lesson._id, "write_failed");
          if (error instanceof UploadRejectedError) {
            if (error.reason === "too_large") throw attachmentTooLarge();
            if (error.reason === "invalid_pdf") throw attachmentInvalidFile();
            throw uploadIncomplete();
          }
          if (error instanceof AppError) throw error;
          // A client that disconnects mid-upload ends here (aborted stream).
          logger.warn(`content.upload_interrupted attachmentId=${attachmentId.toString()} error=${errorName(error)}`);
          throw uploadIncomplete();
        }

        try {
          await storage.finalize(storageKey);
        } catch (error) {
          await storage.removeTemp(storageKey).catch(() => undefined);
          await markFailed(attachmentId, lesson._id, "finalize_failed");
          logger.error(`content.upload_finalize_failed attachmentId=${attachmentId.toString()} error=${errorName(error)}`);
          throw new AppError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
        }

        let ready: AttachmentLean | null;
        try {
          ready = await LessonAttachment.findOneAndUpdate(
            { _id: attachmentId, status: "uploading" },
            { $set: { status: "ready", "pdf.sizeBytes": info.sizeBytes, "pdf.sha256": info.sha256 } },
            { returnDocument: "after" },
          ).lean<AttachmentLean>();
        } catch (error) {
          await storage.removeFinal(storageKey).catch(() => undefined);
          await markFailed(attachmentId, lesson._id, isDuplicateKeyError(error) ? "duplicate" : "ready_failed");
          if (isDuplicateKeyError(error)) throw attachmentDuplicate();
          throw error;
        }
        if (!ready) {
          // The lesson was deleted while uploading (its attachments became `deleted`): never served; remove the file.
          await storage.removeFinal(storageKey).catch(() => undefined);
          await LessonAttachment.updateOne({ _id: attachmentId }, { $set: { fileRemovedAt: now() } }).catch(() => undefined);
          throw lessonNotFound();
        }
        logger.info(`content.pdf_uploaded attachmentId=${attachmentId.toString()} lessonId=${lesson._id.toString()} bytes=${info.sizeBytes}`);
        return toAttachment(ready);
      } finally {
        const left = (active.get(owner) ?? 1) - 1;
        if (left <= 0) active.delete(owner);
        else active.set(owner, left);
      }
    },

    async pdfForTeacher(teacherId, attachmentId) {
      const attachment = await LessonAttachment.findOne({ _id: new Types.ObjectId(attachmentId), teacherId, schemaVersion: CONTENT_SCHEMA_VERSION, kind: "pdf", status: "ready" }).lean<AttachmentLean>();
      if (!attachment) throw attachmentNotFound();
      try {
        await ownedLesson(teacherId, attachment.lessonId.toString());
      } catch {
        throw attachmentNotFound();
      }
      return attachment;
    },
  };
}

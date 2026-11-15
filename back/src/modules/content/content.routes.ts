import { Router, type Request, type RequestHandler, type Response } from "express";
import type { Types } from "mongoose";

import { env } from "../../config/env.js";
import { createRateLimiter, authenticatedUserKey } from "../../middlewares/rate-limit.js";
import { sendError, sendSuccess } from "../../utils/api-response.js";
import { logger } from "../../utils/logger.js";
import { parseBody } from "../../utils/validation.js";
import type { AuthMiddleware } from "../auth/auth.middleware.js";
import type { ContentStorage } from "./content-storage.js";
import { CONTENT_LIMITS } from "./content.constants.js";
import { attachmentNotFound } from "./content.errors.js";
import type { AttachmentLean } from "./content.mapper.js";
import {
  addVideoSchema,
  createLessonSchema,
  emptySchema,
  fileQuerySchema,
  idParamsSchema,
  listQuerySchema,
  moveLessonSchema,
  revisionSchema,
  updateLessonSchema,
  uploadQuerySchema,
} from "./content.schemas.js";
import type { PdfUploadService } from "./pdf-upload.service.js";
import type { StudentContentService } from "./student-content.service.js";
import type { TeacherContentService } from "./teacher-content.service.js";

/**
 * Content routes (contract §9). Teacher and student routes are added to the EXISTING `/teacher` and `/student` routers,
 * so they inherit their auth chain (`requireAuth → requireRole → requireApproved`), Origin/JSON/16 kB guards and read
 * budgets. State changes are POST (project convention S-1/S-4). PDF uploads have their own mount (below) because their
 * body is not JSON.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const userOf = (req: Request): Types.ObjectId => (req.auth as NonNullable<Request["auth"]>).user._id;

export interface ContentRateLimiters {
  write: ReturnType<typeof createRateLimiter>;
  upload: ReturnType<typeof createRateLimiter>;
}

/** Teacher content writes 120/min; uploads 30/hour; per authenticated teacher, in memory (OD-05). */
export function createContentRateLimiters(now?: () => number): ContentRateLimiters {
  const clock = now ? { now } : {};
  return {
    write: createRateLimiter({ name: "content-write", windowMs: MINUTE, max: 120, key: authenticatedUserKey, methods: ["POST"], ...clock }),
    upload: createRateLimiter({ name: "content-upload", windowMs: HOUR, max: 30, key: authenticatedUserKey, methods: ["POST"], ...clock }),
  };
}

/**
 * Streams an authorised PDF. Headers: private, never cached; no MIME sniffing; the document may run nothing and may not
 * be framed by anyone; the file name only via RFC 5987 `filename*` (with an ASCII fallback).
 */
export async function sendPdf(res: Response, storage: ContentStorage, attachment: AttachmentLean, download: boolean): Promise<void> {
  const pdf = attachment.pdf;
  if (!pdf) throw attachmentNotFound();
  const opened = await storage.openFinal(pdf.storageKey);
  if (!opened) {
    logger.error(`content.integrity.file_missing attachmentId=${attachment._id.toString()}`);
    throw attachmentNotFound();
  }
  res.status(200);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", String(opened.sizeBytes));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(pdf.originalName)}`);
  await new Promise<void>((resolve) => {
    opened.stream.on("error", (error) => {
      logger.error(`content.file_stream_failed attachmentId=${attachment._id.toString()} error=${error.name}`);
      res.destroy();
      resolve();
    });
    res.on("close", () => {
      opened.stream.destroy();
      resolve();
    });
    opened.stream.pipe(res);
  });
}

export function registerTeacherContentRoutes(router: Router, content: TeacherContentService, uploads: PdfUploadService, storage: ContentStorage, limits: ContentRateLimiters): void {
  const write = limits.write.middleware;

  router.get("/groups/:id/lessons", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await content.list(userOf(req), id, query));
  });

  router.post("/groups/:id/lessons", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(createLessonSchema, req.body);
    sendSuccess(res, { lesson: await content.create(userOf(req), id, input) }, "Lesson created", 201);
  });

  router.get("/lessons/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, await content.get(userOf(req), id));
  });

  router.post("/lessons/:id/update", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(updateLessonSchema, req.body);
    sendSuccess(res, { lesson: await content.update(userOf(req), id, input) }, "Lesson updated");
  });

  for (const action of ["publish", "unpublish"] as const) {
    router.post(`/lessons/:id/${action}`, write, async (req, res) => {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      const { revision } = parseBody(revisionSchema, req.body);
      sendSuccess(res, { lesson: await content[action](userOf(req), id, revision) }, action === "publish" ? "Lesson published" : "Lesson unpublished");
    });
  }

  router.post("/lessons/:id/delete", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { revision } = parseBody(revisionSchema, req.body);
    await content.remove(userOf(req), id, revision);
    sendSuccess(res, null, "Lesson deleted");
  });

  router.post("/lessons/:id/move", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(moveLessonSchema, req.body);
    sendSuccess(res, await content.move(userOf(req), id, input), "Lesson moved");
  });

  router.post("/lessons/:id/attachments/video", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const input = parseBody(addVideoSchema, req.body);
    sendSuccess(res, { attachment: await content.addVideo(userOf(req), id, input) }, "Video added", 201);
  });

  router.post("/attachments/:id/delete", write, async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    parseBody(emptySchema, req.body);
    await content.removeAttachment(userOf(req), id);
    sendSuccess(res, null, "Attachment deleted");
  });

  router.get("/attachments/:id/file", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { download } = parseBody(fileQuerySchema, { ...req.query });
    await sendPdf(res, storage, await uploads.pdfForTeacher(userOf(req), id), download === "1");
  });
}

export function registerStudentContentRoutes(router: Router, content: StudentContentService, storage: ContentStorage): void {
  router.get("/groups/:id/lessons", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const query = parseBody(listQuerySchema, { ...req.query });
    sendSuccess(res, await content.list(userOf(req), id, query));
  });

  router.get("/lessons/:id", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    sendSuccess(res, { lesson: await content.get(userOf(req), id) });
  });

  router.get("/attachments/:id/file", async (req, res) => {
    const { id } = parseBody(idParamsSchema, { id: req.params.id });
    const { download } = parseBody(fileQuerySchema, { ...req.query });
    await sendPdf(res, storage, await content.pdfFor(userOf(req), id), download === "1");
  });
}

/** Only `application/pdf` bodies reach the upload router (a JSON or form body is `415`). */
export const requirePdfContentType: RequestHandler = (req, res, next) => {
  if (req.method !== "POST") return next();
  const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (type === "application/pdf") return next();
  res.setHeader("Connection", "close");
  sendError(res, 415, "ATTACHMENT_INVALID_TYPE", "Only PDF files are accepted");
};

/** Reads what is left of a rejected upload body (bounded), so the client receives the error instead of a reset. */
async function drain(req: Request, limit: number): Promise<void> {
  if (req.readableEnded || req.destroyed) return;
  let seen = 0;
  try {
    for await (const chunk of req) {
      seen += (chunk as Buffer).length;
      if (seen > limit) {
        req.destroy();
        return;
      }
    }
  } catch {
    // the client went away
  }
}

/**
 * `POST /api/v1/content-uploads/lessons/:id/pdf?title=&filename=` — approved teachers only, raw PDF body ≤ 20 MiB.
 * Mounted on its own path (not under `/teacher`): `/teacher` accepts JSON bodies only.
 */
export function createContentUploadRouter(auth: AuthMiddleware, uploads: PdfUploadService, limits: ContentRateLimiters): Router {
  const router = Router();
  router.use(auth.requireAuth, auth.requireRole("teacher"), auth.requireApproved);
  router.post("/lessons/:id/pdf", limits.upload.middleware, async (req, res) => {
    const header = req.headers["content-length"];
    const declared = header !== undefined && /^[0-9]{1,12}$/.test(header) ? Number(header) : null;
    try {
      const { id } = parseBody(idParamsSchema, { id: req.params.id });
      const { title, filename } = parseBody(uploadQuerySchema, { ...req.query });
      const attachment = await uploads.upload({ teacherId: userOf(req), lessonId: id, title, fileName: filename, declaredLength: declared, body: req });
      sendSuccess(res, { attachment }, "PDF uploaded", 201);
    } catch (error) {
      const tooLarge = declared !== null && declared > CONTENT_LIMITS.pdfMaxBytes;
      if (tooLarge) res.setHeader("Connection", "close");
      else await drain(req, CONTENT_LIMITS.pdfMaxBytes + 1024 * 1024);
      throw error;
    }
  });
  return router;
}

/** The storage folder from the environment (default `back/.local-storage`). */
export const configuredStorageDir = (fallback: string): string => env.CONTENT_STORAGE_DIR ?? fallback;

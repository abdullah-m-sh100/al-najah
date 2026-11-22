import express, { type Express } from "express";

/** Everything under this prefix handles credentials, so it accepts only tiny JSON bodies. */
export const AUTH_MOUNT_PATH = "/api/v1/auth";
/** The admin management API (Sprint 2): small JSON bodies too, and the same no-store / JSON-only guards. */
export const ADMIN_MOUNT_PATH = "/api/v1/admin";
/** The approved-teacher API (Sprint 3): same small JSON bodies and guards as `/auth` and `/admin`. */
export const TEACHER_MOUNT_PATH = "/api/v1/teacher";
/** The approved-student API (Sprint 3 §P): same small JSON bodies and guards. */
export const STUDENT_MOUNT_PATH = "/api/v1/student";
/** Sprint 4: raw PDF uploads (no JSON parser runs here; the body is streamed to private storage). */
export const CONTENT_UPLOAD_MOUNT_PATH = "/api/v1/content-uploads";
/** Sprint 6: raw PDF uploads of student submissions (no JSON parser runs here; the body is streamed to the dedicated storage). */
export const SUBMISSION_UPLOAD_MOUNT_PATH = "/api/v1/submission-uploads";
export const AUTH_BODY_LIMIT = "16kb";
export const DEFAULT_BODY_LIMIT = "1mb";

/**
 * JSON body parsing with two limits (contract F-4).
 *
 * The auth parser is mounted on {@link AUTH_MOUNT_PATH} *before* the default one. Matching is done by
 * Express's own mount-path logic (the same one that routes the request), so a differently-cased
 * path such as `/API/V1/AUTH/login` cannot slip past the small limit while still reaching the
 * auth routes. Once the auth parser has read a body, the default parser sees it as already
 * parsed and skips it; oversized bodies are rejected by the auth parser with `entity.too.large`
 * (mapped to `413 PAYLOAD_TOO_LARGE` by the error handler).
 */
export function configureBodyParsers(app: Express): void {
  app.use(AUTH_MOUNT_PATH, express.json({ limit: AUTH_BODY_LIMIT }));
  app.use(ADMIN_MOUNT_PATH, express.json({ limit: AUTH_BODY_LIMIT }));
  app.use(TEACHER_MOUNT_PATH, express.json({ limit: AUTH_BODY_LIMIT }));
  app.use(STUDENT_MOUNT_PATH, express.json({ limit: AUTH_BODY_LIMIT }));
  app.use(express.json({ limit: DEFAULT_BODY_LIMIT }));
}

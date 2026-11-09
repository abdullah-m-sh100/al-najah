import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

import { AppError } from "../utils/app-error.js";
import { sendError } from "../utils/api-response.js";
import { logger } from "../utils/logger.js";

/** body-parser / http-errors expose a string `type` we can map to a stable code. */
function getErrorType(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "type" in error) {
    const { type } = error as { type: unknown };
    return typeof type === "string" ? type : undefined;
  }
  return undefined;
}

/**
 * Centralized error handler. Every error response uses the shape
 * `{ success: false, error: { code, message, details? } }`.
 * Unexpected errors are logged server-side and returned as a generic 500:
 * internal messages and stack traces are never sent to the client.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    sendError(res, error.statusCode, error.code, error.message, error.details);
    return;
  }

  if (error instanceof ZodError) {
    sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
    return;
  }

  switch (getErrorType(error)) {
    case "entity.parse.failed":
      sendError(res, 400, "INVALID_JSON", "Request body contains invalid JSON");
      return;
    case "entity.too.large":
      sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body is too large");
      return;
  }

  logger.error(`Unhandled error on ${req.method} ${req.path}`, error);
  sendError(res, 500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
};

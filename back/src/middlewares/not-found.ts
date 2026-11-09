import type { RequestHandler } from "express";

import { sendError } from "../utils/api-response.js";

/** JSON 404 for any route that no router handled. */
export const notFoundHandler: RequestHandler = (req, res) => {
  sendError(res, 404, "NOT_FOUND", `Route not found: ${req.method} ${req.path}`);
};

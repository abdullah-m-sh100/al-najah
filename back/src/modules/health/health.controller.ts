import type { RequestHandler } from "express";

import { sendSuccess } from "../../utils/api-response.js";

export const SERVICE_NAME = "alnajah-api";

/** Liveness check. Intentionally independent of MongoDB. */
export const getHealth: RequestHandler = (_req, res) => {
  sendSuccess(res, { status: "ok", service: SERVICE_NAME });
};

import { Router } from "express";

import { healthRouter } from "./health/health.routes.js";

/** Aggregates all feature routers. Mounted at /api/v1 by app.ts. */
export const apiV1Router = Router();

apiV1Router.use("/health", healthRouter);

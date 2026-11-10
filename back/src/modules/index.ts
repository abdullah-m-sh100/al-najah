import { Router } from "express";

import { createAuthRouter, createAuthServices, type AuthServices } from "./auth/auth.routes.js";
import { healthRouter } from "./health/health.routes.js";

/**
 * Aggregates all feature routers. Mounted at /api/v1 by app.ts.
 * The authentication services are injectable so tests can supply a clock, a mail stand-in and fault injection.
 */
export function createApiV1Router(auth: AuthServices = createAuthServices()): Router {
  const router = Router();
  router.use("/health", healthRouter);
  router.use("/auth", createAuthRouter(auth));
  return router;
}

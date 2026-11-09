import cors from "cors";
import express, { type Express } from "express";

import { env } from "./config/env.js";
import { errorHandler } from "./middlewares/error-handler.js";
import { notFoundHandler } from "./middlewares/not-found.js";
import { apiV1Router } from "./modules/index.js";

export function createApp(): Express {
  const app = express();

  app.disable("x-powered-by");

  // Only the configured Frontend origin is allowed. `credentials: true` lets the
  // browser send/receive cookies later (authentication is not implemented yet).
  app.use(
    cors({
      // Reflect the origin only when it matches exactly; other origins (and
      // non-browser clients without an Origin header) get no CORS headers.
      origin: (origin, callback) => callback(null, origin === env.FRONTEND_URL),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  app.use("/api/v1", apiV1Router);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

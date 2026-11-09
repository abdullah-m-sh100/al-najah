import type { Server } from "node:http";

import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { logger } from "./utils/logger.js";

const app = createApp();

const server: Server = app.listen(env.PORT, () => {
  logger.info(`alnajah-api listening on port ${env.PORT} (${env.NODE_ENV})`);
  logger.info(`Allowed Frontend origin: ${env.FRONTEND_URL}`);
});

server.on("error", (error: NodeJS.ErrnoException) => {
  logger.error(
    error.code === "EADDRINUSE"
      ? `Port ${env.PORT} is already in use`
      : "HTTP server error",
    error,
  );
  process.exit(1);
});

// The HTTP server starts first so /api/v1/health works even without MongoDB.
// In production a failed database connection is fatal; in development the API
// keeps running so the Frontend can still be worked on.
connectDatabase().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : "MongoDB connection failed");
  if (env.NODE_ENV === "production") {
    process.exit(1);
  }
  logger.warn("Continuing without a database connection (non-production mode)");
});

let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down...`);
  server.close(() => {
    disconnectDatabase()
      .catch((error: unknown) => logger.error("Error closing MongoDB connection", error))
      .finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

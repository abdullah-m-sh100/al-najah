import type { Server } from "node:http";

import { createApp } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { describeTrustProxy, trustProxyWarning } from "./config/trust-proxy.js";
import { getPasswordHasher } from "./modules/auth/password-hasher.js";
import { logger } from "./utils/logger.js";

// Fail fast (contract §2.7.3, AC-PWD-10): if the Argon2id native module cannot be loaded the process stops
// here with a clear message. There is no fallback algorithm.
try {
  await getPasswordHasher();
} catch (error) {
  logger.error(error instanceof Error ? error.message : "The password hashing module failed to load");
  process.exit(1);
}

const app = createApp();

const server: Server = app.listen(env.PORT, () => {
  logger.info(`alnajah-api listening on port ${env.PORT} (${env.NODE_ENV})`);
  logger.info(`Allowed Frontend origin: ${env.FRONTEND_URL}`);
  logger.info(`Trust proxy: ${describeTrustProxy(env.TRUST_PROXY)}`);
  const proxyWarning = trustProxyWarning(env.TRUST_PROXY, env.NODE_ENV);
  if (proxyWarning) logger.warn(proxyWarning);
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

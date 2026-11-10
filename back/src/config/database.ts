import mongoose from "mongoose";

import { logger } from "../utils/logger.js";
import { redactMongoUri } from "../utils/redact-uri.js";
import { env } from "./env.js";

const SERVER_SELECTION_TIMEOUT_MS = 5_000;

// Kept here for existing importers; the implementation lives in a module with no configuration side effects.
export { redactMongoUri };

export class DatabaseConnectionError extends Error {
  constructor(uri: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const safeUri = redactMongoUri(uri);
    // The original error is deliberately not chained as `cause`: it may embed
    // the raw connection string.
    super(`Could not connect to MongoDB (${safeUri}): ${reason.split(uri).join(safeUri)}`);
    this.name = "DatabaseConnectionError";
  }
}

let listenersRegistered = false;
let connecting: Promise<typeof mongoose> | null = null;

function registerConnectionListeners(): void {
  if (listenersRegistered) return;
  listenersRegistered = true;
  mongoose.connection.on("error", (error: Error) =>
    logger.error(`MongoDB connection error: ${error.message}`),
  );
  mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

/**
 * Connects to MongoDB. Safe to call more than once: an existing or in-flight
 * connection is reused. Rejects with a DatabaseConnectionError (credentials
 * redacted) if the server cannot be reached.
 */
export async function connectDatabase(uri: string = env.MONGODB_URI): Promise<typeof mongoose> {
  if (isDatabaseConnected()) return mongoose;
  if (connecting) return connecting;

  registerConnectionListeners();
  connecting = mongoose
    .connect(uri, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS })
    .then((instance) => {
      logger.info(`MongoDB connected (${redactMongoUri(uri)})`);
      return instance;
    })
    .catch((error: unknown) => {
      throw new DatabaseConnectionError(uri, error);
    })
    .finally(() => {
      connecting = null;
    });

  return connecting;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === mongoose.ConnectionStates.disconnected) return;
  await mongoose.disconnect();
  logger.info("MongoDB connection closed");
}

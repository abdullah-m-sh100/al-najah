import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// A file that never exists: `dotenv/config` (loaded by src/config/env.ts) silently reads nothing from it, so the
// developer's local .env can never leak into the test process or into child processes started by tests.
export const NO_LOCAL_ENV_FILE = fileURLToPath(new URL("./tests/.no-local-env-file-in-tests", import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Refuses to run unless MONGODB_URI names a "*_test" database (T-12).
    setupFiles: ["tests/setup.ts"],
    // Database tests share one local database (alnajah_test) and `clearCollections` empties all of it,
    // so test files must not run at the same time.
    fileParallelism: false,
    // Fixed, non-secret values so tests never depend on a developer's local .env
    // and never touch a real database.
    env: {
      NODE_ENV: "test",
      PORT: "4000",
      MONGODB_URI: "mongodb://127.0.0.1:27017/alnajah_test",
      FRONTEND_URL: "http://localhost:3000",
      DOTENV_CONFIG_PATH: NO_LOCAL_ENV_FILE,
      // Sprint 4: lesson PDFs written by any test land in a temporary folder, never in back/.local-storage.
      CONTENT_STORAGE_DIR: join(tmpdir(), "alnajah-vitest-content-storage"),
      // Sprint 6: student submission PDFs written by any test land in a DIFFERENT temporary folder.
      SUBMISSION_STORAGE_DIR: join(tmpdir(), "alnajah-vitest-submission-storage"),
    },
  },
});

import { defineConfig } from "vitest/config";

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
    },
  },
});

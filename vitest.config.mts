import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

/**
 * The random tests in tests/core/case are heavy. One worker per core makes
 * them slow each other past their time limit, so use at most 6.
 */
const MAX_WORKERS = 6;

export default defineConfig({
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    globalSetup: "tests/setup/empty-database.ts",
    maxWorkers: Math.max(1, Math.min(MAX_WORKERS, availableParallelism() - 1)),
  },
});

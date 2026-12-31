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
    // Some tests take 3 seconds of work on their own, and more beside five others. The default of 5 is too close.
    testTimeout: 15_000,
    maxWorkers: Math.max(1, Math.min(MAX_WORKERS, availableParallelism() - 1)),
  },
});

import { availableParallelism } from "node:os";
import { defineConfig, devices } from "@playwright/test";

const host = "127.0.0.1";
/** Set E2E_PORT if another server holds this port: one that is already there is reused, whatever it serves. */
const port = Number(process.env.E2E_PORT ?? 3100);

const databasePort = port + 50;

/**
 * A server opens at most 60 sessions a minute, and every test opens at least
 * one. So each group of tests has a server of its own, on the next ports, and
 * cannot use up another's share. The rest of the tests run on the first.
 */
const OWN_SERVER = { steady: "**/steady.spec.ts", taps: "**/taps.spec.ts", "no-database": "**/no-database.spec.ts", database: "**/database.spec.ts" };

const groups = [
  { name: "chromium", testIgnore: Object.values(OWN_SERVER) },
  ...Object.entries(OWN_SERVER).map(([name, testMatch]) => ({ name, testMatch })),
].map((group, index) => ({ ...group, port: port + index }));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  // Half of the cores, as usual, but no more than 6: with too many pages at once, taps come before the last answer.
  workers: Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2))),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "on-first-retry" },
  webServer: groups.map((group) => ({
    command: `npm run start -- --hostname ${host} --port ${group.port}`,
    url: `http://${host}:${group.port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // A production server keeps sessions in memory only if it is asked to. One must not, to test that.
    env: {
      ALLOW_MEMORY_STORAGE: group.name === "no-database" || group.name === "database" ? "" : "1",
      // A database that the test itself starts and stops. No password: it is on this machine only.
      DATABASE_URL: group.name === "database" ? `postgres://postgres@${host}:${databasePort}/postgres?sslmode=disable` : "",
    },
  })),
  projects: groups.map(({ port: own, ...group }) => ({
    ...group,
    metadata: { databasePort },
    use: { ...devices["Desktop Chrome"], baseURL: `http://${host}:${own}` },
  })),
});

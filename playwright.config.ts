import { defineConfig, devices } from "@playwright/test";

const host = "127.0.0.1";
/** Set E2E_PORT if another server holds this port: one that is already there is reused, whatever it serves. */
const port = Number(process.env.E2E_PORT ?? 3100);

const LONG = "**/steady.spec.ts";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://${host}:${port}`,
    trace: "on-first-retry",
  },
  // A server opens at most 60 sessions a minute. The long tests have one of their own, on the next
  // port, so that the two groups cannot use up each other's share.
  webServer: [port, port + 1].map((each) => ({
    command: `npm run start -- --hostname ${host} --port ${each}`,
    url: `http://${host}:${each}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  })),
  projects: [
    {
      name: "chromium",
      testIgnore: LONG,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "steady",
      testMatch: LONG,
      use: { ...devices["Desktop Chrome"], baseURL: `http://${host}:${port + 1}` },
    },
  ],
});

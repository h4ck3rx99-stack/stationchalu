import { defineConfig, devices } from "@playwright/test";

const host = "127.0.0.1";
/** Set E2E_PORT if another server holds this port: one that is already there is reused, whatever it serves. */
const port = Number(process.env.E2E_PORT ?? 3100);

/**
 * A server opens at most 60 sessions a minute, and every test opens at least
 * one. So each group of tests has a server of its own, on the next ports, and
 * cannot use up another's share. The rest of the tests run on the first.
 */
const OWN_SERVER = { steady: "**/steady.spec.ts", taps: "**/taps.spec.ts" };

const groups = [
  { name: "chromium", testIgnore: Object.values(OWN_SERVER) },
  ...Object.entries(OWN_SERVER).map(([name, testMatch]) => ({ name, testMatch })),
].map((group, index) => ({ ...group, port: port + index }));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "on-first-retry" },
  webServer: groups.map((group) => ({
    command: `npm run start -- --hostname ${host} --port ${group.port}`,
    url: `http://${host}:${group.port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  })),
  projects: groups.map(({ port: own, ...group }) => ({
    ...group,
    use: { ...devices["Desktop Chrome"], baseURL: `http://${host}:${own}` },
  })),
});

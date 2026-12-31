import { expect, test, type Page } from "@playwright/test";
import { LAPTOP, PHONE, expectAccessible, expectNoSidewaysScroll } from "./helpers";

/** This server really has no database, and nobody told it that memory is fine. */
const SCREENS = ["/", "/technician", "/operations"] as const;

async function expectOutage(page: Page): Promise<void> {
  const outage = page.getByTestId("outage");
  await expect(outage).toBeVisible({ timeout: 12_000 });
  await expect(outage).toContainText("अभी स्टेशन का डेटा नहीं मिल रहा है। फिर कोशिश करें।");
  await expect(outage).toContainText("We cannot reach the station data right now. Try again.");
  await expect(outage.getByRole("button")).toContainText("Try again");
}

for (const [name, size] of [["laptop", LAPTOP], ["phone", PHONE]] as const) {
  test(`every screen first says that it is waking up, then that there is no data: ${name}`, async ({ context }) => {
    await Promise.all(SCREENS.map(async (path) => {
      const page = await context.newPage();
      await page.setViewportSize(size);
      await page.goto(path);
      await expect(page.getByText("Waking up...")).toBeVisible();
      await expect(page.getByTestId("outage")).toHaveCount(0);
      await page.waitForTimeout(5_000);
      await expect(page.getByText("Waking up...")).toBeVisible();
      await expectOutage(page);
      await expect(page.getByTestId("outage-danger")).toHaveCount(0);
      await expectNoSidewaysScroll(page);
      await expectAccessible(page);
    }));
  });
}

test("the server answers 503 and opens no session", async ({ request }) => {
  const state = await request.get("/api/state");
  expect(state.status()).toBe(503);
  expect(state.headers()["set-cookie"]).toBeUndefined();
  expect(await state.json()).toMatchObject({ ok: false, error: { code: "data_unreachable" } });
  const command = await request.post("/api/command", { data: { type: "report", text: "x" } });
  expect(command.status()).toBe(503);
  // This one needs no database.
  expect((await request.get("/api/health")).status()).toBe(200);
});

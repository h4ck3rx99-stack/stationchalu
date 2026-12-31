import { expect, test, type Page } from "@playwright/test";
import { HAZARD_TECHNICIAN } from "../../core/safety/templates";
import { HI, LAPTOP, PHONE, breakSlot, button, expectAccessible, expectNoSidewaysScroll, expectScreen, goTo, open, phone, report, settled } from "./helpers";

const DOWN = { status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, notice: null, reason: null, error: { code: "data_unreachable", message: "" } }) };
async function databaseGone(page: Page): Promise<void> {
  await page.route("**/api/*", (route) => route.fulfill(DOWN));
}

test("when the data goes, no old reading stays, and what was typed is there afterwards", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await page.getByRole("textbox", { name: HI.report }).fill("मेरा संदेश");
  await databaseGone(page);
  await expect(page.getByTestId("outage")).toBeVisible();
  await expect(page.getByTestId("slot-3")).toBeHidden();
  await expect(phone(page)).toBeHidden();
  await expect(page.getByTestId("outage-danger")).toHaveCount(0);
  await expectAccessible(page);
  await page.unroute("**/api/*");
  await page.getByTestId("outage").getByRole("button").click();
  await expect(page.getByTestId("outage")).toHaveCount(0);
  await expect(page.getByTestId("slot-3")).toBeVisible();
  await expect(page.getByRole("textbox", { name: HI.report })).toHaveValue("मेरा संदेश");
});

test("the advice for a danger stays when the data goes, also over a reload, on every page", async ({ page, context }) => {
  await open(page, PHONE);
  await report(page, "धुआँ निकल रहा है");
  await expectScreen(page, "hazard");
  await Promise.all(["/", "/technician", "/operations"].map(async (path) => {
    const each = await context.newPage();
    await each.setViewportSize(PHONE);
    const loaded = each.waitForResponse((response) => response.url().endsWith("/api/state") && response.ok());
    await each.goto(path);
    await loaded;
    await databaseGone(each);
    const advice = each.getByTestId("outage-danger");
    await expect(advice).toBeVisible();
    for (const words of ["सभी लोग स्टेशन से दूर जाएं", "Move everyone away from the station", "किसी भी चीज़ को हाथ न लगाएं", "Do not touch anything", HAZARD_TECHNICIAN.hi, HAZARD_TECHNICIAN.en]) await expect(advice).toContainText(words);
    await expect(advice.getByRole("link")).toHaveAttribute("href", "tel:112");
    await expect(advice.getByRole("link")).toBeInViewport();
    await expectNoSidewaysScroll(each);
    await expectAccessible(each);
    await each.reload();
    // It says "Waking up..." for 10 seconds first.
    await expect(advice).toBeVisible({ timeout: 12_000 });
    await expect(advice).toContainText(HAZARD_TECHNICIAN.hi);
    await expect(advice).toContainText(HAZARD_TECHNICIAN.en);
  }));
});

/** All five screens: three pages, and on a phone the first of them has three tabs. */
const FIVE = [["/", "Partner"], ["/", "Station"], ["/", "Case"], ["/technician", null], ["/operations", null]] as const;
for (const [path, tab] of FIVE) {
  test(`pauses after 5 minutes without a touch, sends nothing, and resumes with a tap: ${tab ?? path}`, async ({ page }) => {
    await page.clock.install();
    await open(page, PHONE);
    if (path !== "/") await page.goto(path);
    if (tab !== null) await goTo(page, tab);
    await expect(page.getByTestId("paused")).toHaveCount(0);
    await page.clock.runFor(5 * 60_000 + 1_000);
    const paused = page.getByTestId("paused");
    await expect(paused).toContainText("रुका हुआ है। चालू करने के लिए छुएं।");
    await expect(paused).toContainText("Paused. Tap to resume.");
    // All of it can be read.
    expect(await paused.getByRole("button").evaluate((each) => [...each.querySelectorAll("span")].every((part) => {
      const [inner, outer] = [part.getBoundingClientRect(), each.getBoundingClientRect()];
      return inner.width === 0 || (inner.top >= outer.top && inner.bottom <= outer.bottom && inner.right <= outer.right);
    }))).toBe(true);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    const sent: string[] = [];
    page.on("request", (request) => sent.push(request.url()));
    await page.clock.runFor(10 * 60_000);
    expect(sent).toEqual([]);
    await paused.getByRole("button").click();
    await expect(paused).toHaveCount(0);
    await expect.poll(() => sent.filter((url) => url.endsWith("/api/state")).length).toBeGreaterThan(0);
  });
}

test("on resuming, it says what happened meanwhile", async ({ page }) => {
  await page.clock.install();
  await open(page, LAPTOP);
  await page.clock.runFor(5 * 60_000 + 1_000);
  await expect(page.getByTestId("paused")).toBeVisible();
  await page.request.post("/api/command", { data: { type: "report", text: "चार्ज नहीं हो रही", slot: 3 } });
  await page.getByTestId("paused").getByRole("button").click();
  const away = page.getByTestId("away");
  await expect(away).toContainText("While you were away");
  await expect(away).toContainText(/स्लॉट 3: नया केस/);
  await expect(away).toContainText(/Slot 3: new case/);
  await expectAccessible(page);
  await away.getByRole("button").click();
  await expect(away).toHaveCount(0);
});

test("a tap on a button counts also while paused", async ({ page }) => {
  await page.clock.install();
  await open(page, LAPTOP);
  await page.clock.runFor(5 * 60_000 + 1_000);
  await expect(page.getByTestId("paused")).toBeVisible();
  await button(page, "Break").click();
  await page.clock.runFor(2_000);
  await expect(page.getByTestId("paused")).toHaveCount(0);
  await expect(button(page, "Repair: Charger failed")).toBeVisible();
  await settled(page);
});

test("what happened meanwhile never covers the advice for a danger", async ({ page }) => {
  await page.clock.install();
  await open(page, PHONE);
  await page.clock.runFor(5 * 60_000 + 1_000);
  await page.request.post("/api/command", { data: { type: "report", text: "धुआँ निकल रहा है", slot: 3 } });
  await page.getByTestId("paused").getByRole("button").click();
  await expect(page.getByTestId("away")).toContainText("danger");
  const hazard = page.getByTestId("hazard");
  const note = await page.getByTestId("away").boundingBox();
  const heading = await hazard.getByRole("heading").boundingBox();
  expect(heading?.y).toBeGreaterThanOrEqual((note?.y ?? 0) + (note?.height ?? 0));
  await expect(hazard.getByRole("link")).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
});

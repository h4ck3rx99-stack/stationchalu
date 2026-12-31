import { expect, test } from "@playwright/test";
import { HI, LAPTOP, PHONE, breakSlot, button, doIt, expectAccessible, expectNoSidewaysScroll, expectScreen, goTo, open, phone, settled } from "./helpers";

test("two visitors never see each other's station", async ({ browser }) => {
  const [mine, yours] = await Promise.all([browser.newContext(), browser.newContext()]);
  const [a, b] = [await mine.newPage(), await yours.newPage()];
  await Promise.all([open(a), open(b)]);
  await breakSlot(a);
  await expect(a.getByTestId("slot-3")).toContainText("Error E20");
  await expectScreen(a, "check");
  await b.waitForTimeout(2_500);
  await expect(b.getByTestId("slot-3")).toContainText("Charging");
  await expect(b.getByTestId("case")).toContainText("No open case");
  await Promise.all([mine.close(), yours.close()]);
});

test("a station that sends nothing shows No reading, never 0", async ({ page }) => {
  await open(page);
  await breakSlot(page, "Station offline only", null);
  for (const slot of [1, 3, 8]) {
    await expect(page.getByTestId(`slot-${slot}`)).toContainText("No reading");
    await expect(page.getByTestId(`slot-${slot}`)).not.toContainText(/\d\.\d/);
  }
  await expect(page.locator("#panel-station")).toContainText("No contact");
  await expectAccessible(page);
});

test("an answer the readings contradict is not counted, and is asked again", async ({ page }) => {
  await open(page);
  await breakSlot(page, "Battery protection fault");
  await expectScreen(page, "check");
  await doIt(page);
  await settled(page);
  await button(page, HI.doesNotCharge).click();
  await expect(phone(page)).toContainText("रीडिंग कुछ और दिखा रही है");
  await expect(page.getByTestId("case")).toContainText("Not counted.");
});

test("the phone switches to English and back, and the voice reads what is shown", async ({ page }) => {
  await open(page);
  await expect(phone(page)).toHaveAttribute("lang", "hi");
  await settled(page);
  await button(page, "English").click();
  await expect(phone(page)).toContainText("What is wrong?");
  await expect(phone(page)).not.toContainText("क्या दिक्कत है");
  await expect(page.getByTestId("listen")).toHaveAttribute("data-speech", /What is wrong\?/);
  await settled(page);
  await button(page, "हिन्दी").click();
  await expect(phone(page)).toContainText("क्या दिक्कत है?");
});

test("says when it is offline, and goes on by itself", async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);
  await expect(page.getByTestId("offline")).toContainText("इंटरनेट नहीं है");
  await expect(page.getByTestId("offline")).toContainText("No connection");
  await context.setOffline(false);
  await expect(page.getByTestId("offline")).toHaveCount(0);
});

test("asks every 1.5 seconds with the ETag while something is open, rarely otherwise, and not at all while hidden", async ({ page }) => {
  const asked: (string | undefined)[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/state")) asked.push(request.headers()["if-none-match"]);
  });
  await open(page);
  await page.waitForTimeout(1_500);
  asked.length = 0;
  await page.waitForTimeout(3_200);
  expect(asked.length).toBeLessThanOrEqual(1);

  await breakSlot(page);
  await expectScreen(page, "check");
  asked.length = 0;
  await page.waitForTimeout(4_800);
  expect(asked.length).toBeGreaterThanOrEqual(2);
  expect(asked.length).toBeLessThanOrEqual(4);
  expect(asked.every((tag) => tag !== undefined)).toBe(true);

  const show = (state: "hidden" | "visible") => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await show("hidden");
  await page.waitForTimeout(200);
  asked.length = 0;
  await page.waitForTimeout(2_500);
  expect(asked).toHaveLength(0);
  await show("visible");
  await expect.poll(() => asked.length).toBeGreaterThan(0);
});

test("reset gives a new station at the demo speed", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("guide")).toHaveText(/^1\. Break something/);
  await breakSlot(page);
  await expectScreen(page, "check");
  await expect(page.getByTestId("guide")).toHaveCount(0);
  await settled(page);
  await button(page, "Reset").click();
  await expectScreen(page, "home");
  await expect(page.getByTestId("guide")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Clock speed" })).toHaveValue("10");
});

test("every screen is accessible and fits, on a laptop and at 360 px", async ({ page }) => {
  await open(page, LAPTOP);
  await expectAccessible(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await expectAccessible(page);
  await page.setViewportSize(PHONE);
  await expect(page.getByTestId("guide-small")).toHaveCount(0);
  // What to do by hand is at the top, above the eight slots.
  await goTo(page, "Station");
  await expect(button(page, "Do it")).toBeInViewport({ ratio: 1 });
  for (const tab of ["Partner", "Station", "Case"] as const) {
    await goTo(page, tab);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
  }
});

test("a first visitor on a phone sees where to begin", async ({ page }) => {
  await open(page, PHONE);
  await expect(page.getByTestId("guide-small")).toHaveText("1. Break something, on the Station screen.");
  await expectNoSidewaysScroll(page);
});

test("works with the keyboard alone", async ({ page }) => {
  await open(page);
  await button(page, "Break").focus();
  await settled(page);
  await page.keyboard.press("Enter");
  await expectScreen(page, "check");
  await button(page, HI.fixed).focus();
  await settled(page);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("refusal")).toBeVisible();
  await settled(page);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("refusal")).toHaveCount(0);
});

for (const [name, other] of [["Hindi", null], ["English", "English"]] as const) {
  test(`at 360 x 640 every answer of the first check is in view, in ${name}`, async ({ page }) => {
    await open(page, PHONE);
    if (other !== null) await button(page, other).click();
    await breakSlot(page);
    await goTo(page, "Partner");
    await expectScreen(page, "check");
    await settled(page);
    // Also after the partner has written something.
    await page.getByRole("textbox").fill("battery charge nahi ho rahi");
    await page.getByRole("textbox").press("Enter");
    await expect(phone(page).getByRole("status")).toBeVisible();
    for (const answer of await page.getByTestId("check").getByRole("button").all()) {
      const hidden = await answer.evaluate((element) => {
        const view = element.closest("[data-scrolls]")?.getBoundingClientRect();
        return view === undefined ? null : Math.max(0, element.getBoundingClientRect().bottom - view.bottom);
      });
      expect(hidden, await answer.textContent() ?? "").toBe(0);
    }
  });
}

test("the evidence box shows whole lines only", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  const cut = await page.getByTestId("cause-why").evaluate((region) => {
    const box = region.getBoundingClientRect();
    return [...region.querySelectorAll("li")].map((each) => each.getBoundingClientRect())
      .filter((each) => each.top < box.bottom - 1 && each.bottom > box.bottom + 1 && (each.bottom - box.bottom) % 20 > 1).length;
  });
  expect(cut).toBe(0);
});

test("a technician who is on the way cannot be called again", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  const sent: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith("/api/command")) sent.push(request.postData() ?? ""); });
  const box = await button(page, HI.callTechnician).boundingBox();
  if (box === null) throw new Error("no button");
  for (let i = 0; i < 3; i += 1) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(700);
  }
  await expectScreen(page, "technician");
  await expect(button(page, HI.callTechnician)).toHaveCount(0);
  expect(sent.filter((each) => each.includes("request_technician"))).toHaveLength(1);
});

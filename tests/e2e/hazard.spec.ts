import { expect, test, type Page } from "@playwright/test";
import { HAZARD_ITEMS, HAZARD_TECHNICIAN, HAZARD_TECHNICIAN_HERE } from "../../core/safety/templates";
import { HI, LAPTOP, PHONE, button, expectAccessible, expectNoSidewaysScroll, expectScreen, goTo, open, phone, report, settled } from "./helpers";

/** The voice says the same about the technician as the line on the screen, and so does the text for screen readers. */
async function expectSpokenAsShown(page: Page, line: string): Promise<void> {
  const danger = page.getByTestId("hazard");
  await expect(danger.locator("li").last()).toHaveText(line);
  await expect(danger.locator("li").last()).toBeInViewport({ ratio: 1 });
  const speech = await page.getByTestId("listen").getAttribute("data-speech");
  expect(speech?.endsWith(` ${line}`)).toBe(true);
  await expect(danger.locator("p.sr-only")).toHaveText(speech ?? "");
}

test("in a danger, voice and screen agree about the technician, in both languages, also once they are there", async ({ page }) => {
  await open(page, PHONE);
  await report(page, "धुआँ निकल रहा है");
  await expectScreen(page, "hazard");
  await expectSpokenAsShown(page, HAZARD_TECHNICIAN.hi);
  await button(page, "English").click();
  await expectSpokenAsShown(page, HAZARD_TECHNICIAN.en);
  await page.evaluate(() => fetch("/api/command", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "technician_arrive" }),
  }));
  await expect(page.getByTestId("hazard")).toContainText(HAZARD_TECHNICIAN_HERE.en);
  await expectSpokenAsShown(page, HAZARD_TECHNICIAN_HERE.en);
  await expect(page.getByRole("link", { name: "Call 112" })).toBeInViewport({ ratio: 1 });
});

for (const [name, size] of [["1280 x 720", LAPTOP], ["360 x 640", PHONE]] as const) {
  test(`the danger question at ${name}: the whole list is visible before No works`, async ({ page }) => {
    await open(page, size);
    await report(page, "batti jal rahi hai");
    await expectScreen(page, "hazard_question");
    await expect(button(page, HI.no)).toBeEnabled();
    for (const item of HAZARD_ITEMS) {
      const shown = page.getByRole("button", { name: item.hi, exact: true });
      await expect(shown).toBeInViewport({ ratio: 1 });
      await expect(shown.locator("svg")).toBeVisible();
      // Really on top, not under the bar at the bottom.
      expect(await shown.evaluate((element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height - 3));
      })).toBe(true);
    }
    await expect(button(page, HI.no)).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("combobox", { name: "Clock speed" })).toBeDisabled();

    // The countdown runs in real seconds.
    const left = async (): Promise<number> => Number(await page.getByTestId("countdown").textContent());
    const start = await left();
    expect(start).toBeLessThanOrEqual(30);
    await expect.poll(left).toBeLessThan(start);

    // The voice reads the question, every item and the three choices.
    const speech = await page.getByTestId("listen").getAttribute("data-speech");
    for (const words of ["इनमें से कुछ हुआ है", ...HAZARD_ITEMS.map((item) => item.hi), "हां", "पक्का नहीं पता", "नहीं"]) expect(speech).toContain(words);
    if (size === PHONE) await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    // An item is a yes.
    await page.getByRole("button", { name: "चिंगारी", exact: true }).click();
    await expectScreen(page, "hazard");
    for (const words of ["सभी लोग स्टेशन से दूर जाएं", "किसी भी चीज़ को हाथ न लगाएं", HAZARD_TECHNICIAN.hi]) await expect(page.getByTestId("hazard")).toContainText(words);
    await expectSpokenAsShown(page, HAZARD_TECHNICIAN.hi);
    await expect(page.getByRole("link", { name: "112 पर कॉल करें" })).toHaveAttribute("href", "tel:112");
    await expect(page.getByRole("link", { name: "112 पर कॉल करें" })).toBeInViewport({ ratio: 1 });
    // Nothing on the phone offers a way past the danger.
    await expect(button(page, HI.fixed)).toHaveCount(0);
    await expectAccessible(page);
  });
}

test("No stays off until the end of the list has been scrolled into view", async ({ page }) => {
  await open(page, { width: 360, height: 480 });
  await report(page, "batti jal rahi hai");
  await expectScreen(page, "hazard_question");
  const last = page.getByRole("button", { name: "बिजली का झटका", exact: true });
  await expect(last).not.toBeInViewport({ ratio: 0.9 });
  await expect(button(page, HI.no)).toBeDisabled();
  await expect(phone(page)).toContainText("“नहीं” से पहले पूरी सूची देखिए");
  await last.scrollIntoViewIfNeeded();
  await button(page, HI.no).scrollIntoViewIfNeeded();
  await expect(button(page, HI.no)).toBeEnabled();
  await settled(page);
  await button(page, HI.no).click();
  await expect(phone(page)).not.toHaveAttribute("data-screen", /hazard/);
});

test("a danger brings the phone to the front, whatever screen is open", async ({ page }) => {
  await open(page, PHONE);
  await goTo(page, "Station");
  await expect(phone(page)).toBeHidden();
  // Someone else in the same session reports smoke.
  await page.evaluate(() => fetch("/api/command", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "report", text: "धुआँ निकल रहा है" }),
  }));
  // With nothing open, a screen asks every 10 seconds only.
  await expect(page.getByTestId("hazard")).toBeVisible({ timeout: 15_000 });
  await goTo(page, "Case");
  await expect(page.getByTestId("case")).toBeVisible();
  await expect(page.getByTestId("case")).toContainText("Danger: all checks are stopped");
});

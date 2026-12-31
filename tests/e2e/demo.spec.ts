import { expect, test } from "@playwright/test";
import { HI, LAPTOP, PHONE, breakSlot, button, doIt, expectAccessible, expectNoSidewaysScroll, expectScreen, goTo, open, phone, report, settled } from "./helpers";

for (const [name, size] of [["1280 x 720", LAPTOP], ["360 x 640", PHONE]] as const) {
  test(`the six demo steps at ${name}, with no LLM key`, async ({ page }) => {
    test.setTimeout(60_000);
    await open(page, size);
    await expect(phone(page)).toContainText("सामान्य मोड");
    const inView = async (): Promise<void> => {
      if (size === PHONE) await expectNoSidewaysScroll(page);
      // The page itself never scrolls: the whole story is on the screen.
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
    };
    await inView();

    // 1. Break slot 3's charger.
    await breakSlot(page);
    await expect(page.getByTestId("slot-3")).toContainText("Error E20");

    // 2. The agent notices, and the partner says in Hindi that it isn't charging.
    await expectScreen(page, "check");
    await report(page, "भैया, बैटरी चार्ज नहीं हो रही है");
    await expect(phone(page)).toContainText("भैया, बैटरी चार्ज नहीं हो रही है");
    await expect(phone(page).getByRole("status")).toBeVisible();

    // 3. It asks for one check, and the ranking visibly shifts.
    await expect(phone(page).getByTestId("check")).toContainText("कृपया एक चालू बैटरी इस खराब स्लॉट में लगाकर देखिए");
    for (const answer of [HI.charges, HI.doesNotCharge]) {
      const box = await button(page, answer).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(48);
    }
    await inView();
    await doIt(page);
    await settled(page);
    await button(page, HI.doesNotCharge).click();
    await goTo(page, "Case");
    await expect(page.getByTestId("cause-C4")).toContainText(/up \d\d/);
    await expect(page.getByTestId("cause-why")).toContainText("Confirmed by the readings");
    await inView();
    await goTo(page, "Partner");
    // 79% is just under the line, so there may be one more question.
    await expect(phone(page)).toHaveAttribute("data-screen", /check|technician/);
    await settled(page);
    if ((await phone(page).getAttribute("data-screen")) === "check") await button(page, HI.doesNotCharge).click();

    // 4. A technician is sent with the right part, and two drivers are rerouted.
    await expectScreen(page, "technician");
    await goTo(page, "Case");
    await expect(page.getByTestId("response")).toContainText("Technician 1 on the way, with a charger module");
    await expect(page.getByTestId("response")).toContainText(/Driver A sent to Station \d/);
    await expect(page.getByTestId("response")).toContainText(/Driver B sent to Station \d/);

    // 5. "Fixed" while it is still broken: refused, in Hindi, with the measured current.
    await goTo(page, "Partner");
    await settled(page);
    await button(page, HI.fixed).click();
    const refusal = page.getByTestId("refusal");
    await expect(refusal).toContainText("अभी ठीक नहीं हुआ है");
    await expect(refusal).toContainText("स्लॉट 3 में करंट नहीं आ रहा है, 0\u00a0A");
    await expect(refusal.getByRole("heading")).toBeInViewport({ ratio: 1 });
    await expect(button(page, HI.okay)).toBeInViewport({ ratio: 1 });
    await expect(button(page, HI.okay)).toBeFocused();
    await expectAccessible(page);
    await settled(page);
    await button(page, HI.okay).click();
    await expect(refusal).toHaveCount(0);
    await goTo(page, "Case");
    await expect(page.getByTestId("refused-line")).toContainText("Slot 3: no current, 0\u00a0A");
    await expect(page.getByTestId("condition-charging_current_above_threshold")).toHaveAttribute("data-status", "fail");
    await expect(page.getByTestId("case")).toHaveAttribute("data-state", "TECHNICIAN");
    await inView();

    // 6. Repair the slot. The checklist turns green and the case closes itself.
    await goTo(page, "Station");
    await settled(page);
    await button(page, "Repair: Charger failed").click();
    await goTo(page, "Case");
    await expect(page.getByTestId("case")).toHaveAttribute("data-state", "VERIFYING", { timeout: 10_000 });
    await expect(page.getByTestId("held")).not.toHaveText("0:00", { timeout: 5_000 });
    await expect(page.getByTestId("case")).toHaveAttribute("data-state", "CLOSED", { timeout: 25_000 });
    await expect(page.getByTestId("held")).toHaveText("3:00");
    await expect(page.locator('[data-testid^="condition-"][data-status="pass"]')).toHaveCount(6);
    await expectAccessible(page);
    await goTo(page, "Partner");
    await expect(phone(page)).toContainText("यह दिक्कत ठीक हो गई है");
  });
}

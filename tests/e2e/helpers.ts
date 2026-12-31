import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

export const LAPTOP = { width: 1280, height: 720 };
export const PHONE = { width: 360, height: 640 };

/** The words on the buttons, as a partner sees them. */
export const HI = {
  charges: "चार्ज हो रही है",
  doesNotCharge: "चार्ज नहीं हो रही",
  fixed: "ठीक हो गया",
  okay: "ठीक है",
  no: "नहीं",
  notSure: "पक्का नहीं पता",
  yes: "हां",
  callTechnician: "टेक्नीशियन बुलाइए",
  report: "दिक्कत लिखिए",
  send: "भेजें",
} as const;

export async function open(page: Page, size = LAPTOP): Promise<void> {
  await page.setViewportSize(size);
  await page.goto("/");
  // Longer than usual: if many tests open a session at once, the page waits and tries again by itself.
  await expect(page.getByTestId("phone")).toBeVisible({ timeout: 20_000 });
  // The demo speed is set by the page itself on a new session.
  await expect(page.getByRole("combobox", { name: "Clock speed" })).toHaveValue("10");
}

/**
 * New content takes no taps for a moment, so that a tap meant for the old one
 * cannot act on it. This waits until that is over.
 */
export async function settled(page: Page): Promise<void> {
  // The guard itself may need a moment to notice the change.
  await page.waitForTimeout(200);
  await expect(page.locator("[data-settling]:visible")).toHaveCount(0);
}

export const phone = (page: Page): Locator => page.getByTestId("phone");
export const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
export const isSmall = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 1024;

/** On a phone, one screen shows at a time. On a laptop all three do. */
export async function goTo(page: Page, tab: "Partner" | "Station" | "Case"): Promise<void> {
  if (isSmall(page)) await page.getByRole("navigation", { name: "Screens" }).getByRole("button", { name: tab }).click();
}

export async function breakSlot(page: Page, fault = "Charger failed", slot: number | null = 3): Promise<void> {
  await goTo(page, "Station");
  await page.getByRole("combobox", { name: "Fault", exact: true }).selectOption({ label: fault });
  if (slot !== null) await page.getByRole("combobox", { name: "Slot of the fault" }).selectOption(String(slot));
  await settled(page);
  await button(page, "Break").click();
}

/** The phone shows this screen, whether or not it is the tab in front. */
export async function expectScreen(page: Page, screen: string, timeout = 5_000): Promise<void> {
  await expect(phone(page)).toHaveAttribute("data-screen", screen, { timeout });
}

/** Does what the phone asks, by hand, and gives the readings time to show it. */
export async function doIt(page: Page): Promise<void> {
  await goTo(page, "Station");
  await settled(page);
  await button(page, "Do it").click();
  await expect(page.getByTestId("hands")).toContainText("Done");
  await page.waitForTimeout(3_500);
  await goTo(page, "Partner");
  await settled(page);
}

export async function report(page: Page, text: string): Promise<void> {
  await goTo(page, "Partner");
  await page.getByRole("textbox", { name: HI.report }).fill(text);
  await settled(page);
  await button(page, HI.send).click();
}

export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const wide = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll("main, main section, [data-testid=phone], [data-testid=phone] div")]
      .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== "visible")
      .map((element) => `${element.tagName}#${element.id} ${element.scrollWidth} > ${element.clientWidth}`));
  expect(wide).toEqual([]);
}

export async function expectAccessible(page: Page): Promise<void> {
  await settled(page);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html.slice(0, 160)).join(" | ")}`)).toEqual([]);
}

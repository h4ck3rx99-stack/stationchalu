import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { LAPTOP, PHONE, breakSlot, button, expectScreen, goTo, open } from "./helpers";

const SMALL = { width: 360, height: 480 };
/** At x10 this holds five on-off cycles of a loose connector, at x60 thirty. */
const WATCH_MS = 10_000;
const FAULTS: readonly [label: string, slot: number | null][] = [
  ["Something not on our list", 3], ["Power cut in the area", null], ["Station supply tripped", null],
  ["Low or unstable voltage", null], ["Charger failed", 3], ["Charger overheated", 3],
  ["Loose or dirty connector", 3], ["Battery protection fault", 3], ["Battery deeply discharged", 3],
  ["Battery overheating", 3], ["Station offline only", null],
];

async function atSpeed(page: Page, speed: number): Promise<void> {
  await page.getByRole("combobox", { name: "Clock speed" }).selectOption(String(speed));
  await expect(page.getByRole("combobox", { name: "Clock speed" })).toHaveValue(String(speed));
}
async function another(context: BrowserContext, size: { width: number; height: number }, tab: "Partner" | "Station" | "Case"): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize(size);
  await page.goto("/");
  await expect(page.getByTestId("phone")).toBeAttached();
  await goTo(page, tab);
  return page;
}

/**
 * Watches every control for a while. While the same controls are offered, none
 * may change its place. What is offered goes by name, not by the numbers in it.
 */
function moves(page: Page, forMs: number): Promise<string[]> {
  return page.evaluate(async (ms) => {
    const found = new Set<string>();
    const look = (): { offer: string; places: Map<string, string> } => {
      const places = new Map<string, string>();
      for (const control of document.querySelectorAll<HTMLElement>("main button, main select, main input, main a[href]")) {
        const box = control.getBoundingClientRect();
        if (box.width === 0) continue;
        const cause = control.closest("[data-testid^='cause-']")?.getAttribute("data-testid");
        const panel = control.closest("section[id]")?.id ?? "";
        const name = `${panel} ${cause ?? control.getAttribute("aria-label") ?? (control.textContent || control.tagName)}`;
        const scrolled = control.closest("[data-scrolls]")?.scrollTop ?? 0;
        places.set(name, `${Math.round(box.x)},${Math.round(box.y + scrolled)}`);
      }
      return { offer: [...places.keys()].join("|"), places };
    };
    let last = look();
    for (const end = performance.now() + ms; performance.now() < end; ) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      const now = look();
      if (now.offer === last.offer) {
        for (const [name, place] of now.places) if (last.places.get(name) !== place) found.add(`${name}: ${last.places.get(name)} to ${place}`);
      }
      last = now;
    }
    return [...found];
  }, forMs);
}

// Three faults in a test, each seen in four windows at once, for WATCH_MS at each speed. One session
// for both speeds, because the server limits how many are opened in a minute.
for (let first = 0; first < FAULTS.length; first += 3) {
  const some = FAULTS.slice(first, first + 3);
  test(`nothing moves by itself: ${some.map(([label]) => label).join(", ")}`, async ({ browser }) => {
    test.setTimeout(90_000);
    await Promise.all(some.map(async ([label, slot]) => {
      const context = await browser.newContext();
      const laptop = await context.newPage();
      await open(laptop, LAPTOP);
      await breakSlot(laptop, label, slot);
      const pages = [
        laptop,
        await another(context, PHONE, "Station"),
        await another(context, PHONE, "Case"),
        await another(context, SMALL, "Partner"),
      ];
      for (const speed of [10, 60]) {
        await atSpeed(laptop, speed);
        const moved = await Promise.all(pages.map((page) => moves(page, WATCH_MS)));
        expect(moved, `${label} at x${speed}: 1280, 360 station, 360 case, 360x480 partner`).toEqual([[], [], [], []]);
      }
      await context.close();
    }));
  });
}

/** Taps the middle of the button as it is now, as a finger does: no waiting and no second try. */
async function tapOnce(page: Page, name: string | RegExp): Promise<void> {
  const target = page.getByRole("button", { name, exact: true }).first();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) throw new Error(`no ${String(name)}`);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
function commandsOf(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/command")) sent.push((request.postDataJSON() as { type: string }).type);
  });
  return sent;
}

for (const speed of [10, 30, 60]) {
  test(`every tap on the station sends one command, with a loose connector at x${speed}`, async ({ browser }) => {
    test.setTimeout(90_000);
    await Promise.all([LAPTOP, PHONE, SMALL].map(async (size) => {
      const label = `${size.width}x${size.height}`;
      const context = await browser.newContext();
      const page = await context.newPage();
      await open(page, size);
      await atSpeed(page, speed);
      await breakSlot(page, "Loose or dirty connector");
      await goTo(page, "Partner");
      await expectScreen(page, "check");
      await goTo(page, "Station");
      const [breaker, doer] = [await another(context, size, "Station"), await another(context, size, "Station")];

      const place = async (): Promise<void> => {
        const sent = commandsOf(page);
        for (let i = 1; i <= 12; i += 1) {
          await tapOnce(page, "Place");
          await page.waitForTimeout(1_500);
          expect(sent, `Place, tap ${i}, ${label}`).toHaveLength(i);
        }
      };
      // "Repair" goes away with its fault, so it takes turns with "Break".
      const breakAndRepair = async (): Promise<void> => {
        await breaker.getByRole("combobox", { name: "Fault", exact: true }).selectOption({ label: "Loose or dirty connector" });
        const sent = commandsOf(breaker);
        for (let i = 1; i <= 24; i += 1) {
          await tapOnce(breaker, i % 2 === 1 ? /^Repair/ : "Break");
          await breaker.waitForTimeout(1_500);
          expect(sent.at(-1), `tap ${i}, ${label}`).toBe(i % 2 === 1 ? "repair" : "inject_fault");
          expect(sent, `Break and Repair, tap ${i}, ${label}`).toHaveLength(i);
        }
      };
      // "Do it" is offered once for each instruction. A reload offers it again.
      const doIt = async (): Promise<void> => {
        const sent = commandsOf(doer);
        for (let i = 1; i <= 12; i += 1) {
          await tapOnce(doer, "Do it");
          await expect(doer.getByTestId("hands")).toContainText("Done");
          await doer.waitForTimeout(1_000);
          expect(sent, `Do it, tap ${i}, ${label}`).toHaveLength(i);
          await doer.reload();
          await expect(doer.getByTestId("phone")).toBeAttached();
          await goTo(doer, "Station");
          await expect(button(doer, "Do it")).toBeVisible();
        }
      };
      await Promise.all([place(), breakAndRepair(), doIt()]);
      await context.close();
    }));
  });
}

test("the buttons of the simulator stay where they are when the last fault goes", async ({ page }) => {
  await open(page, PHONE);
  await goTo(page, "Station");
  const places: number[] = [];
  const note = async (): Promise<void> => {
    // Within the panel: what is above it may change.
    places.push(await page.getByTestId("bench").evaluate((bench) => {
      const place = [...bench.querySelectorAll("button")].find((each) => each.textContent === "Place");
      return Math.round((place?.getBoundingClientRect().top ?? 0) - bench.getBoundingClientRect().top);
    }));
  };
  await note();
  await breakSlot(page);
  await expect(page.getByRole("button", { name: "Repair: Charger failed" })).toBeVisible();
  await note();
  await page.getByRole("button", { name: "Repair: Charger failed" }).click();
  await expect(page.getByText("Nothing is broken.")).toBeVisible();
  await note();
  expect(new Set(places).size, places.join()).toBe(1);
});

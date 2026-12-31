import { expect, test, type Page } from "@playwright/test";
import { HI, LAPTOP, PHONE, breakSlot, button, expectScreen, goTo, open, phone, report, settled } from "./helpers";

const SIZES = { "360x480": { width: 360, height: 480 }, "360x640": PHONE, "412x915": { width: 412, height: 915 }, "1280x720": LAPTOP } as const;
const GAPS = [150, 400, 900] as const;
const UNCLEAR = "बत्ती जल रही है";

/** Every command the page sends from now on. */
function commands(page: Page): Record<string, unknown>[] {
  const sent: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/command")) sent.push(request.postDataJSON() as Record<string, unknown>);
  });
  return sent;
}

/** Two taps at one point, however the screen changes between them. */
async function doubleTap(page: Page, name: string, gap: number): Promise<void> {
  await button(page, name).scrollIntoViewIfNeeded();
  await settled(page);
  const box = await button(page, name).boundingBox();
  if (box === null) throw new Error(`no ${name}`);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(x, y);
  await page.waitForTimeout(gap);
  await page.mouse.click(x, y);
}

/** Makes the next command also raise the danger question, as when someone else reports it at that moment. */
async function dangerWithNextCommand(page: Page): Promise<void> {
  await page.route("**/api/command", async (route) => {
    await page.request.post("/api/command", { data: { type: "report", text: UNCLEAR } });
    await route.continue();
  }, { times: 1 });
}

for (const [size, viewport] of Object.entries(SIZES)) {
  test(`a stray second tap never answers the danger question at ${size}`, async ({ browser }) => {
    test.setTimeout(60_000);
    // One session for each button, three gaps in each: the server limits how many are opened in a minute.
    await Promise.all((["send", "fixed", "answer"] as const).map(async (from) => {
      const context = await browser.newContext();
      const page = await context.newPage();
      await open(page, viewport);
      const begin = async (): Promise<void> => {
        if (from !== "send") await breakSlot(page);
        await goTo(page, "Partner");
        await expectScreen(page, from === "send" ? "home" : "check");
      };
      await begin();
      const sent = commands(page);
      for (const gap of GAPS) {
        if (from === "send") await page.getByRole("textbox", { name: HI.report }).fill(UNCLEAR);
        else await dangerWithNextCommand(page);
        await doubleTap(page, { send: HI.send, fixed: HI.fixed, answer: HI.notSure }[from], gap);
        await expect(phone(page)).toHaveAttribute("data-screen", /hazard/);
        await page.waitForTimeout(150);
        const answers = sent.filter((each) => each.type === "answer_hazard_question").map((each) => String(each.answer));
        expect(answers.filter((each) => ["no", "yes", "not_sure"].includes(each)), `${from}, ${gap} ms`).toEqual([]);
        if (answers.length > 0) {
          // The second tap hit an item of the list. That raises the danger, which is the safe mistake.
          await expectScreen(page, "hazard");
          await goTo(page, "Station");
          await settled(page);
          await button(page, "Reset").click();
          await expectScreen(page, "home");
          await begin();
          sent.length = 0;
          continue;
        }

        // A person who has read the list can answer, and the case goes on.
        await page.getByRole("button", { name: "बिजली का झटका", exact: true }).scrollIntoViewIfNeeded();
        await settled(page);
        await button(page, HI.no).click();
        await expect(phone(page)).not.toHaveAttribute("data-screen", /hazard/);
        sent.length = 0;
      }
      await context.close();
    }));
  });

  test(`"No" lies on no spot that was a button before, at ${size}`, async ({ page }) => {
    await open(page, viewport);
    const spots: { name: string; x: number; y: number; width: number; height: number }[] = [];
    const remember = async (): Promise<void> => {
      for (const each of await phone(page).locator("button:visible").all()) {
        // Only the part that can be seen and tapped, not what is scrolled away under the lower rows.
        const box = await each.evaluate((element) => {
          const own = element.getBoundingClientRect();
          const view = element.closest("[data-scrolls]")?.getBoundingClientRect() ?? own;
          const [x, y] = [Math.max(own.x, view.x), Math.max(own.y, view.y)];
          return { x, y, width: Math.min(own.right, view.right) - x, height: Math.min(own.bottom, view.bottom) - y };
        });
        if (box.width > 0 && box.height > 0) spots.push({ name: (await each.textContent()) ?? "", ...box });
      }
    };
    await remember();
    await breakSlot(page);
    await goTo(page, "Partner");
    await expectScreen(page, "check");
    await remember();
    await settled(page);
    await button(page, HI.callTechnician).click();
    await expectScreen(page, "technician");
    await remember();
    await report(page, UNCLEAR);
    await expectScreen(page, "hazard_question");
    const no = await button(page, HI.no).boundingBox();
    if (no === null) throw new Error("no No");
    const under = spots.filter((spot) =>
      spot.x < no.x + no.width && no.x < spot.x + spot.width && spot.y < no.y + no.height && no.y < spot.y + spot.height);
    expect(under.map((spot) => spot.name)).toEqual([]);
  });
}

test("the danger buttons are not ready at first, but an item counts at once", async ({ page }) => {
  await open(page, PHONE);
  const sent = commands(page);
  await report(page, UNCLEAR);
  await expectScreen(page, "hazard_question");
  await expect(page.locator("#panel-partner")).toHaveAttribute("data-settling", "");
  await button(page, HI.no).click({ force: true });
  await button(page, HI.notSure).click({ force: true });
  expect(sent.filter((each) => each.type === "answer_hazard_question")).toEqual([]);
  await page.getByRole("button", { name: "चिंगारी", exact: true }).click();
  await expectScreen(page, "hazard");
});

test("a double tap on an answer never answers the next question", async ({ browser }) => {
  await Promise.all(GAPS.map(async (gap) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await open(page, PHONE);
    await breakSlot(page);
    await goTo(page, "Partner");
    await expectScreen(page, "check");
    await settled(page);
    const sent = commands(page);
    await doubleTap(page, HI.doesNotCharge, gap);
    await page.waitForTimeout(800);
    expect(sent.filter((each) => each.type === "answer_check"), `${gap} ms`).toHaveLength(1);
    await context.close();
  }));
});

test("one tap, one command, however slow the network is", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  await page.route("**/api/command", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  const sent = commands(page);
  const box = await button(page, HI.fixed).boundingBox();
  if (box === null) throw new Error("no button");
  for (let i = 0; i < 8; i += 1) {
    await page.mouse.click(box.x + 20, box.y + 20);
    await page.waitForTimeout(40);
  }
  await expect(button(page, HI.fixed)).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("refusal")).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("an old refusal is not shown as the current fault", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  await button(page, HI.fixed).click();
  await expect(page.getByTestId("refusal")).toBeVisible();
  await settled(page);
  await button(page, HI.okay).click();
  await expect(phone(page)).toContainText("करंट नहीं आ रहा है");
  await button(page, "Repair: Charger failed").click();
  // Nobody answers anything: the case is still open, but slot 3 charges again.
  await expect(page.getByTestId("slot-3")).toContainText("Charging");
  // Half a simulated minute of good readings is 3 seconds here. A screen that asks every 1.5 seconds sees the first
  // of them up to 1.5 late, and the last one too.
  await expect(phone(page)).not.toContainText("करंट नहीं आ रहा है", { timeout: 7_000 });
  await expect(page.getByTestId("condition-charging_current_above_threshold")).toHaveAttribute("data-status", "idle");
  await expect(page.getByTestId("refused-line")).toContainText(/Refused at \d:\d\d:\d\d/);
  await expect(page.getByTestId("refused-line")).toHaveAttribute("data-past", "true");
});

test("a refusal disappears from the phone while it is still open there", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  await button(page, HI.fixed).click();
  await expect(page.getByTestId("refusal")).toBeVisible();
  await settled(page);
  await button(page, "Repair: Charger failed").click();
  // Long enough to be read, then gone, because the slot really charges.
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("refusal")).toBeVisible();
  await expect(page.getByTestId("refusal")).toHaveCount(0, { timeout: 8_000 });
});

test("a refusal stays while the fault only flickers", async ({ page }) => {
  await open(page);
  await page.getByRole("combobox", { name: "Clock speed" }).selectOption("1");
  await expect(page.getByRole("combobox", { name: "Clock speed" })).toHaveValue("1");
  await breakSlot(page, "Loose or dirty connector");
  await expectScreen(page, "check");
  await settled(page);
  await button(page, HI.fixed).click();
  await expect(page.getByTestId("refusal")).toBeVisible();
  // At x1 the contact is lost for 10 s and back for 10 s: 12 s hold several good readings.
  for (let i = 0; i < 24; i += 1) {
    await page.waitForTimeout(500);
    await expect(page.getByTestId("refusal")).toBeVisible({ timeout: 100 });
  }
  await button(page, HI.okay).click();
  await expect(page.getByTestId("refusal")).toHaveCount(0);
});

for (const [name, answer] of [["Yes", HI.yes], ["Not sure", HI.notSure], ["an item", "चिंगारी"]] as const) {
  test(`in a danger, ${name} goes ahead of a command that hangs`, async ({ page }) => {
    await open(page);
    await report(page, UNCLEAR);
    await expectScreen(page, "hazard_question");
    await settled(page);
    await page.route("**/api/command", (route) =>
      (route.request().postDataJSON() as { type: string }).type === "place_battery" ? undefined : route.continue());
    await button(page, "Place").click();
    await expect(button(page, "Break")).toHaveAttribute("aria-disabled", "true");
    await expect(button(page, answer)).not.toHaveAttribute("aria-disabled", "true");
    await button(page, answer).click();
    await expectScreen(page, "hazard", 2_000);
  });
}

test("changing tabs does not block the next tap", async ({ page }) => {
  await open(page, PHONE);
  await breakSlot(page);
  await goTo(page, "Partner");
  await expectScreen(page, "check");
  await settled(page);
  const sent = commands(page);
  await goTo(page, "Station");
  await goTo(page, "Partner");
  await button(page, HI.notSure).click();
  await expect.poll(() => sent.length).toBe(1);
});

test("a danger question that comes while another tab is open waits until it has been seen", async ({ page }) => {
  await open(page, PHONE);
  await report(page, "बैटरी चार्ज नहीं हो रही है");
  await goTo(page, "Station");
  await page.request.post("/api/command", { data: { type: "report", text: UNCLEAR } });
  // It comes to the front by itself.
  await expect(page.getByTestId("hazard-question")).toBeVisible();
  await expect(page.locator("#panel-partner")).toHaveAttribute("data-settling", "");
  const sent = commands(page);
  await button(page, HI.no).click({ force: true });
  expect(sent).toEqual([]);
});

test("notices go when they no longer apply", async ({ page, context }) => {
  await open(page);
  await settled(page);
  await context.setOffline(true);
  await page.getByRole("textbox", { name: HI.report }).fill("बैटरी चार्ज नहीं हो रही है");
  await settled(page);
  await button(page, HI.send).click();
  await expect(page.getByTestId("outage")).toContainText("इंटरनेट नहीं है");
  await expect(page.getByTestId("unsent-message")).toContainText("आपका संदेश अभी नहीं पहुँचा है");
  await context.setOffline(false);
  await expect(page.getByTestId("outage")).toHaveCount(0);
  await expect(phone(page).getByRole("status")).toHaveCount(0);
  // What was typed was sent by itself, once, and is not left to be sent again.
  await expect(phone(page)).not.toHaveAttribute("data-screen", "home");
  await expect(page.getByRole("textbox", { name: HI.report })).toHaveValue("");
  const { cases } = (await (await page.request.get("/api/state")).json()) as { cases: { timeline: { type: string }[] }[] };
  expect(cases.flatMap((each) => each.timeline).filter((each) => each.type === "case_reported")).toHaveLength(1);
});

test("readings are shown as old after 3 seconds without news", async ({ page }) => {
  await open(page);
  // With nothing open it asks only every 10 seconds, so there has to be something.
  await breakSlot(page);
  await expectScreen(page, "check");
  await expect(page.getByTestId("old")).toHaveCount(0);
  // The network hangs: no answer and no error.
  await page.route("**/api/state", () => undefined);
  await expect(page.getByTestId("old")).toContainText(/last seen \d:\d\d:\d\d/i, { timeout: 5_000 });
  await expect(page.getByTestId("slots")).toHaveAttribute("data-old", "true");
  await page.unroute("**/api/state");
});

test("a long text without spaces never widens the phone", async ({ page }) => {
  await open(page, PHONE);
  await report(page, "क".repeat(500));
  await expect(phone(page)).not.toHaveAttribute("data-screen", "home");
  const wide = await phone(page).evaluate((element) => [...element.querySelectorAll("*")].filter((each) => each.scrollWidth > each.clientWidth + 1 && each.clientWidth > 0 && each.tagName !== "INPUT" && !each.classList.contains("sr-only") && getComputedStyle(each).overflowX !== "visible").map((each) => `${each.tagName} ${each.className.toString().slice(0, 80)} ${each.scrollWidth} > ${each.clientWidth}`));
  expect(wide).toEqual([]);
});

test("two tabs: an answer to a question that has changed is refused, says so, and shows the new one", async ({ context, page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  const old = await context.newPage();
  await open(old);
  await expectScreen(old, "check");
  const asked = await old.getByTestId("check").textContent();
  // This tab hears nothing more until it answers, like one that was in the background.
  await old.route("**/api/state", (route) => route.abort());

  await settled(page);
  await button(page, HI.doesNotCharge).click();
  await expect(page.getByTestId("check")).not.toHaveText(asked ?? "");

  await old.bringToFront();
  await expect(old.getByTestId("check")).toHaveText(asked ?? "");
  await settled(old);
  await button(old, HI.charges).click();
  await expect(phone(old)).toContainText("सवाल बदल गया है। कृपया फिर से देखिए।");
  await expect(old.getByTestId("check")).not.toHaveText(asked ?? "");
});

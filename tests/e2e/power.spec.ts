import { expect, test, type Page } from "@playwright/test";
import { HI, LAPTOP, PHONE, button, expectAccessible, expectNoSidewaysScroll, expectScreen, goTo, open, phone, report, settled } from "./helpers";

const post = (page: Page, body: Record<string, unknown>): Promise<number> =>
  page.evaluate((command) => fetch("/api/command", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
  }).then((response) => response.status), body);

/** A confirmed power cut with the router down, at the highest speed: 10 silent minutes take 10 seconds. */
async function askedAboutPower(page: Page): Promise<void> {
  // Up to 10 seconds until a calm screen asks again, 10 for the silence, and then the test itself.
  test.setTimeout(60_000);
  await post(page, { type: "inject_fault", causeId: "C1" });
  for (let i = 0; i < 4; i += 1) {
    const check = await page.evaluate(() => fetch("/api/state").then((response) => response.json())
      .then((state) => state.cases[0]?.currentCheck?.id ?? null)) as string | null;
    if (check === null) break;
    await post(page, { type: "answer_check", checkId: check, answer: check === "check_neighbour_power" ? "no" : "not_sure" });
  }
  // Nothing was open when these commands went past the screen, and then it asks every 10 seconds only.
  await expectScreen(page, "waiting_power", 15_000);
  await post(page, { type: "set_speed", speed: 60 });
  await post(page, { type: "inject_fault", causeId: "C10" });
  await expectScreen(page, "power_question", 20_000);
}

for (const [name, size] of [["1280 x 720", LAPTOP], ["360 x 640", PHONE]] as const) {
  test(`"Is the power back?" at ${name}: a picture, three answers, read aloud, then a moment for the station`, async ({ page }) => {
    await open(page, size);
    await askedAboutPower(page);
    const question = page.getByTestId("check");
    await expect(question).toContainText("क्या बिजली वापस आ गई है?");
    await expect(question.locator("img")).toHaveJSProperty("complete", true);
    expect(await question.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    for (const answer of [HI.yes, HI.no, HI.notSure]) await expect(button(page, answer)).toBeInViewport({ ratio: 1 });
    expect(await page.getByTestId("listen").getAttribute("data-speech")).toBe(`क्या बिजली वापस आ गई है? ${HI.yes}, ${HI.no}, ${HI.notSure}`);
    if (size === PHONE) await expectNoSidewaysScroll(page);
    await expectAccessible(page);

    await settled(page);
    await button(page, HI.yes).click();
    await expect(phone(page)).toContainText("स्टेशन के चालू होने का इंतज़ार है।");
    // Two simulated minutes later the station is still silent, so the search goes on.
    await expect(phone(page)).not.toHaveAttribute("data-screen", /power/, { timeout: 10_000 });
    await goTo(page, "Case");
    await expect(page.getByTestId("case")).toContainText("The partner says the power is back, but the station still sends no readings.");
  });
}

test("a tap meant for the screen before never answers the question about the power", async ({ page }) => {
  await open(page);
  await post(page, { type: "set_speed", speed: 60 });
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.postData()?.includes("answer_power_question")) sent.push(request.postData() ?? "");
  });
  // Taps Yes in the very moment it appears, before it could be read.
  await page.evaluate((yes) => {
    const watcher = new MutationObserver(() => {
      if (document.querySelector("[data-screen=power_question]") === null) return;
      const found = [...document.querySelectorAll<HTMLButtonElement>("[data-testid=check] button")].find((each) => each.textContent === yes);
      if (found === undefined) return;
      watcher.disconnect();
      document.body.dataset.tapped = "yes";
      found.click();
    });
    watcher.observe(document.body, { subtree: true, childList: true, attributes: true });
  }, HI.yes);
  await askedAboutPower(page);
  await expect(page.locator("body")).toHaveAttribute("data-tapped", "yes");
  await settled(page);
  await expectScreen(page, "power_question");
  expect(sent).toEqual([]);
  await settled(page);
  await button(page, HI.no).click();
  await expectScreen(page, "waiting_power");
  expect(sent).toHaveLength(1);
});

test("Fixed is no answer to the question about the power, and a typed yes is", async ({ page }) => {
  await open(page, PHONE);
  await askedAboutPower(page);
  await settled(page);
  await button(page, HI.fixed).click();
  await expect(phone(page)).toContainText("पहले बताइए, क्या बिजली वापस आ गई है?");
  await expectScreen(page, "power_question");
  for (const answer of [HI.yes, HI.no, HI.notSure]) await expect(button(page, answer)).toBeInViewport({ ratio: 1 });
  await report(page, "bijli aa gayi");
  await expect(phone(page)).toContainText("स्टेशन के चालू होने का इंतज़ार है।");
});

test("a trip looks like a power cut: after No the neighbours are asked about, with the stored picture, and a technician goes", async ({ page }) => {
  await open(page, PHONE);
  await post(page, { type: "report", text: "slot 3 charge nahi ho raha" });
  await expectScreen(page, "check");
  await post(page, { type: "inject_fault", causeId: "C2" });
  await post(page, { type: "set_speed", speed: 60 });
  await expectScreen(page, "power_question", 20_000);
  await settled(page);
  await button(page, HI.no).click();
  const question = page.getByTestId("check");
  await expect(question).toContainText("कृपया देखिए, क्या आस-पास की दुकानों में बिजली आ रही है?");
  await expect(question.locator("img")).toHaveJSProperty("complete", true);
  expect(await question.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(await page.getByTestId("listen").getAttribute("data-speech")).toContain("आस-पास की दुकानों में");
  await expectNoSidewaysScroll(page);
  await expectAccessible(page);
  await settled(page);
  for (const answer of ["हां, बिजली है", "नहीं, बिजली नहीं है"]) await expect(button(page, answer)).toBeInViewport({ ratio: 1 });
  await button(page, HI.fixed).click();
  await expect(phone(page)).toContainText("पहले बताइए, क्या आस-पास की दुकानों में बिजली आ रही है?");
  await settled(page);
  await button(page, "हां, बिजली है").click();
  await expectScreen(page, "technician", 15_000);
});

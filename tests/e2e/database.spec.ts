import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { expect, request as playwrightRequest, test, type Page } from "@playwright/test";
import type { AppState } from "../../lib/engine";
import { HI, PHONE, button, expectAccessible, expectNoSidewaysScroll, expectScreen, open, phone, settled } from "./helpers";

/** A production server with a real database, which really stops and comes back. One test after the other. */
test.describe.configure({ mode: "serial" });

let data: PGlite;
let socket: PGLiteSocketServer | null = null;
async function startDatabase(): Promise<void> {
  const { databasePort } = test.info().project.metadata as { databasePort: number };
  socket = new PGLiteSocketServer({ db: data, port: databasePort, host: "127.0.0.1", maxConnections: 5 });
  await socket.start();
}
async function stopDatabase(): Promise<void> {
  await socket?.stop();
  socket = null;
}
test.beforeAll(async () => {
  data = await PGlite.create();
});
test.afterAll(async () => {
  await data.close();
});
test.beforeEach(startDatabase);
test.afterEach(stopDatabase);

const stateOf = async (page: Page): Promise<AppState> => (await (await page.request.get("/api/state")).json()) as AppState;
/** Approved word for word. The first sentence stands alone, above the number. */
const FIRST = { hi: "सबको दूर ले जाएँ और अभी 112 पर कॉल करें।", en: "Move everyone away and call 112 now." };
const REST = {
  hi: "आपकी सूचना अभी हम तक नहीं पहुँची है। यह पेज खुला रखें। हम इसे भेजने की कोशिश कर रहे हैं।",
  en: "Your report has not reached us yet. Keep this page open. We are still trying to send it.",
};
const NOT_SENT = [FIRST.hi, REST.hi, FIRST.en, REST.en];
const advice = (page: Page) => page.getByTestId("outage-danger");
async function expectUnsent(page: Page): Promise<void> {
  await expect(advice(page)).toBeVisible();
  for (const words of ["सभी लोग स्टेशन से दूर जाएं", "किसी भी चीज़ को हाथ न लगाएं", ...NOT_SENT]) await expect(advice(page)).toContainText(words);
  // Nobody has been told, so nothing may be promised.
  await expect(advice(page)).not.toContainText("arranging a technician");
  await expect(advice(page).getByRole("link")).toHaveAttribute("href", "tel:112");
  await expect(advice(page).getByRole("link")).toBeInViewport({ ratio: 1 });
}
/** Nobody touches anything from here on. */
async function expectSavedByItself(page: Page): Promise<void> {
  await expect(page.getByTestId("hazard")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByTestId("hazard").getByRole("link")).toBeInViewport({ ratio: 1 });
  const state = await stateOf(page);
  expect(state.cases).toHaveLength(1);
  expect(state.cases[0].state).toBe("HAZARD");
  expect(state.jobCards).toHaveLength(1);
}

test("a danger typed while the database is down is sent by itself when it is back, once", async ({ page }) => {
  await open(page, PHONE);
  await stopDatabase();
  await page.getByRole("textbox", { name: HI.report }).fill("स्लॉट 3 से धुआँ निकल रहा है");
  await settled(page);
  await page.keyboard.press("Enter");
  await expectUnsent(page);
  await expectNoSidewaysScroll(page);
  await expectAccessible(page);
  await page.reload();
  await expectUnsent(page);

  // From now on, the advice may not go for one moment.
  await page.evaluate(() => {
    const look = (): void => {
      if (document.querySelector("a[href='tel:112']") === null) document.body.dataset.gone = "yes";
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true });
    look();
  });
  await startDatabase();
  await expectSavedByItself(page);
  await expect(page.locator("body")).not.toHaveAttribute("data-gone", "yes");
  // The words have gone, so they are not sent again by a tap.
  await page.waitForTimeout(3_000);
  await expectSavedByItself(page);
});

test("a danger tapped in the list while the database is down is sent by itself when it is back", async ({ page }) => {
  await open(page, PHONE);
  await page.getByRole("textbox", { name: HI.report }).fill("बत्ती जल रही है");
  await settled(page);
  await button(page, HI.send).click();
  await expectScreen(page, "hazard_question");
  await settled(page);
  await stopDatabase();
  await button(page, "चिंगारी").click();
  await expectUnsent(page);
  await startDatabase();
  await expectSavedByItself(page);
});

test("without a connection: words that may be a danger are sent by themselves, and the list is there meanwhile", async ({ page, context }) => {
  await open(page, PHONE);
  await context.setOffline(true);
  await page.getByRole("textbox", { name: HI.report }).fill("स्लॉट 3 से धुआँ निकल रहा है");
  await settled(page);
  await page.keyboard.press("Enter");
  const waiting = page.getByTestId("unsent-message");
  for (const words of ["आपका संदेश अभी नहीं पहुँचा है। यह पेज खुला रखें। यह अपने आप दोबारा भेजा जाएगा।", "Your message has not been sent yet. Keep this page open. It will be sent again automatically.", "इनमें से कुछ हुआ है", "Has any of this happened"]) await expect(waiting).toContainText(words);
  await expect(waiting.getByRole("link")).toHaveAttribute("href", "tel:112");
  await expect(waiting.getByRole("link")).toBeInViewport({ ratio: 1 });
  await expectNoSidewaysScroll(page);
  await expectAccessible(page);
  // One tap in the list is a danger, and the advice comes at once.
  await waiting.getByRole("button", { name: /आग या धुआँ/ }).click();
  await expectUnsent(page);
  await context.setOffline(false);
  await expectSavedByItself(page);
  await expect(phone(page)).toBeVisible();
});

test("the second half of a double tap on Send never reports a danger from the list that appears there", async ({ page, context }) => {
  await open(page, PHONE);
  await context.setOffline(true);
  await page.getByRole("textbox", { name: HI.report }).fill("बैटरी चार्ज नहीं हो रही है");
  await settled(page);
  const send = await button(page, HI.send).boundingBox();
  if (send === null) throw new Error("no button");
  const [x, y] = [send.x + send.width / 2, send.y + send.height / 2];
  await page.mouse.click(x, y);
  await expect(page.getByTestId("unsent-message")).toBeVisible();
  // Something of the list lies under the finger now.
  expect(await page.evaluate(([left, top]) => document.elementFromPoint(left, top)?.closest("[data-testid=unsent-message] button") != null, [x, y] as const)).toBe(true);
  await page.mouse.click(x, y);
  await page.waitForTimeout(300);
  await expect(advice(page)).toHaveCount(0);
  await expect(page.getByTestId("unsent-message")).toBeVisible();
});

test("a danger that is not sent: the first sentence is the largest, 112 is right below it, and the voice starts with it", async ({ page }) => {
  await open(page, PHONE);
  await stopDatabase();
  await page.getByRole("textbox", { name: HI.report }).fill("धुआँ निकल रहा है");
  await settled(page);
  await page.keyboard.press("Enter");
  await expectUnsent(page);
  const screen = advice(page);
  const call = screen.getByRole("link");
  const touch = [screen.getByText("किसी भी चीज़ को हाथ न लगाएं", { exact: true }), screen.getByText("Do not touch anything", { exact: true })];
  const first = [screen.getByText(FIRST.hi, { exact: true }), screen.getByText(FIRST.en, { exact: true })];

  // All of it without scrolling, in both languages.
  for (const each of [...first, call, ...touch, screen.getByText(REST.hi, { exact: true }), screen.getByText(REST.en, { exact: true })]) await expect(each).toBeInViewport({ ratio: 1 });
  const top = async (each: typeof call): Promise<number> => (await each.boundingBox())?.y ?? NaN;
  const [hi, en, link] = [await top(first[0]), await top(first[1]), await top(call)];
  expect(hi).toBeLessThan(en);
  expect(en).toBeLessThan(link);
  for (const each of [...touch, screen.getByText(REST.hi, { exact: true })]) expect(await top(each)).toBeGreaterThan(link);

  // Nothing on the whole page is written larger, and nothing stands between the sentence and the number.
  const size = (each: typeof call): Promise<number> => each.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  const largestOther = await page.evaluate((sentences) => Math.max(...[...document.querySelectorAll<HTMLElement>("body *")]
    .filter((each) => each.checkVisibility() && [...each.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) && !sentences.includes(each.textContent ?? ""))
    .map((each) => parseFloat(getComputedStyle(each).fontSize))), [FIRST.hi, FIRST.en]);
  for (const each of first) expect(await size(each)).toBeGreaterThan(largestOther);
  const texts = await screen.evaluate((element) => (element as HTMLElement).innerText.split("\n").map((line) => line.trim()).filter(Boolean));
  expect(texts.slice(0, 2)).toEqual([FIRST.hi, FIRST.en]);
  expect(texts[2]).toContain("112");

  // The voice, in each language: the sentence, then the rest.
  const voices = screen.getByTestId("listen");
  await expect(voices).toHaveCount(2);
  await expect(voices.nth(0)).toHaveAttribute("data-speech", `${FIRST.hi} ${REST.hi} किसी भी चीज़ को हाथ न लगाएं।`);
  await expect(voices.nth(1)).toHaveAttribute("data-speech", `${FIRST.en} ${REST.en} Do not touch anything.`);
  await expectAccessible(page);

  // Once the server has it, the usual danger screen says so.
  await startDatabase();
  await expectSavedByItself(page);
  await expect(screen).toHaveCount(0);
  await expect(page.getByText(REST.hi)).toHaveCount(0);
  await expect(page.getByTestId("hazard")).toContainText("हम तकनीशियन का इंतज़ाम कर रहे हैं");
});

for (const [clock, hours] of [["5 hours behind", -5], ["5 hours ahead", 5]] as const) {
  test(`a Yes that waited offline until its danger was signed off is written down and raises nothing, with the phone's clock ${clock}`, async ({ page, context }) => {
    await page.clock.install({ time: Date.now() + hours * 3_600_000 });
    await open(page, PHONE);
    await page.getByRole("textbox", { name: HI.report }).fill("बत्ती जल रही है");
    await settled(page);
    await button(page, HI.send).click();
    await expectScreen(page, "hazard_question");
    await settled(page);
    await context.setOffline(true);
    await button(page, HI.yes).click();
    await expectUnsent(page);

    // Meanwhile somebody else in the same session deals with it.
    const { cookies } = await context.storageState();
    const other = await playwrightRequest.newContext({ baseURL: page.url(), extraHTTPHeaders: { cookie: cookies.map((each) => `${each.name}=${each.value}`).join("; ") } });
    const read = async (): Promise<AppState> => (await (await other.get("/api/state")).json()) as AppState;
    const { questionId } = (await read()).cases[0].hazard;
    for (const data of [{ type: "answer_hazard_question", caseId: "case-1", questionId, answer: "yes" }, { type: "technician_arrive", caseId: "case-1" }, { type: "sign_off", caseId: "case-1" }]) {
      expect((await other.post("/api/command", { data })).ok()).toBe(true);
    }
    await context.setOffline(false);

    // The partner sees how things stand, and can say at once if there is another danger.
    await expect(advice(page)).toHaveCount(0, { timeout: 12_000 });
    await expect(phone(page)).toHaveAttribute("data-screen", "verifying");
    const report = button(page, "खतरा बताएँ");
    await expect(report).toBeInViewport({ ratio: 1 });
    await expectAccessible(page);
    await page.waitForTimeout(3_000);
    let state = await read();
    expect(state.jobCards).toHaveLength(1);
    expect(state.cases.map((view) => view.hazard.status)).toEqual(["signed_off"]);
    expect(state.cases[0].timeline.filter((each) => each.text === "late answer, danger already signed off")).toHaveLength(1);

    await report.click();
    const list = page.getByTestId("danger-list");
    await expect(list.getByRole("button", { name: "बिजली का झटका" })).toBeInViewport({ ratio: 1 });
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    await settled(page);
    await list.getByRole("button", { name: "चिंगारी" }).click();
    await expect(page.getByTestId("hazard")).toBeVisible();
    state = await read();
    expect(state.jobCards).toHaveLength(2);
    expect(state.cases.some((view) => view.hazard.status === "active")).toBe(true);
    await other.dispose();
  });
}

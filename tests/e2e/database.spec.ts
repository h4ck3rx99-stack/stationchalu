import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { expect, test, type Page } from "@playwright/test";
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
const NOT_SENT = ["यह सूचना अभी नहीं पहुंची है", "This report has not been sent yet"];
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
  for (const words of ["आपका संदेश अभी नहीं पहुंचा है", "Your message has not been sent yet", "इनमें से कुछ हुआ है", "Has any of this happened"]) await expect(waiting).toContainText(words);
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

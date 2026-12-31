import { expect, test, type Page } from "@playwright/test";
import { HI, LAPTOP, PHONE, breakSlot, button, expectAccessible, expectNoSidewaysScroll, expectScreen, open, settled } from "./helpers";

/** Another page of the same visitor. */
async function also(page: Page, path: "/technician" | "/operations", size: { width: number; height: number }): Promise<Page> {
  const other = await page.context().newPage();
  await other.setViewportSize(size);
  await other.goto(path);
  await expect(other.getByRole("combobox", { name: "Clock speed" })).toBeVisible();
  return other;
}
const job = (page: Page) => page.getByTestId("job");
function commandsOf(page: Page): { type: string; note?: string | null }[] {
  const sent: { type: string }[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/command")) sent.push(request.postDataJSON() as { type: string });
  });
  return sent;
}

test("a full technician visit at 360 x 640, with a hot battery: refused while hot, then closed by the readings", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  const card = await also(page, "/technician", PHONE);
  await expect(card.getByTestId("no-job")).toContainText("अभी कोई काम नहीं है");
  const ops = await also(page, "/operations", LAPTOP);
  await breakSlot(page, "Battery overheating");

  // The danger brings the job by itself, with everything the technician has to know.
  await expect(job(card)).toHaveAttribute("data-status", "en_route", { timeout: 20_000 });
  await expect(job(card)).toContainText("खतरा: पहले जगह सुरक्षित करें");
  await expect(job(card)).toContainText("स्टेशन 1, स्लॉट 3");
  await expect(card.getByTestId("job-part")).toHaveText("बैटरी");
  await expect(card.getByTestId("job-readings")).toContainText(/\d\d °C/);
  await expectNoSidewaysScroll(card);
  await expectAccessible(card);
  await button(card, "English").click();
  await expect(job(card)).toContainText("Station 1, slot 3");
  await expect(card.getByTestId("job-part")).toHaveText("Battery");

  // A double tap on "arrived" must not sign the danger off.
  const sent = commandsOf(card);
  await settled(card);
  const arrived = await button(card, "I have arrived").boundingBox();
  if (arrived === null) throw new Error("no button");
  for (const gap of [150, 500]) {
    await card.mouse.click(arrived.x + arrived.width / 2, arrived.y + arrived.height / 2);
    await card.waitForTimeout(gap);
  }
  await expect(job(card)).toHaveAttribute("data-status", "on_site");
  expect(sent.map((each) => each.type)).toEqual(["technician_arrive"]);

  // Still hot: the refusal names the slot and its temperature.
  await settled(card);
  await button(card, "Sign off and start the check").click();
  await expect(card.getByTestId("job-hint")).toHaveText(/^Cannot sign off yet\. Slot 3 is hot and not cooling yet: \d+(\.\d)?\s°C\.$/);
  await expect(job(card)).toHaveAttribute("data-status", "on_site");
  await expectAccessible(card);

  // Repaired on the station screen. Once the battery cools, the same button works.
  await button(page, "Repair: Battery overheating").click();
  await expect(async () => {
    if (await card.getByTestId("job-held").count() > 0) return;
    await card.getByRole("textbox", { name: "Note (optional)" }).fill("Battery replaced and tested");
    await button(card, "Sign off and start the check").click({ timeout: 1_000 });
    await expect(card.getByTestId("job-held")).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 40_000 });
  expect(sent.at(-1)).toMatchObject({ type: "sign_off", note: "Battery replaced and tested" });
  await expect(ops.getByTestId("closed-cases")).toContainText("Station 1, slot 3", { timeout: 45_000 });
  await expect(job(card)).toHaveAttribute("data-status", "done");
  await expect(job(card)).toContainText("This job is finished.");
});

test("rerouted drivers are on the map and in the list, and the danger is on top", async ({ page }) => {
  await open(page);
  const ops = await also(page, "/operations", LAPTOP);
  for (const driver of ["a", "b"]) await expect(ops.getByTestId(`driver-sim-driver-${driver}`)).toContainText("coming to Station 1");
  await expect(ops.getByTestId("map")).toBeVisible();
  await expect(ops.getByText("Simulated map.", { exact: true })).toBeVisible();
  await expectAccessible(ops);

  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  await button(page, HI.callTechnician).click();
  await expect(ops.getByTestId("ops-case-1")).toContainText("Technician 1 is on the way");
  for (const driver of ["a", "b"]) {
    const line = ops.getByTestId(`driver-sim-driver-${driver}`);
    await expect(line).toHaveAttribute("data-status", "rerouted");
    await expect(line).toContainText(/sent to Station \d/);
    await expect(line).toContainText(/\d\.\d km by road/);
    // The map says the same as the list.
    const station = await ops.getByTestId(`line-sim-driver-${driver}`).getAttribute("data-to");
    await expect(line).toContainText(`sent to Station ${station?.slice(-1)}`);
  }
  await expect(ops.getByTestId("stock")).toContainText("has a fault");

  // A danger that starts later goes above the older case.
  await page.request.post("/api/command", { data: { type: "report", text: "slot 6 se dhuan nikal raha hai", slot: 6 } });
  const cases = ops.getByTestId("open-cases").getByRole("listitem");
  await expect(cases).toHaveCount(2);
  await expect(cases.first()).toHaveAttribute("data-danger", "true");
  await expect(cases.first()).toContainText("slot 6");
  await expect(cases.last()).toContainText("slot 3");
  // The downtime runs in simulated time.
  const before = await cases.last().getByTestId("downtime").textContent();
  await expect(cases.last().getByTestId("downtime")).not.toHaveText(before ?? "");
  await expectAccessible(ops);
});

test("a driver whom nobody can serve is shown with the reason, in the list and on the map", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await settled(page);
  await button(page, HI.callTechnician).click();
  await expectScreen(page, "technician");
  // Nobody repairs anything, so the batteries kept for the drivers run out twice.
  await page.getByRole("combobox", { name: "Clock speed" }).selectOption("60");
  const ops = await also(page, "/operations", LAPTOP);
  const line = ops.getByTestId("driver-sim-driver-a");
  await expect(line).toHaveAttribute("data-status", "unserved", { timeout: 60_000 });
  await expect(line).toContainText("cannot be served");
  await expect(line).toContainText("ran out 2 times");
  await expect(line).toContainText("please call");
  await expect(ops.getByTestId("map-sim-driver-a")).toHaveAttribute("data-status", "unserved");
  await expect(ops.getByTestId("map-sim-driver-a")).toContainText("not served");
  await expect(ops.getByTestId("line-sim-driver-a")).toHaveCount(0);
});

test("the links lead through all screens in one session, also on a phone", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  const links = page.getByRole("navigation", { name: "All screens" });
  await links.getByRole("link", { name: "Operations" }).click();
  await expect(page.getByTestId("ops-case-1")).toContainText("slot 3");
  await links.getByRole("link", { name: "Technician" }).click();
  await expect(page.getByTestId("no-job")).toBeVisible();
  await links.getByRole("link", { name: "Station" }).click();
  await expectScreen(page, "check");
  await page.setViewportSize(PHONE);
  await page.getByRole("navigation", { name: "Screens", exact: true }).getByRole("button", { name: "Case" }).click();
  await links.filter({ visible: true }).getByRole("link", { name: "Operations" }).click();
  await expect(page.getByTestId("ops-case-1")).toBeVisible();
  // One below the other: the map never lies under the cases.
  const [cases, map] = [await page.getByTestId("ops-case-1").boundingBox(), await page.getByTestId("map").boundingBox()];
  expect(map?.y).toBeGreaterThan((cases?.y ?? 0) + (cases?.height ?? 0));
  expect(map?.height).toBeGreaterThan(300);
  await expectNoSidewaysScroll(page);
  await expectAccessible(page);
});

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
  // Cooling and the 3 minutes of proof take a while, so let the rest of the visit go faster.
  await page.getByRole("combobox", { name: "Clock speed" }).selectOption("30");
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
  // With nothing open, a screen asks every 10 seconds only.
  await expect(ops.getByTestId("ops-case-1")).toContainText("Technician 1 is on the way", { timeout: 15_000 });
  for (const driver of ["a", "b"]) {
    const line = ops.getByTestId(`driver-sim-driver-${driver}`);
    await expect(line).toHaveAttribute("data-status", "rerouted");
    await expect(line).toContainText(/sent to Station \d/);
    await expect(line).toContainText(/\d\.\d km by road/);
    // The map says the same as the list.
    const station = await ops.getByTestId(`line-sim-driver-${driver}`).getAttribute("data-to");
    await expect(line).toContainText(`sent to Station ${station?.slice(-1)}`);
  }
  await expect(ops.getByTestId("stock")).toContainText("Fault shown");
  await expect(ops.getByTestId("map-sim-station-1")).toContainText("Fault shown");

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
  await expect(line).toContainText("2 reservations ran out");
  await expect(line).not.toContainText("closed");
  await expect(line).toContainText("Operations must call this driver.");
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

test("while something is left to do, the job card points to it and never says there is nothing", async ({ page }) => {
  test.setTimeout(60_000);
  await open(page);
  await breakSlot(page, "Station offline only", null);
  await page.request.post("/api/command", { data: { type: "report", text: "station theek nahi hai" } });
  await page.request.post("/api/command", { data: { type: "request_technician" } });
  const card = await also(page, "/technician", PHONE);
  await button(card, "English").click();
  await settled(card);
  await button(card, "I have arrived").click();
  await expect(job(card)).toHaveAttribute("data-status", "on_site");
  await button(page, "Repair: Station offline only").click();

  // Slot 8 holds a full battery, which can never prove that the slot charges.
  await expect(card.getByTestId("job-todo")).toContainText("The battery in slot 8 is full", { timeout: 15_000 });
  await expect(card.getByTestId("job-hint")).toHaveText("First do the step above. The readings are checked after that.");
  await expect(job(card)).not.toContainText("Nothing for you to do");
  await expect(job(card)).toContainText("In this demo, the battery is swapped on the Station screen.");
  await expect(card.getByRole("link", { name: "Open the Station screen" })).toHaveAttribute("href", "/");
  // The lower box leaves most of a small phone to the card.
  const box = await card.getByTestId("job-hint").locator("xpath=../..").boundingBox();
  expect(box?.height).toBeLessThan(100);
  await expectNoSidewaysScroll(card);
  await expectAccessible(card);

  await page.getByRole("combobox", { name: "Slot for the battery" }).selectOption("8");
  await button(page, "Place").click();
  await expect(card.getByTestId("job-todo")).toHaveCount(0, { timeout: 10_000 });
  await expect(card.getByTestId("job-hint")).toHaveText("The readings are being checked. Nothing for you to do.");
  await expect(card.getByTestId("job-held")).not.toHaveText("0:00", { timeout: 10_000 });
});

test("after a note about a danger, signing off asks once more, with Not yet first", async ({ page }) => {
  await open(page);
  await breakSlot(page);
  await expectScreen(page, "check");
  await page.request.post("/api/command", { data: { type: "request_technician" } });
  const card = await also(page, "/technician", PHONE);
  await button(card, "English").click();
  await settled(card);
  await button(card, "I have arrived").click();
  await expect(job(card)).toHaveAttribute("data-status", "on_site");
  await settled(card);
  const note = card.getByRole("textbox", { name: "Note (optional)" });
  await note.fill("There is smoke coming out");
  await button(card, "Sign off and start the check").click();
  await expect(card.getByTestId("job-hint")).toContainText("The note describes a danger");
  await expect(job(card)).toContainText("Danger: make the place safe first");

  // Clearing the note is not enough, and a double tap says nothing by itself.
  const sent = commandsOf(card);
  await note.fill("");
  await settled(card);
  const signOff = await button(card, "Sign off and start the check").boundingBox();
  if (signOff === null) throw new Error("no button");
  for (let i = 0; i < 2; i += 1) {
    await card.mouse.click(signOff.x + signOff.width / 2, signOff.y + signOff.height / 2);
    await card.waitForTimeout(300);
  }
  await expect(card.getByTestId("job-hint")).toHaveText("You wrote about a danger. Is the place safe now?");
  expect(sent).toEqual([]);
  const choices = await job(card).getByRole("button").allTextContents();
  expect(choices).toEqual(["Not yet", "Yes, it is safe"]);
  await expectAccessible(card);

  await button(card, "Not yet").click();
  await expect(note).toBeVisible();
  expect(sent).toEqual([]);
  await settled(card);
  await button(card, "Sign off and start the check").click();
  await settled(card);
  await button(card, "Yes, it is safe").click();
  await expect.poll(() => sent.map((each) => each.type)).toEqual(["sign_off"]);
  await expect(job(card)).toHaveAttribute("data-status", "done");
});

test("a report alone is an open case, not a fault, in the list and on the map", async ({ page }) => {
  await open(page);
  await page.request.post("/api/command", { data: { type: "report", text: "चार्ज नहीं हो रही", slot: 3 } });
  const ops = await also(page, "/operations", LAPTOP);
  await expect(ops.getByTestId("station-line")).toHaveText("Open case");
  await expect(ops.getByTestId("map-sim-station-1")).toContainText("Open case");
  await expect(ops.getByTestId("stock")).not.toContainText(/fault/i);
  await expectAccessible(ops);
});

test("a case that nobody comes to stands above everything, also above a danger with a technician", async ({ page }) => {
  await open(page);
  // A case each for the four technicians, then one more.
  for (const slot of [1, 2, 4, 5, 7]) {
    await page.request.post("/api/command", { data: { type: "report", text: slot === 1 ? "dhuan nikal raha hai" : "charge nahi ho rahi", slot } });
    if (slot !== 1) {
      const { cases } = (await (await page.request.get("/api/state")).json()) as { cases: { id: string; affectedSlots: number[] }[] };
      const caseId = cases.find((each) => each.affectedSlots.includes(slot))?.id;
      await page.request.post("/api/command", { data: { type: "request_technician", caseId } });
    }
  }
  const ops = await also(page, "/operations", LAPTOP);
  const first = ops.getByTestId("open-cases").getByRole("listitem").first();
  await expect(first).toHaveAttribute("data-urgent", "true");
  await expect(first.getByTestId("urgent")).toContainText(/Urgent: no technician assigned\s*waiting \d:\d\d:\d\d/);
  await expect(ops.getByTestId("urgent")).toHaveCount(1);
  await expectAccessible(ops);
});

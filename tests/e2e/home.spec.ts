import { expect, test } from "@playwright/test";

const viewports = [
  { name: "phone 360px", width: 360, height: 800 },
  { name: "laptop 1280px", width: 1280, height: 800 },
] as const;

for (const viewport of viewports) {
  test(`home page works at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "StationChalu" })).toBeVisible();
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content", /^Takes a battery-swapping station from a fault report to a verified fix\./,
    );
    await expect(page.getByTestId("simulated-label")).toHaveText("Simulated data");

    const metrics = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
    }));
    expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);
  });
}

test("GET /api/health returns { ok: true }", async ({ request }) => {
  const response = await request.get("/api/health");

  expect(response.status()).toBe(200);
  await expect(response.json()).resolves.toEqual({ ok: true });
});

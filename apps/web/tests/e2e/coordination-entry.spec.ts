import { test, expect } from "@playwright/test";

test("opens field coordination offline from a production community workspace on first entry", async ({ page, context }) => {
  test.skip(process.env.CRISISMAP_PRODUCTION_E2E !== "1", "Requires the production service workers.");
  await page.goto("/offline", { waitUntil: "domcontentloaded" });
  const link = page.getByRole("link", { name: "Field coordination", exact: true }).first();
  await expect(link).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration("/coordination/index.html");
    return reg?.active?.state === "activated" && reg.scope.endsWith("/coordination/");
  }), { timeout: 30000 }).toBe(true);
  await context.setOffline(true);
  await link.click();
  await expect(page.getByRole("heading", { name: "Field coordination", exact: true })).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
  await page.getByRole("link", { name: "Open field intelligence" }).click();
  await expect(page.locator("#analysisStatus")).toContainText("Complete");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#analysisStatus")).toContainText("Complete");
});

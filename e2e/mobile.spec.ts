import { expect, test } from "@playwright/test";

test("a problem works on a phone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("#/p/public-api-rate-limit");
  await expect(page.getByRole("heading", { name: "Public API under a scraper" })).toBeVisible();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  await page.getByRole("button", { name: /Run the simulation/ }).click();
  await expect(page.locator(".grade-banner")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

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

test("the verdict is announced where a phone can see it", async ({ page }, info) => {
  await page.goto("#/p/url-shortener");
  await page.locator(".toolbar").getByRole("button", { name: /^Run$/ }).click();
  await expect(page.locator(".grade-banner")).toBeAttached();
  const toast = page.locator(".toast").filter({ hasText: "Not yet: 1 of 3 targets met" });
  if (info.project.name === "mobile") await expect(toast).toBeInViewport();
  else await expect(toast).toHaveCount(0); // on a wide screen the verdict is next to the canvas
});

test("nothing is wider than a 320 px screen", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  for (const path of ["#/", "#/problems", "#/p/url-shortener", "#/sandbox", "#/learn", "#/about"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
    // fonts differ between systems: also with a much wider one than this machine may have
    await page.addStyleTag({ content: ":root, button, input, select { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} in a wide font`).toBeLessThanOrEqual(320);
  }
  await context.close();
});

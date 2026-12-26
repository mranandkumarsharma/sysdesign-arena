import { expect, test, type Page } from "@playwright/test";

/** Presses Tab until the wanted element has the focus, as someone without a mouse would. */
async function tabTo(page: Page, name: string | RegExp, role: "button" | "tab" | "link" = "button") {
  const target = page.getByRole(role, { name, exact: typeof name === "string" }).first();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${name}`);
}

test("the skip link shows itself and moves past the header", async ({ page }) => {
  await page.goto("#/learn");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  expect(page.url()).toContain("#/learn");
  await expect(page.getByRole("heading", { name: "Not found" })).toHaveCount(0);
});

test("arrow keys move between a problem's tabs", async ({ page }) => {
  await page.goto("#/p/url-shortener");
  await tabTo(page, "Brief", "tab");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Hints" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Hints" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Interview" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Brief" })).toBeFocused();
});

test("problem 1 can be solved without a mouse", async ({ page }) => {
  await page.goto("#/p/url-shortener");
  const node = (text: string) => page.locator(".react-flow__node").filter({ hasText: text });
  await expect(node("App server")).toBeVisible();

  const add = async (name: string) => {
    await tabTo(page, `Add ${name}`);
    await page.keyboard.press("Enter");
  };
  const select = async (text: string) => {
    for (let i = 0; i < 80; i++) {
      if (await node(text).evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Connect to")).toBeVisible();
  };
  const fill = async (label: string, value: string) => {
    const box = page.getByLabel(label, { exact: true });
    for (let i = 0; i < 80 && !(await box.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  };
  const connect = async (to: string) => {
    const box = page.getByLabel("Connect to");
    for (let i = 0; i < 80 && !(await box.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.type(to);
    await page.keyboard.press("Enter");
  };
  const edges = page.locator(".react-flow__edge");
  await expect(edges).toHaveCount(2);

  await add("Load balancer");
  await add("Cache");
  await select("App server");
  await fill("Instances", "13");
  await connect("Cache");
  await expect(edges).toHaveCount(3);
  await select("Cache");
  await fill("Memory per node", "4");
  await connect("Database");
  await select("Load balancer");
  await connect("App server");
  await select("Users");
  await connect("Load balancer");
  await expect(edges).toHaveCount(6);

  // the two old connections go: select each one and press Delete
  for (const name of [/users to app/, /app to db/]) {
    const edge = page.getByRole("group", { name });
    for (let i = 0; i < 80 && !(await edge.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Delete");
    await expect(edge).toHaveCount(0);
  }
  await expect(edges).toHaveCount(4);

  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".grade-banner.pass")).toContainText("Solved");
  await tabTo(page, /Charts and explanation/, "link");
  await page.keyboard.press("Enter");
  await expect(page.locator("#results")).toBeFocused();
  await expect(page.getByRole("heading", { name: /^Results/ })).toBeInViewport();
});

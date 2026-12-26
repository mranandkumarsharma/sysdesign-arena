import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "serial" });

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

test("home page leads to the first problem", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("break");
  await page.getByRole("link", { name: /Start with problem 1/ }).click();
  await expect(page.getByRole("heading", { name: "URL shortener" })).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("the starting design fails, the reference solves it, and progress is saved", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/p/url-shortener");
  await page.getByRole("button", { name: /^Run$/ }).click();
  await expect(page.locator(".grade-banner.fail")).toContainText("Not yet");
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
  await expect(page.locator(".finding.bad").first()).toContainText("ran out of capacity");
  // the load chart is cut off at 300%, and says so; its table has the real figure
  const load = page.locator(".chart-card").filter({ has: page.getByRole("heading", { name: "Busiest components" }) });
  await expect(load).toContainText("Values above 300% are drawn at the top");
  await load.getByRole("button", { name: "Table" }).click();
  await expect(load.getByRole("cell", { name: "791%" }).first()).toBeVisible();

  await page.getByRole("tab", { name: "Solution" }).click();
  await page.getByRole("button", { name: "Show it anyway" }).click();
  await page.getByRole("button", { name: "Load the reference design" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".grade-banner.pass")).toContainText("Solved");
  await expect(page.locator(".grade-banner .stars")).toHaveAttribute("aria-label", "3 of 3 stars");

  // the replay drives the canvas
  await expect(page.locator(".node.live-on").first()).toBeVisible();
  await page.getByRole("slider", { name: "Replay position" }).fill("150");
  await expect(page.locator(".timeline .time")).toContainText("2:31");

  await page.goto("#/problems");
  await expect(page.getByText("1 of 25 solved")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a second run is compared with the one before", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/p/url-shortener");
  await page.getByRole("button", { name: /^Run$/ }).click();
  await expect(page.locator(".grade-banner.fail")).toBeVisible();
  // nothing to compare the first run with
  await expect(page.locator("#compare")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Before and after/ })).toHaveCount(0);

  // change one setting and run again
  await page.locator(".react-flow__node").filter({ hasText: "App server" }).click();
  await page.getByLabel("Instances", { exact: true }).fill("13");
  await page.keyboard.press("ControlOrMeta+Enter");
  const compare = page.locator("#compare");
  await expect(compare.getByRole("listitem").filter({ hasText: "instances 2 → 13" })).toBeVisible();
  const cost = compare.getByRole("row", { name: /Monthly cost/ });
  await expect(cost).toContainText("$300");
  await expect(cost).toContainText("$960");
  await expect(cost).toContainText("worse");
  await expect(compare.getByRole("row", { name: /Error rate/ })).toContainText("better");

  // loading another design keeps the history, and any earlier run can be chosen
  await page.getByRole("tab", { name: "Solution" }).click();
  await page.getByRole("button", { name: "Show it anyway" }).click();
  await page.getByRole("button", { name: "Load the reference design" }).click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(compare.getByRole("listitem").filter({ hasText: "Added Redis" })).toBeVisible();
  await compare.getByLabel(/Compare run 3 with/).selectOption("1");
  await expect(compare.getByRole("listitem").filter({ hasText: "instances 2 → 13" })).toBeVisible();
  await expect(compare).toContainText("Targets met: 1 of 3 before, 3 of 3 now");
  expect(errors).toEqual([]);
});

test("replicas that fall behind are shown, and more replay workers fix it", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/p/ride-locations");
  await page.getByRole("button", { name: /^Run$/ }).click();
  await expect(page.locator(".finding").filter({ hasText: /replicas fell up to .* behind/ })).toBeVisible();
  await expect(page.locator(".tile").filter({ hasText: "Stale reads" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Replica lag" })).toBeVisible();

  // the setting is only offered to a database that has replicas
  await page.locator(".react-flow__node").filter({ hasText: /shard/ }).click();
  await expect(page.getByLabel("Replay workers", { exact: true })).toBeVisible();
  await page.goto("#/p/url-shortener");
  await page.locator(".react-flow__node").filter({ hasText: "Database" }).click();
  await expect(page.getByLabel("Connections per node", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Replay workers", { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a design can be built without dragging, from the settings panel", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/sandbox");
  await page.getByLabel("Start from").selectOption("blank");
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.getByRole("button", { name: "Add App server" }).click();
  await page.getByRole("button", { name: "Add Database" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  // the new database is selected: select Users, connect it to the app server, then the app server to the database
  await page.locator(".react-flow__node").filter({ hasText: "Users" }).click();
  await page.getByLabel("Connect to").selectOption({ label: "App server" });
  await page.locator(".react-flow__node").filter({ hasText: "App server" }).click();
  await page.getByLabel("Instances").fill("6");
  await page.getByLabel("Instances").press("Enter");
  await page.getByLabel("Connect to").selectOption({ label: "Database" });
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await page.locator(".react-flow__pane").click({ position: { x: 300, y: 40 } });
  await page.getByRole("button", { name: /Run the simulation/ }).click();
  await expect(page.getByRole("heading", { name: /^Results/ })).toBeVisible();
  await expect(page.locator(".tile").first()).toContainText("Median latency");
  expect(errors).toEqual([]);
});

test("a shared link opens the same design without overwriting your own", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = collectErrors(page);
  await page.goto("#/p/news-feed");
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await page.getByRole("button", { name: "Add Queue" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.locator(".toast")).toContainText("Link copied");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain("#/p/news-feed?d=z");

  const other = await context.newPage();
  await other.goto(url);
  await expect(other.locator(".react-flow__node")).toHaveCount(6);
  await expect(other.getByText("You are looking at a shared design")).toBeVisible();
  await other.getByRole("link", { name: "Back to my design" }).click();
  await expect(other.locator(".react-flow__node")).toHaveCount(6);
  expect(errors).toEqual([]);
});

test("an edit made just before leaving is kept", async ({ page }) => {
  await page.goto("#/p/news-feed");
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  // both in one go, well inside the pause before a design is saved
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('button[aria-label="Add Queue"]')!.click();
    requestAnimationFrame(() => setTimeout(() => (location.hash = "#/p/chat"), 50));
  });
  await expect(page.getByRole("heading", { name: /Chat/ }).first()).toBeVisible();
  const other = page.locator(".react-flow__node");
  await expect(other).toHaveCount(4); // and it did not end up in the next problem
  await page.goto("#/p/news-feed");
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
});

test("validation explains a broken design", async ({ page }) => {
  await page.goto("#/sandbox");
  await page.getByLabel("Start from").selectOption("blank");
  await page.getByRole("button", { name: /Run the simulation/ }).click();
  await expect(page.locator(".issue.error").first()).toContainText("Connect Users");
});

test("learn and about pages render", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/learn?s=caching");
  await expect(page.getByRole("heading", { name: "Caching" })).toBeVisible();
  await page.goto("#/about");
  await expect(page.getByRole("heading", { name: "Privacy" })).toBeVisible();
  await page.goto("#/nowhere");
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("components can be dragged onto the canvas and connected by dragging", async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto("#/sandbox");
  await page.getByLabel("Start from").selectOption("blank");
  const pane = page.locator(".react-flow__pane");
  const box = (await pane.boundingBox())!;
  await page.getByRole("button", { name: "Add App server" }).dragTo(pane, { targetPosition: { x: box.width / 2 + 320, y: box.height / 2 + 40 } });
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  const users = page.locator(".react-flow__node").filter({ hasText: "Users" });
  const app = page.locator(".react-flow__node").filter({ hasText: "App server" });
  await users.locator(".react-flow__handle.source").dragTo(app.locator(".react-flow__handle.target"));
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  // connecting the other way round is refused with an explanation
  const from = (await app.locator(".react-flow__handle.source").boundingBox())!;
  const to = (await users.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  expect(errors).toEqual([]);
});

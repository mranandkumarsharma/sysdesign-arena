import { defineConfig, devices } from "@playwright/test";

// Locally this uses the installed Google Chrome; in CI, Playwright's own Chromium.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: "http://localhost:4174/", trace: "retain-on-failure" },
  webServer: { command: "npx vite preview --port 4174 --strictPort", port: 4174, reuseExistingServer: !process.env.CI },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel: process.env.CI ? undefined : "chrome" } },
    { name: "mobile", use: { ...devices["Pixel 7"], channel: process.env.CI ? undefined : "chrome" }, testMatch: /mobile/ },
  ],
});

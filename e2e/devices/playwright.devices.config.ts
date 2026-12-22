// QA-device-cloud: the device projects. Each project is one real device; the journey code is shared and runs once per
// project. Run it with `pnpm exec playwright test -c e2e/devices/playwright.devices.config.ts`.
//
// The browser is not launched here: e2e/devices/deviceCloud.ts connects Playwright to BrowserStack Automate, so a
// missing credential fails the run instead of quietly testing a local Chromium (D-428).
import { defineConfig } from "playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.devices.ts",
  outputDir: "./.results",
  // One real device at a time: the student plan's parallel limit is small, and a queued second session only burns time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  // A device session can queue behind the plan's slots before the first page loads.
  timeout: 12 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["json", { outputFile: "./.results/devices.json" }]],
  projects: [{ name: "ios-safari" }, { name: "android-chrome" }],
  use: {
    // The journey screenshots on the first break itself; provider-side recording stays off (D-482 privacy).
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});

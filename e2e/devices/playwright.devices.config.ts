// QA-device-cloud: the device projects. Each project is one real device; the journey code is shared and runs once per
// project. Run it with `pnpm exec playwright test -c e2e/devices/playwright.devices.config.ts`.
//
// The project list comes from `e2e/devices/devices.json` when `scripts/browserstack-devices.mjs resolve` wrote one (the
// workflow does, for both tiers), else the two devices a deploy checks. Projects run one at a time, so a run needs a
// single parallel slot and one wave per device.
//
// The browser is not launched here: e2e/devices/deviceCloud.ts connects Playwright to BrowserStack Automate, so a
// missing credential fails the run instead of quietly testing a local Chromium (D-428).
import { defineConfig } from "playwright/test";
import { loadDevices } from "./deviceCloud";

export default defineConfig({
  testDir: ".",
  // Only the CDP entry point: the Android SDK entry point needs a browser this config does not start.
  testMatch: "production-journeys.devices.ts",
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
  projects: loadDevices().map(device => ({ name: device.id })),
  use: {
    // The journey screenshots on the first break itself; provider-side recording stays off (D-482 privacy).
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});

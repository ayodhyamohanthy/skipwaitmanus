// DEVICE-MATRIX: the iOS and iPad matrix projects. Each project is one real device; the route list is shared.
//
// The browser is not launched here: deviceCloud.ts connects Playwright to BrowserStack Automate, so a missing
// credential fails the run instead of quietly testing a local Chromium (D-428). Android devices are filtered out of
// these projects on purpose - they need the provider's SDK entry point, not the CDP one.
import { defineConfig } from "playwright/test";
import { loadDevices } from "./deviceCloud";

export default defineConfig({
  testDir: ".",
  testMatch: "route-matrix.devices.ts",
  outputDir: "./.matrix/.results",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  // One session walks every route in the list, so the ceiling is the list length, not one page.
  timeout: 60 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["json", { outputFile: "./.matrix/results.json" }]],
  projects: loadDevices()
    .filter(device => device.engine === "webkit")
    .map(device => ({ name: device.id })),
  use: { trace: "off", screenshot: "off", video: "off" },
});

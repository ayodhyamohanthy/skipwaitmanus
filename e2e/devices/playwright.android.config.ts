// QA-device-cloud: the Android Chrome config. Run it through the provider's SDK, which starts the device and supplies
// the page:
//
//   pnpm exec browserstack-node-sdk playwright test -c e2e/devices/playwright.android.config.ts
//
// browserstack.yml (written by scripts/browserstack-devices.mjs android-yml) names the device; this config only says
// which tests run and how the results are reported.
import { defineConfig } from "playwright/test";

export default defineConfig({
  testDir: ".",
  // Only the SDK entry point: the CDP entry point needs a browser the SDK does not provide.
  testMatch: "production-journeys.sdk.devices.ts",
  outputDir: "./.results",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  timeout: 12 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["json", { outputFile: "./.results/android.json" }]],
  use: {
    // The journey screenshots on the first break itself; provider-side recording stays off (D-482 privacy).
    trace: "off",
    screenshot: "off",
    video: "off",
  },
});

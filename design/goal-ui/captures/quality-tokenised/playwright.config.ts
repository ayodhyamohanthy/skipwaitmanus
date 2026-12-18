import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "playwright/test";
import { localTarget } from "./localTarget";

const { root, origin: baseURL, databaseUrl } = localTarget();
process.env.DATABASE_URL = databaseUrl;

export default defineConfig({
  testDir: ".", testMatch: "journeys.e2e.ts", workers: 1, retries: 0, forbidOnly: true,
  timeout: 90_000, expect: { timeout: 15_000 },
  outputDir: join(tmpdir(), `skipwait-tokenised-${process.pid}`), preserveOutput: "never",
  reporter: [["./results.ts"]], quiet: true,
  use: {
    baseURL, contextOptions: { baseURL }, browserName: "chromium", serviceWorkers: "block",
    trace: "off", screenshot: "off", video: "off",
  },
  webServer: {
    command: 'env -i HOME="$HOME" PATH="$PATH" TZ=UTC E2E_PORT="$E2E_PORT" E2E_DATABASE_URL="$E2E_DATABASE_URL" BYOR_LINK_ENABLED=true node scripts/e2e-server.mjs start',
    cwd: root, url: `${baseURL}/api/plans/catalog`, reuseExistingServer: false,
    timeout: 120_000, stdout: "ignore", stderr: "ignore",
  },
});

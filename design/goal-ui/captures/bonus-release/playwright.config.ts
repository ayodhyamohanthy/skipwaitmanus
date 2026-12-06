import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "playwright/test";
import base from "../../../../e2e/playwright.config";

// Importing the shared config preserves prepareE2eWorkerEnvironment before collection.
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const server = base.webServer;
if (!server || Array.isArray(server)) throw new Error("Expected the shared E2E server configuration");
const databaseUrl = process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:53382/skipwait_bonus_82ea";
const database = new URL(databaseUrl);
if (database.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(database.hostname)
  || database.pathname !== "/skipwait_bonus_82ea") {
  throw new Error("Bonus release QA requires the local disposable skipwait_bonus_82ea database");
}
if (process.env.E2E_PORT && process.env.E2E_PORT !== "3182") {
  throw new Error("Bonus release QA reserves E2E_PORT=3182; do not reuse another journey server");
}
process.env.E2E_PORT = "3182";
process.env.E2E_DATABASE_URL = databaseUrl;

export default defineConfig({
  ...base,
  testDir: fileURLToPath(new URL("./", import.meta.url)),
  testMatch: "bonus-release.e2e.ts",
  outputDir: join(tmpdir(), "opencode", "bonus-release-82ea", "results"),
  reporter: [["list"]],
  workers: 1,
  use: {
    ...base.use,
    baseURL: "http://127.0.0.1:4382",
    contextOptions: { baseURL: "http://127.0.0.1:4382", locale: "en-US", timezoneId: "UTC" },
    locale: "en-US", timezoneId: "UTC", serviceWorkers: "block",
    trace: "off", screenshot: "off", video: "off",
  },
  webServer: {
    ...server,
    cwd: root,
    url: "http://127.0.0.1:3182/api/plans/catalog",
    reuseExistingServer: false,
    env: { ...server.env, NODE_ENV: "test", BILLING_ENV: "test", E2E_PORT: "3182",
      E2E_DATABASE_URL: databaseUrl, BONUS_PAGES_ENABLED: "true" },
  },
});

// Explicit local release proof; ordinary CI only collects *.e2e.ts.
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "playwright/test";
import { prepareE2eWorkerEnvironment } from "../scripts/e2eWorkerEnvironment.mjs";

prepareE2eWorkerEnvironment();

const port = 33163;
if (process.env.E2E_PORT !== undefined && process.env.E2E_PORT !== String(port)) {
  throw new Error("Both-roles release proof owns E2E_PORT=33163; unset it or use that port");
}
const databaseUrl = process.env.E2E_DATABASE_URL;
// Discovery needs neither MySQL nor a server. Execution never inherits the harness's default database.
if (!process.argv.includes("--list") || databaseUrl !== undefined) {
  if (!databaseUrl) throw new Error("Set E2E_DATABASE_URL to an already prepared disposable loopback MySQL database");
  let database: URL;
  try { database = new URL(databaseUrl); } catch { throw new Error("E2E_DATABASE_URL must be a valid local MySQL URL"); }
  if (database.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(database.hostname)
    || !database.username || !/^[A-Za-z0-9_]+$/.test(database.pathname.slice(1)) || database.search || database.hash) {
    throw new Error("Both-roles release proof requires a named disposable database on loopback");
  }
}

export default defineConfig({
  testDir: ".",
  testMatch: "both-roles-prompt-release.release.ts",
  outputDir: "./.results/both-roles-prompt-release",
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:43163",
    serviceWorkers: "block",
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    command: "node scripts/e2e-server.mjs start",
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { E2E_PORT: String(port), ...(databaseUrl ? { E2E_DATABASE_URL: databaseUrl } : {}) },
    url: `http://127.0.0.1:${port}/api/plans/catalog`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Seeder/API diagnostics can contain fixture credentials or account values.
    stdout: "ignore",
    stderr: "ignore",
  },
});

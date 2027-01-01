// GATE-e2e-journeys (D-212): the core journeys in a real browser against the
// real server and MySQL. `pnpm e2e` runs them; scripts/e2e-server.mjs prepares
// the database (`prepare`, run once before) and starts the server (`start`,
// run here by the webServer block). Vitest never collects these files: its
// include list is explicit and they end in .e2e.ts.
import { defineConfig, devices } from "playwright/test";
import { prepareE2eWorkerEnvironment } from "../scripts/e2eWorkerEnvironment.mjs";

// The child web server's test environment does not initialize this runner.
prepareE2eWorkerEnvironment();

const port = Number(process.env.E2E_PORT || 3100);
// DEPLOY-journeys-gate (31 Dec 2026): the deploy gate runs these journeys against the container image the deploy will
// serve, so the browser has to be pointed at a server this process did not start. Without the override Playwright
// starts its own `node dist/index.js` here, and the gate would then be testing a different artifact than the one it
// ships - which is the whole class of bug the gate exists to remove.
const externalBase = process.env.E2E_BASE_URL || "";

export default defineConfig({
  testDir: ".",
  testMatch: "*.e2e.ts",
  outputDir: "./.results",
  // One shared database and one seeded referrer: journeys run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never", outputFolder: "./.report" }]] : [["list"]],
  use: {
    baseURL: externalBase || `http://127.0.0.1:${port}`,
    // The app's service worker would answer navigations itself and hide them
    // from the dev sign-in route below.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
  },
  webServer: externalBase ? undefined : {
    command: "node scripts/e2e-server.mjs start",
    cwd: "..",
    // The company SEO directory cache (server/companySeoRoutes.ts) keeps a 60-second copy of the directory in the
    // server process. A journey seeds a company, a source and a catalogue job and then loads that company's page in
    // this same process, so a warm cache hides the row it just wrote and the page takes the empty-source branch -
    // which is what made e2e/referral-title.e2e.ts fail intermittently on main from 22 Dec 2026. Zero is the only
    // lifetime that makes a seeded row visible on the next request; production keeps its 60 seconds.
    env: { ...process.env, COMPANY_SEO_DIRECTORY_TTL_MS: "0" },
    url: `http://127.0.0.1:${port}/api/plans/catalog`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});

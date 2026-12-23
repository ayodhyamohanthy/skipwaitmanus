import { defineConfig } from "playwright/test";

// Database-only proof for JOBS-search-scale-migration (0155, D-501). No web
// server: the fixture talks only to the local MySQL in E2E_DATABASE_URL.
export default defineConfig({
  testDir: ".",
  testMatch: "catalog-jobs-search-migration.e2e.ts",
  outputDir: "./.results/catalog-jobs-search-migration",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
});

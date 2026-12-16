import { defineConfig } from "playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "referrer-search-migration.e2e.ts",
  outputDir: "./.results/referrer-search-migration",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [["list"]],
});

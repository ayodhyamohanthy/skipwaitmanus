// QA-referrer-prefs-fixture (D-1181): the local real-route proof of the referrer-prefs Live QA runner core.
//
// It is kept out of ordinary CI and the shard plan on purpose: it saves and unsaves the seeded referrer's
// requests and changes its job areas (and restores them), so it runs alone against the local server and MySQL:
//   node scripts/e2e-server.mjs prepare && pnpm exec playwright test -c e2e/referrerPrefsFixture.config.ts
import { defineConfig } from "playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  // BUG-5287: a config that inherits the base "./.results" folder deletes whatever ran before it in the
  // same job the moment somebody puts it in a job that also runs the journeys. Playwright empties
  // outputDir when a run starts; this config gets its own folder so it can never do that.
  outputDir: "./.results/referrer-prefs-fixture",
  testMatch: "referrer-prefs-fixture.proof.ts",
});

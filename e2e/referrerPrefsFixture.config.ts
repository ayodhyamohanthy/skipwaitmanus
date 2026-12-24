// QA-referrer-prefs-fixture (D-1181): the local real-route proof of the referrer-prefs Live QA runner core.
//
// It is kept out of ordinary CI and the shard plan on purpose: it saves and unsaves the seeded referrer's
// requests and changes its job areas (and restores them), so it runs alone against the local server and MySQL:
//   node scripts/e2e-server.mjs prepare && pnpm exec playwright test -c e2e/referrerPrefsFixture.config.ts
import { defineConfig } from "playwright/test";
import base from "./playwright.config";

export default defineConfig({
  ...base,
  testMatch: "referrer-prefs-fixture.proof.ts",
});

// NO-SHOW-ban (D-1141): the warning proof, on one real server with the switch ON.
//
// Every other journey runs against the switch as production ships it (unset), so the warning is
// correctly absent there. This config starts the same server with NO_SHOW_BAN_ENABLED=true and runs
// one spec against it: a real page, a real session, the real switch, two widths. One browser, one
// job, no matrix - the point is the pixels, not coverage.
import { defineConfig } from "playwright/test";
import base from "./playwright.config";

const webServer = base.webServer as { env?: Record<string, string> } | undefined;

// The spec decides whether to run by reading this from the runner's own environment, and webServer.env
// only reaches the server process - so the config sets it here, in the process that loads the spec.
process.env.NO_SHOW_WARNING_PROOF = "1";

export default defineConfig({
  ...base,
  // Playwright empties outputDir before a run. CI runs this after the journeys on shard 1 and before the uploads, so
  // sharing the journeys' "./.results" deleted the phone speed report and every shard-1 capture (#5287). The proof's
  // own screenshots go to e2e/.results/no-show-warning/ explicitly and are unaffected.
  outputDir: "./.results/no-show-warning-output",
  testMatch: "no-show-warning.proof.ts",
  webServer: webServer
    ? { ...webServer, env: { ...(webServer.env ?? {}), NO_SHOW_BAN_ENABLED: "true", NO_SHOW_WARNING_PROOF: "1" } }
    : webServer,
});

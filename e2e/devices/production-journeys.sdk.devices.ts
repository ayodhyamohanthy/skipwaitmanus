// QA-device-cloud: the Android Chrome entry point. BrowserStack's Playwright CDP endpoint refuses Android devices
// (HTTP 404 Invalid Command), so Android runs through the provider's Node SDK: `browserstack-node-sdk playwright test`
// reads browserstack.yml, starts a real device, and hands this test the remote browser's `page`. The journeys are the
// same code as the iOS entry point (journeys.ts).
// The SDK patches @playwright/test's fixtures, so this entry point imports the test runner from there. The CDP entry
// point keeps "playwright/test": it connects to the provider itself and needs no injected fixture. Both resolve to the
// same playwright-core, and the journey module is shared.
import { test } from "@playwright/test";
import { runAskAndAccept, runCatalogSteps, runSuspendedSignIn } from "./journeys";
import { parseNoShowExpectation, suspendedJourneyRequired } from "./noShowExpectation";

// P0-device-no-show-state (D-1165): missing or invalid NO_SHOW_EXPECTED fails here, before any SDK page is requested.
const expectation = parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);

test.describe.configure({ mode: "serial" });

test("seeker asks for a referral and the referrer accepts it", async ({ page }, info) => {
  const { failure, leftovers } = await runAskAndAccept(page, info);
  if (leftovers.length) {
    await info.attach("leftovers", { body: leftovers.join("\n"), contentType: "text/plain" });
    console.warn(`device run: ${info.project.name} - ${leftovers.join("; ")}`);
  }
  if (failure) throw failure;
});

// QA-device-journey-split (2 Jan 2027): the catalogue readings, on their own budget. See the iOS entry point for why.
test("the catalogue's jobs screens hold on a real device", async ({ page }, info) => {
  const { failure } = await runCatalogSteps(page, info);
  if (failure) throw failure;
});

// NO-SHOW-ban (D-1141, D-1165): the same third journey on Android Chrome. When the switch is off, skip
// only this test at describe level, before an extra device or an SDK page is requested.
test.describe("suspended account notice", () => {
  test.skip(!suspendedJourneyRequired(expectation), "NO_SHOW_EXPECTED=off: the suspended-account journey is skipped before an SDK page is requested");
  test("a suspended account is told the rule, the call and the appeal date", async ({ page }, info) => {
    const { failure } = await runSuspendedSignIn(page, info);
    if (failure) throw failure;
  });
});

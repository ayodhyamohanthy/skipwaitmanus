// QA-device-cloud: the Android Chrome entry point. BrowserStack's Playwright CDP endpoint refuses Android devices
// (HTTP 404 Invalid Command), so Android runs through the provider's Node SDK: `browserstack-node-sdk playwright test`
// reads browserstack.yml, starts a real device, and hands this test the remote browser's `page`. The journeys are the
// same code as the iOS entry point (journeys.ts).
// The SDK patches @playwright/test's fixtures, so this entry point imports the test runner from there. The CDP entry
// point keeps "playwright/test": it connects to the provider itself and needs no injected fixture. Both resolve to the
// same playwright-core, and the journey module is shared.
import { test } from "@playwright/test";
import { runAskAndAccept } from "./journeys";
import { parseNoShowExpectation } from "./noShowExpectation";

// P0-device-no-show-state (D-1165): missing or invalid NO_SHOW_EXPECTED fails here, before any SDK page is requested.
parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);

test.describe.configure({ mode: "serial" });

test("seeker asks for a referral and the referrer accepts it", async ({ page }, info) => {
  const { failure, leftovers } = await runAskAndAccept(page, info);
  if (leftovers.length) {
    await info.attach("leftovers", { body: leftovers.join("\n"), contentType: "text/plain" });
    console.warn(`device run: ${info.project.name} - ${leftovers.join("; ")}`);
  }
  if (failure) throw failure;
});

// NO-SHOW-ban (D-1141): the suspended-account notice is NOT run here either, and removed rather than skipped so no
// summary can read it as a pass. The reason and the conditions that bring it back are in docs/DEVICE-GUIDELINES.md:
// the demo identity is not suspended, the hold lapses only after seven days behind an admin door, and the sandbox
// admits exactly two fixed addresses so the QA identity cannot be a party to a sandbox request.

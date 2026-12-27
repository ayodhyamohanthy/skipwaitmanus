// QA-device-cloud: the iOS/WebKit entry point. Playwright connects to BrowserStack's own CDP endpoint and the shared
// journeys run on that device (see journeys.ts). Android Chrome runs through the provider's Node SDK instead, in
// production-journeys.sdk.devices.ts, because that endpoint refuses Android devices.
import { test } from "playwright/test";
import { deviceFor, openDevice, setSessionStatus } from "./deviceCloud";
import { runAskAndAccept } from "./journeys";
import { parseNoShowExpectation } from "./noShowExpectation";

// P0-device-no-show-state (D-1165): missing or invalid NO_SHOW_EXPECTED fails here, before any device opens.
parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);

test.describe.configure({ mode: "serial" });

test("seeker asks for a referral and the referrer accepts it", async ({}, info) => {
  const device = deviceFor(info.project.name);
  const build = (process.env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-devices-${process.env.GITHUB_RUN_ID ?? "local"}`;
  const browser = await openDevice(device, `ask-and-accept ${device.device}`, process.env);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const { failure, leftovers } = await runAskAndAccept(page, info);
    if (failure) {
      await setSessionStatus(page, "failed", failure.message);
      throw failure;
    }
    await setSessionStatus(page, "passed");
    if (leftovers.length) {
      await info.attach("leftovers", { body: leftovers.join("\n"), contentType: "text/plain" });
      console.warn(`device run: ${build} - ${leftovers.join("; ")}`);
    }
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
});

// NO-SHOW-ban (D-1141): the suspended-account notice is NOT run here, and it is removed rather than skipped so that no
// summary can read it as a pass. It cannot be constructed on a device yet: the demo identity is not suspended, a
// provisional suspension lapses only after seven days and both exits need an admin, and the sandbox admits exactly two
// fixed addresses so the QA identity can be neither party of a sandbox request. docs/DEVICE-GUIDELINES.md carries the
// row, the reason and the exact conditions that bring it back. runSuspendedSignIn stays in journeys.ts for that day.

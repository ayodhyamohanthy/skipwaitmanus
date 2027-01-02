// QA-device-cloud: the iOS/WebKit entry point. Playwright connects to BrowserStack's own CDP endpoint and the shared
// journeys run on that device (see journeys.ts). Android Chrome runs through the provider's Node SDK instead, in
// production-journeys.sdk.devices.ts, because that endpoint refuses Android devices.
import { test } from "playwright/test";
import { deviceFor, openDevice, setSessionStatus } from "./deviceCloud";
import { runAskAndAccept, runCatalogSteps, runSuspendedSignIn } from "./journeys";
import { parseNoShowExpectation, suspendedJourneyRequired } from "./noShowExpectation";

// P0-device-no-show-state (D-1165): missing or invalid NO_SHOW_EXPECTED fails here, before any device opens.
const expectation = parseNoShowExpectation(process.env.NO_SHOW_EXPECTED);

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

// QA-device-journey-split (2 Jan 2027): the catalogue readings are their own session and their own budget. They were the
// first four steps inside the ask/accept journey, so a lane limit that cut the journey short deleted them from the
// report and the journey from the reading - which is how a nightly comes to call a journey red when the steps after the
// cut never ran. This test is the same four steps, unchanged, in their own run.
test("the catalogue's jobs screens hold on a real device", async ({}, info) => {
  const device = deviceFor(info.project.name);
  const browser = await openDevice(device, `catalogue ${device.device}`, process.env);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const { failure } = await runCatalogSteps(page, info);
    if (failure) {
      await setSessionStatus(page, "failed", failure.message);
      throw failure;
    }
    await setSessionStatus(page, "passed");
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
});

// NO-SHOW-ban (D-1141, D-1165): the third journey, in its own device session. It is read-only - the demo
// identity it signs in as can never hold a session - so it leaves nothing behind to clean up. When the
// switch is off, skip only this test at describe level, before opening an extra device.
test.describe("suspended account notice", () => {
  test.skip(!suspendedJourneyRequired(expectation), "NO_SHOW_EXPECTED=off: the suspended-account journey is skipped before a device is opened");
  test("a suspended account is told the rule, the call and the appeal date", async ({}, info) => {
    const device = deviceFor(info.project.name);
    const browser = await openDevice(device, `suspended-notice ${device.device}`, process.env);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      const { failure } = await runSuspendedSignIn(page, info);
      if (failure) {
        await setSessionStatus(page, "failed", failure.message);
        throw failure;
      }
      await setSessionStatus(page, "passed");
    } finally {
      await context.close().catch(() => {});
      await browser.close().catch(() => {});
    }
  });
});

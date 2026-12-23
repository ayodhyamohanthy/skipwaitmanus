// QA-device-cloud: the iOS/WebKit entry point. Playwright connects to BrowserStack's own CDP endpoint and the shared
// journeys run on that device (see journeys.ts). Android Chrome runs through the provider's Node SDK instead, in
// production-journeys.sdk.devices.ts, because that endpoint refuses Android devices.
import { test } from "playwright/test";
import { deviceFor, openDevice, setSessionStatus } from "./deviceCloud";
import { runAskAndAccept, runSuspendedSignIn } from "./journeys";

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

// NO-SHOW-ban (D-1141): the third journey, in its own device session. It is read-only - the demo
// identity it signs in as can never hold a session - so it leaves nothing behind to clean up.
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

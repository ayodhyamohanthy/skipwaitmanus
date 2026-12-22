// QA-device-cloud (D-482 (3)(a), D-486, D-495): the BrowserStack Automate transport for the production device
// journeys. Playwright connects to BrowserStack's own CDP endpoint, so the journeys in
// production-journeys.devices.ts are ordinary Playwright tests: the same runner, the same assertions and the same
// helpers the repo's other live journeys use. There is no second WebDriver driver to keep in step.
//
// Privacy (packet docs/plans/FINAL-open-all.md 4.1): the run asks the provider to mask typed values and cookies and to
// keep video, console, network and device logs off. The runner cannot verify the provider's artifacts; the packet
// requires that confirmation in the provider before the first dispatch.
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright";

export type DevicePlatform = "ios-safari" | "android-chrome";

type DeviceProfile = {
  engine: "webkit" | "chromium";
  browser: string;
  os: string;
  osVersion: string;
  device: string;
};

/**
 * The two device profiles this leg runs. They are the pair the retired WebDriver runner used (D-482), so a device
 * change is one edit here. Both are real devices on BrowserStack Automate: iOS Safari through the WebKit engine and
 * Android Chrome through Chromium.
 */
export const DEVICES: Record<DevicePlatform, DeviceProfile> = {
  "ios-safari": { engine: "webkit", browser: "safari", os: "ios", osVersion: "18", device: "iPhone 16" },
  "android-chrome": { engine: "chromium", browser: "chrome", os: "android", osVersion: "13.0", device: "Samsung Galaxy S23 Ultra" },
};

export function platformOf(projectName: string): DevicePlatform {
  if (projectName === "ios-safari" || projectName === "android-chrome") return projectName;
  throw new Error(`device run: unknown platform project "${projectName}"`);
}

/** Fail closed on a missing credential before the provider is contacted (D-428). Names only, never values. */
export function browserStackCredentials(env: NodeJS.ProcessEnv = process.env): { username: string; accessKey: string } {
  const username = (env.BROWSERSTACK_USERNAME ?? "").trim();
  const accessKey = (env.BROWSERSTACK_ACCESS_KEY ?? "").trim();
  const missing = [!username ? "BROWSERSTACK_USERNAME" : null, !accessKey ? "BROWSERSTACK_ACCESS_KEY" : null].filter(Boolean);
  if (missing.length) throw new Error(`device run: missing repository secret(s) ${missing.join(", ")}`);
  return { username, accessKey };
}

/** The Automate capabilities for one session. `buildName` groups a deploy's two device sessions in the dashboard. */
export function deviceCapabilities(platform: DevicePlatform, sessionName: string, env: NodeJS.ProcessEnv = process.env) {
  const profile = DEVICES[platform];
  const { username, accessKey } = browserStackCredentials(env);
  const buildName = (env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-devices-${env.GITHUB_RUN_ID ?? "local"}`;
  return {
    "browserstack.username": username,
    "browserstack.accessKey": accessKey,
    browser: profile.browser,
    os: profile.os,
    os_version: profile.osVersion,
    device: profile.device,
    realMobile: "true",
    project: "skipwait-live-devices",
    buildName,
    sessionName,
    video: false,
    debug: false,
    appiumLogs: false,
    consoleLogs: "disable",
    networkLogs: false,
    maskCommands: "setValues,getValues,setCookies,getCookies",
    maskBasicAuth: true,
  };
}

/** One real device session. The caller owns `browser.close()`. */
export async function openDevice(
  platform: DevicePlatform,
  sessionName: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Browser> {
  const engine: BrowserType = DEVICES[platform].engine === "webkit" ? webkit : chromium;
  const capabilities = deviceCapabilities(platform, sessionName, env);
  const wsEndpoint = `wss://cdp.browserstack.com/playwright?caps=${encodeURIComponent(JSON.stringify(capabilities))}`;
  // A real device can queue behind other sessions on a small plan, so the connect gets its own generous budget.
  return engine.connect(wsEndpoint, { timeout: 240_000 });
}

/**
 * Report the verdict to the Automate dashboard so a failed journey is not recorded as a passed session. Best effort:
 * the test result stays authoritative and a device that already closed must not fail the run twice.
 */
export async function setSessionStatus(page: Page, status: "passed" | "failed", reason?: string): Promise<void> {
  const payload = {
    action: "setSessionStatus",
    arguments: { status, ...(reason ? { reason: reason.slice(0, 200) } : {}) },
  };
  try {
    await page.evaluate(() => {}, `browserstack_executor: ${JSON.stringify(payload)}`);
  } catch {
    /* The session is gone; nothing left to mark. */
  }
}

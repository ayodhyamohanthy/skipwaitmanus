// QA-device-cloud (D-482 (3)(a), D-486, D-495): the BrowserStack Automate transport for the production device
// journeys. Playwright connects to BrowserStack's own CDP endpoint, so the journeys in
// production-journeys.devices.ts are ordinary Playwright tests: the same runner, the same assertions and the same
// helpers the repo's other live journeys use. There is no second WebDriver driver to keep in step.
//
// The devices come from `e2e/devices/devices.json`, which `scripts/browserstack-devices.mjs resolve` writes from the
// provider's own device list, so a plan that changes a device name never leaves this file guessing. Without that file
// the two devices a deploy checks are used.
//
// Privacy (packet docs/plans/FINAL-open-all.md 4.1): the run asks the provider to mask typed values and cookies and to
// keep video, console, network and device logs off. The runner cannot verify the provider's artifacts; the packet
// requires that confirmation in the provider before the first dispatch.
import { chromium, webkit, type Browser, type BrowserType, type Page } from "playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

export type DeviceEntry = {
  id: string;
  engine: "webkit" | "chromium";
  browser: string;
  os: string;
  osVersion?: string;
  device: string;
};

/** The quick pair: one large phone per platform, the shapes most people hold. A deploy checks these. */
export const QUICK_DEVICES: DeviceEntry[] = [
  { id: "ios-large", engine: "webkit", browser: "safari", os: "ios", osVersion: "18", device: "iPhone 16" },
  { id: "android-large", engine: "chromium", browser: "chrome", os: "android", osVersion: "13.0", device: "Samsung Galaxy S23 Ultra" },
];

const DEVICES_FILE = path.join(process.cwd(), "e2e", "devices", "devices.json");

/** The devices this run uses: the resolved list when the workflow wrote one, else the quick pair. */
export function loadDevices(file = DEVICES_FILE): DeviceEntry[] {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const devices = Array.isArray(parsed?.devices) ? parsed.devices : [];
    const valid = devices.filter((entry: DeviceEntry) => entry && typeof entry.id === "string" && typeof entry.device === "string");
    if (valid.length) return valid;
  } catch {
    /* No resolved list: the quick pair is the documented default. */
  }
  return QUICK_DEVICES;
}

export function deviceFor(projectName: string, devices: DeviceEntry[] = loadDevices()): DeviceEntry {
  const found = devices.find(entry => entry.id === projectName);
  if (!found) throw new Error(`device run: unknown platform project "${projectName}"`);
  return found;
}

/** Fail closed on a missing credential before the provider is contacted (D-428). Names only, never values. */
export function browserStackCredentials(env: NodeJS.ProcessEnv = process.env): { username: string; accessKey: string } {
  const username = (env.BROWSERSTACK_USERNAME ?? "").trim();
  const accessKey = (env.BROWSERSTACK_ACCESS_KEY ?? "").trim();
  const missing = [!username ? "BROWSERSTACK_USERNAME" : null, !accessKey ? "BROWSERSTACK_ACCESS_KEY" : null].filter(Boolean);
  if (missing.length) throw new Error(`device run: missing repository secret(s) ${missing.join(", ")}`);
  return { username, accessKey };
}

/** The Automate capabilities for one session. `buildName` groups a run's device sessions in the dashboard. */
export function deviceCapabilities(device: DeviceEntry, sessionName: string, env: NodeJS.ProcessEnv = process.env) {
  const { username, accessKey } = browserStackCredentials(env);
  const buildName = (env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-devices-${env.GITHUB_RUN_ID ?? "local"}`;
  // The provider documents two capability shapes: WebKit devices take `os`/`os_version`/`device`, Chromium devices
  // take `deviceName`/`osVersion` (docs: Playwright iOS and Playwright Android). Sending the wrong shape is rejected
  // before the Playwright handshake, which reads as "Malformed endpoint".
  const deviceCaps = device.engine === "webkit"
    ? { os: device.os, ...(device.osVersion ? { os_version: device.osVersion } : {}), device: device.device }
    : { ...(device.osVersion ? { osVersion: device.osVersion } : {}), deviceName: device.device };
  return {
    "browserstack.username": username,
    "browserstack.accessKey": accessKey,
    browser: device.browser,
    ...deviceCaps,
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
  device: DeviceEntry,
  sessionName: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Browser> {
  const engine: BrowserType = device.engine === "webkit" ? webkit : chromium;
  const capabilities = deviceCapabilities(device, sessionName, env);
  const wsEndpoint = `wss://cdp.browserstack.com/playwright?caps=${encodeURIComponent(JSON.stringify(capabilities))}`;
  try {
    // A real device can queue behind other sessions on a small plan, so the connect gets its own generous budget.
    return await engine.connect(wsEndpoint, { timeout: 240_000 });
  } catch (error) {
    // Playwright reports a rejected capability as "Malformed endpoint" and hides the provider's own words. Ask the
    // same endpoint over https once and carry the provider's answer into the failure, so the next run names the cause
    // instead of guessing at it.
    const detail = await fetch(`https://cdp.browserstack.com/playwright?caps=${encodeURIComponent(JSON.stringify(capabilities))}`, {
      signal: AbortSignal.timeout(20_000),
    }).then(async response => `HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`).catch(() => "no answer");
    throw new Error(`${(error as Error)?.message ?? error} [provider said: ${detail}]`);
  }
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

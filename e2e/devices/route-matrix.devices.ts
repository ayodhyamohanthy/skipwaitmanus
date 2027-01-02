// DEVICE-MATRIX: every enumerated route, on one real device, in one session.
//
// This is the iOS and iPad entry point: Playwright connects to BrowserStack's CDP endpoint (see deviceCloud.ts), the
// same transport the journeys use. Android is the sibling entry point, route-matrix.sdk.devices.ts, because the CDP
// endpoint refuses Android devices.
//
// One test per device rather than one per route: a session per route would buy a device allocation per page, and the
// plan is measured in minutes. Each route still leaves its own full-page screenshot and its own reading.
import { test } from "playwright/test";
import { deviceFor, openDevice, setSessionStatus } from "./deviceCloud";
import {
  MATRIX_ORIGIN,
  deviceSummaryLine,
  gateFailures,
  loadExpectations,
  loadMatrixRoutes,
  measureRoute,
  slugForDevice,
  writeDeviceReport,
  type DeviceReport,
  type RouteReading,
} from "./routeMatrix";

test.describe.configure({ mode: "serial" });

/** MATRIX_DISCOVERY_DEVICES=tablet records every reading on that device and fails nothing: a first run on a
 * device nobody has checked is a discovery run, not a verdict. Phones enforce from the first run. */
const DISCOVERY_DEVICES = (process.env.MATRIX_DISCOVERY_DEVICES ?? "")
  .split(",")
  .map(name => name.trim())
  .filter(Boolean);

test("every route loads, holds the device width, and leaves a screenshot", async ({}, info) => {
  const device = deviceFor(info.project.name);
  test.skip(device.engine !== "webkit", "Android devices run through the provider's SDK entry point");
  const { routes, scope, shard, expected } = loadMatrixRoutes();
  const { expected404 } = loadExpectations();
  const build = (process.env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-matrix-${process.env.GITHUB_RUN_ID ?? "local"}`;
  const startedAt = new Date().toISOString();
  let browser;
  try {
    browser = await openDevice(device, `route matrix ${device.device}`, process.env);
  } catch (error) {
    // The provider refusing a device is not the product failing. Record it as unavailable - no readings, the provider's
    // own words - and fail on it, so a device that is claimed but never read cannot pass for coverage.
    const reason = error instanceof Error ? error.message : String(error);
    writeDeviceReport({
      device: device.id,
      deviceName: device.device,
      origin: MATRIX_ORIGIN,
      build,
      scope,
      shard,
      startedAt,
      finishedAt: new Date().toISOString(),
      routes: routes.length,
      expected,
      readings: [],
      unavailable: reason,
    });
    throw new Error(`${device.id} (${device.device}) was not started by the provider, so nothing was read on it: ${reason}`);
  }
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const readings: RouteReading[] = [];
    for (const route of routes) {
      const reading = await measureRoute(page, route, { origin: MATRIX_ORIGIN, deviceId: device.id });
      readings.push(reading);
      const flag = reading.loaded ? (reading.overflowPx > 0 ? "OVERFLOW" : "ok") : "NOT-LOADED";
      console.log(`matrix ${device.id} ${flag} ${route.path} (${reading.status ?? "-"}, ${reading.overflowPx}px, ${reading.ms}ms)`);
    }
    const report: DeviceReport = {
      device: device.id,
      deviceName: device.device,
      origin: MATRIX_ORIGIN,
      build,
      scope,
      shard,
      startedAt,
      finishedAt: new Date().toISOString(),
      routes: routes.length,
      expected,
      readings,
    };
    writeDeviceReport(report);
    console.log(deviceSummaryLine(report));
    await info.attach(`matrix-${slugForDevice(device.id)}.json`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    const failures = gateFailures(report, { discovery: DISCOVERY_DEVICES.includes(device.id), expected404 });
    if (failures.length) {
      const names = failures.map(reading => `${reading.path} (${reading.loaded ? `overflow ${reading.overflowPx}px` : `HTTP ${reading.status ?? "none"}${reading.error ? `, ${reading.error}` : ""}`})`);
      await setSessionStatus(page, "failed", `${failures.length} route(s) failed`);
      throw new Error(`${device.id}: ${failures.length} of ${routes.length} route(s) failed on a real device: ${names.slice(0, 12).join("; ")}${names.length > 12 ? `; and ${names.length - 12} more` : ""}`);
    }
    await setSessionStatus(page, "passed");
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
});

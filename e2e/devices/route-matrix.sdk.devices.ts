// DEVICE-MATRIX: the Android Chrome entry point. BrowserStack's Playwright CDP endpoint refuses Android devices, so the
// provider's Node SDK starts the device and supplies the page - the same arrangement production-journeys.sdk.devices.ts
// uses for the journeys. The measurement is shared with the iOS and iPad entry point, so a reading means the same thing.
import { test } from "@playwright/test";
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

/** A device listed in MATRIX_DISCOVERY_DEVICES records every reading and fails nothing. */
const DISCOVERY_DEVICES = (process.env.MATRIX_DISCOVERY_DEVICES ?? "")
  .split(",")
  .map(name => name.trim())
  .filter(Boolean);

test("every route loads, holds the device width, and leaves a screenshot", async ({ page }, info) => {
  const { routes, scope, shard, expected } = loadMatrixRoutes();
  const { expected404 } = loadExpectations();
  const deviceId = info.project.name || "android";
  const build = (process.env.DEVICE_BUILD_NAME ?? "").trim() || `skipwait-matrix-${process.env.GITHUB_RUN_ID ?? "local"}`;
  const startedAt = new Date().toISOString();
  const readings: RouteReading[] = [];
  for (const route of routes) {
    const reading = await measureRoute(page, route, { origin: MATRIX_ORIGIN, deviceId });
    readings.push(reading);
    const flag = reading.loaded ? (reading.overflowPx > 0 ? "OVERFLOW" : "ok") : "NOT-LOADED";
    console.log(`matrix ${deviceId} ${flag} ${route.path} (${reading.status ?? "-"}, ${reading.overflowPx}px, ${reading.ms}ms)`);
  }
  const report: DeviceReport = {
    device: deviceId,
    deviceName: process.env.BROWSERSTACK_DEVICE_NAME ?? deviceId,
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
  await info.attach(`matrix-${slugForDevice(deviceId)}.json`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  const failures = gateFailures(report, { discovery: DISCOVERY_DEVICES.includes(deviceId), expected404 });
  if (failures.length) {
    const names = failures.map(reading => `${reading.path} (${reading.loaded ? `overflow ${reading.overflowPx}px` : `HTTP ${reading.status ?? "none"}`})`);
    throw new Error(`${deviceId}: ${failures.length} of ${routes.length} route(s) failed on a real device: ${names.slice(0, 12).join("; ")}${names.length > 12 ? `; and ${names.length - 12} more` : ""}`);
  }
});

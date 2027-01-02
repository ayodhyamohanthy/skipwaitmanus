// DEVICE-MATRIX-artifact-path: the matrix uploads e2e/devices/.matrix as its artifact, and actions/upload-artifact@v4
// refuses any path containing a colon. Android's BrowserStack SDK project names contain one
// (`chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile`), so every device-derived path segment must be slugged
// once, while the report's own device id stays the real provider name for the summary and the log.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  deviceReportPath,
  deviceScreenshotPath,
  slugForDevice,
  writeDeviceReport,
  type DeviceReport,
} from "./routeMatrix";

const ANDROID_LARGE = "chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile";
const ANDROID_SMALL = "chrome-Samsung Galaxy S23:13.0-browserstack-mobile";
const DEVICE_IDS = [ANDROID_LARGE, ANDROID_SMALL, "ios-small", "ios-large", "tablet"];

describe("device path segment", () => {
  it("maps both Android SDK project names to colon-free, separator-free segments", () => {
    expect(slugForDevice(ANDROID_LARGE)).toBe("chrome-Samsung_Galaxy_S23_Ultra_13.0-browserstack-mobile");
    expect(slugForDevice(ANDROID_SMALL)).toBe("chrome-Samsung_Galaxy_S23_13.0-browserstack-mobile");
    for (const id of DEVICE_IDS) {
      const slug = slugForDevice(id);
      expect(slug, id).not.toContain(":");
      expect(slug, id).not.toContain("/");
      expect(slug, id).not.toContain("\\");
      expect(slug, id).not.toContain(" ");
    }
  });

  it("is stable across calls and unique across every current device id", () => {
    for (const id of DEVICE_IDS) expect(slugForDevice(id)).toBe(slugForDevice(id));
    const slugs = DEVICE_IDS.map(id => slugForDevice(id));
    expect(new Set(slugs).size).toBe(DEVICE_IDS.length);
  });

  it("keeps an empty id a valid non-empty segment", () => {
    expect(slugForDevice("")).toBe("device");
  });
});

describe("device-derived matrix paths", () => {
  it("builds a colon-free screenshot path while the route slug is unchanged", () => {
    const file = deviceScreenshotPath("/tmp/matrix", ANDROID_LARGE, "/about");
    expect(file).toBe(path.join("/tmp/matrix", "chrome-Samsung_Galaxy_S23_Ultra_13.0-browserstack-mobile", "about.png"));
    expect(file).not.toContain(":");
  });

  it("writes the per-device report under a colon-free path and keeps the real device id in the JSON", () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "matrix-report-"));
    try {
      const report: DeviceReport = {
        device: ANDROID_SMALL,
        deviceName: "Samsung Galaxy S23",
        origin: "https://skipwait.me",
        build: "test-build",
        scope: "routes",
        shard: "1/1",
        startedAt: "2027-01-02T00:00:00.000Z",
        finishedAt: "2027-01-02T00:00:01.000Z",
        routes: 0,
        expected: 0,
        readings: [],
      };
      const file = writeDeviceReport(report, outDir);
      expect(file).toBe(deviceReportPath(outDir, ANDROID_SMALL));
      expect(file).not.toContain(":");
      expect(existsSync(file)).toBe(true);
      expect(JSON.parse(readFileSync(file, "utf8")).device).toBe(ANDROID_SMALL);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

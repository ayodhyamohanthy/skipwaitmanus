// @vitest-environment node
// BUG-8058: device run 53125523024 passed the hold-still guard at 10:43:11Z, Playwright started at 10:43:15Z, Deploy
// Web run 53127250362 started at 10:43:22Z, and the served page build changed mid-run (ios-small read 1b2752361dd;
// ios-large and the tablet read 3fb41a73a58), while the ios-small /conversation page hit the app error boundary. The
// guard sampled the served sha only before the device phase, and nothing compared the served build after it or
// stopped a moving-build run from recording device/served-build. These pin the before/after window and its fail-loud
// behaviour.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const LIVE = readFileSync(path.join(root, ".github/workflows/live-qa-devices-live.yml"), "utf8");

const stepMarker = (name: string) => `      - name: ${name}\n`;
const stepIndex = (name: string) => LIVE.indexOf(stepMarker(name));
function stepBlock(name: string): string {
  const marker = stepMarker(name);
  const start = LIVE.indexOf(marker);
  if (start < 0) return "";
  const rest = LIVE.slice(start + marker.length);
  const next = rest.search(/\n      - name: |\n\n  [a-z0-9-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next);
}

const BEFORE = "Record the served build before the device phase";
const AFTER = "Refuse a device reading whose served build changed mid-run";
const IPHONE = "Run both journeys on the iPhone and iPad devices";
const ANDROID = "Run both journeys on the Android device";
const WINDOW = "Refuse the run while production is being redeployed";
const PREFLIGHT = "Prove the no-show ladder's state where this run is pointed";
const UPLOAD = "Upload the device evidence";
const RECORD = "Record the build this run tested";

describe("the device lane holds one served build across the whole device phase (BUG-8058)", () => {
  it("records the served sha after the hold-still guard and right before the Playwright runners", () => {
    expect(stepIndex(BEFORE)).toBeGreaterThan(0);
    expect(stepIndex(WINDOW)).toBeGreaterThan(0);
    expect(stepIndex(PREFLIGHT)).toBeGreaterThan(0);
    expect(stepIndex(IPHONE)).toBeGreaterThan(0);
    expect(stepIndex(WINDOW)).toBeLessThan(stepIndex(PREFLIGHT));
    expect(stepIndex(PREFLIGHT)).toBeLessThan(stepIndex(BEFORE));
    expect(stepIndex(BEFORE)).toBeLessThan(stepIndex(IPHONE));
    const before = stepBlock(BEFORE);
    expect(before).toContain("if: ${{ steps.served.outputs.changed == 'true' }}");
    expect(before).toContain("id: device_before");
    expect(before).toContain("git-commit[^>]*");
    expect(before).toContain("cache-control: no-cache");
    expect(before).toContain("could not read the served sha before the device phase");
    expect(before).toContain('echo "sha=$before" >> "$GITHUB_OUTPUT"');
  });

  it("re-reads the served sha after both device runners and fails a run whose build changed mid-run", () => {
    expect(stepIndex(AFTER)).toBeGreaterThan(stepIndex(ANDROID));
    expect(stepIndex(AFTER)).toBeLessThan(stepIndex(UPLOAD));
    const after = stepBlock(AFTER);
    // Runs even when a device step failed, so a failure is told apart from a moving build.
    expect(after).toContain("if: ${{ steps.served.outputs.changed == 'true' && always() }}");
    expect(after).toContain("BEFORE_SHA: ${{ steps.device_before.outputs.sha }}");
    expect(after).toContain("git-commit[^>]*");
    expect(after).toContain("cache-control: no-cache");
    expect(after).toContain('if [ "$after" != "$BEFORE_SHA" ]');
    expect(after).toContain("production was redeployed during the device phase");
    expect(after).toContain("not a product finding");
    expect(after).toContain("no device/served-build status is recorded");
    expect(after).toMatch(/if \[ "\$after" != "\$BEFORE_SHA" \]; then\n(?:.*\n)*?            exit 1\n/);
    // An unreadable or unrecorded before-sha never passes silently either.
    expect(after).toContain("no served build was recorded before the device phase");
    expect(after).toContain("could not read the served sha after the device phase");
  });

  it("records device/served-build only for a successful run of one build", () => {
    const record = stepBlock(RECORD);
    expect(record).toContain("if: ${{ steps.served.outputs.changed == 'true' && success() }}");
    expect(record).toContain("statuses/${{ steps.device_before.outputs.sha }}");
    expect(record).toContain("-f context=device/served-build");
    // The status names the build recorded before the device phase, which the mid-run check proved is also the build
    // served at its end - never a build the run did not read.
    expect(record).not.toContain("statuses/${{ steps.served.outputs.sha }}");
    // The mid-run check runs before the record, so a failed check leaves success() false and no status is written.
    expect(stepIndex(AFTER)).toBeLessThan(stepIndex(RECORD));
  });

  it("keeps the hold-still guard and the no-show preflight before the device phase", () => {
    const windowStep = stepBlock(WINDOW);
    expect(windowStep).toContain("served sha 20s later");
    expect(windowStep).toContain("production is being redeployed");
    expect(stepIndex(WINDOW)).toBeLessThan(stepIndex(IPHONE));
    expect(stepBlock(PREFLIGHT)).toContain("e2e/devices/noShowExpectation.ts");
  });
});

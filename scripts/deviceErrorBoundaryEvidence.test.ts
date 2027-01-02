// @vitest-environment node
// BUG-8058: Live QA devices run 53125523024 failed ios-small referrer-queue at the Accept & connect button with the
// app error boundary on screen ("Something went wrong"), on build 1b2752361dd, while Deploy Web run 53127250362 was
// rolling (10:43:22Z-10:46:48Z) and ios-large/tablet later read 3fb41a73a58 in the same job. The boundary already
// reports what it caught in `data-error` (BOUNDARY-diagnostic, 27 Dec 2026), but the device break line only carried
// the page's innerText, which never holds an attribute - so the run could not say whether it was a stale-chunk reload
// or a product render error. These pin that the break line now carries the boundary's own diagnostic.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { errorBoundaryNote } from "../e2e/devices/journeys";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
const boundary = readFileSync(path.join(root, "client/src/components/ErrorBoundary.tsx"), "utf8");
const fallback = readFileSync(path.join(root, "client/src/components/goal/wrapper/GoalErrorFallback.tsx"), "utf8");

describe("device break line carries the error boundary's own diagnostic (BUG-8058)", () => {
  it("turns a recorded boundary diagnostic into a bounded note and stays empty off the error screen", () => {
    expect(errorBoundaryNote("")).toBe("");
    expect(errorBoundaryNote(null)).toBe("");
    expect(errorBoundaryNote(undefined)).toBe("");
    expect(errorBoundaryNote("   ")).toBe("");
    const diagnostic = "name=TypeError;message=Cannot read properties of undefined (reading 'PreAcceptQuestionPanel');reloadSpent=true;reloadBy=wrapper";
    expect(errorBoundaryNote(diagnostic)).toBe(` [error boundary: ${diagnostic}]`);
    expect(errorBoundaryNote("x".repeat(400))).toBe(` [error boundary: ${"x".repeat(300)}…]`);
  });

  it("reads the GoalErrorFallback's data-error attribute in the step failure line, before the failed requests", () => {
    const start = journeys.indexOf("async function step(");
    expect(start).toBeGreaterThan(0);
    const step = journeys.slice(start, journeys.indexOf("\nasync function signOut(", start));
    expect(step).toContain("[data-goal-wrapper='error']");
    expect(step).toContain('getAttribute("data-error")');
    expect(step).toContain("errorBoundaryNote(boundary)");
    expect(step.indexOf("errorBoundaryNote(boundary)")).toBeLessThan(step.indexOf("[failed requests:"));
    // The attribute and the diagnostic come from the same fallback and boundary the app renders.
    expect(fallback).toContain('data-goal-wrapper="error"');
    expect(fallback).toContain("data-error={diagnostic}");
    expect(boundary).toContain("boundaryDiagnostic(error)");
  });
});

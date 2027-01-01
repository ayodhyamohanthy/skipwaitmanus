// BUG-7816: the nightly full-tier real-device run failed its tablet leg at the jobs-filters-sheet step on every run
// checked (31 Dec run 52872267268, 1 Jan run 53065543580, iPad 9th session 1b2d8a293bf3f35b1561211c7e57e2d0c01f490d):
// "the filter sheet did not open within 30s after tapping Filters ... trigger aria-expanded=no trigger". /jobs renders
// its filters inline from 641 CSS px up (useIsDesktop's "(min-width: 641px)"; client/src/pages/jobs/JobsResultsFilters.tsx
// `desktop ? ...`), so every iPad is the inline layout with no sheet and no aria-haspopup trigger, and the step's label
// fallback `getByRole("button", { name: /filter/i })` matched "Reset filters" instead. The step now reads the layout
// first: the inline layout at a desktop width is recorded and passes, a phone width with no trigger still fails.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JOBS_FILTERS_INLINE_MIN_WIDTH, JOBS_FILTERS_TRIGGER_NAME, jobsFiltersLayout } from "../e2e/devices/journeys";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
const useIsDesktop = readFileSync(path.join(root, "client/src/components/goal/useIsDesktop.ts"), "utf8");
const filtersSource = readFileSync(path.join(root, "client/src/pages/jobs/JobsResultsFilters.tsx"), "utf8");

/** The jobs-filters-sheet step, from its step() call to the sheet click that only the phone layout reaches. */
function stepBlock(source: string): string {
  const start = source.indexOf('await step(page, info, "jobs-filters-sheet"');
  const end = source.indexOf("await filters.click({ timeout: STEP_TIMEOUT });", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

const block = stepBlock(journeys);

describe("the jobs-filters step reads the layout before it looks for a sheet (BUG-7816)", () => {
  it("names only the sheet trigger: the active-count badge still matches, Reset filters never does", () => {
    expect(JOBS_FILTERS_TRIGGER_NAME.test("Filters")).toBe(true);
    expect(JOBS_FILTERS_TRIGGER_NAME.test("Filters 2")).toBe(true);
    expect(JOBS_FILTERS_TRIGGER_NAME.test("Reset filters")).toBe(false);
    expect(JOBS_FILTERS_TRIGGER_NAME.test("Filter jobs")).toBe(false);
    expect(block).not.toBe("");
    expect(block).not.toContain("name: /filter/i");
    expect(block).toContain("page.getByRole(\"button\", { name: JOBS_FILTERS_TRIGGER_NAME })");
  });

  it("uses the same breakpoint the page uses to choose the inline layout", () => {
    expect(useIsDesktop).toContain(`(min-width: ${JOBS_FILTERS_INLINE_MIN_WIDTH}px)`);
    // The inline group the step looks for is the one the page renders: role group, named "Filter jobs".
    expect(filtersSource).toContain('role="group" aria-label="Filter jobs"');
    expect(block).toContain('[role="group"][aria-label="Filter jobs"]');
  });

  it("takes the sheet path whenever the trigger is on the page, at any width", () => {
    expect(jobsFiltersLayout({ triggerVisible: true, inlineFieldsVisible: false, viewportWidth: 390 })).toEqual({ layout: "sheet" });
    expect(jobsFiltersLayout({ triggerVisible: true, inlineFieldsVisible: false, viewportWidth: 820 })).toEqual({ layout: "sheet" });
  });

  it("records the inline layout at a desktop width (every iPad), with no sheet to open", () => {
    expect(jobsFiltersLayout({ triggerVisible: false, inlineFieldsVisible: true, viewportWidth: 810 })).toEqual({ layout: "inline" });
    expect(jobsFiltersLayout({ triggerVisible: false, inlineFieldsVisible: true, viewportWidth: JOBS_FILTERS_INLINE_MIN_WIDTH })).toEqual({ layout: "inline" });
  });

  it("still fails a phone width with no trigger, whether or not inline fields show", () => {
    const inlineOnPhone = jobsFiltersLayout({ triggerVisible: false, inlineFieldsVisible: true, viewportWidth: JOBS_FILTERS_INLINE_MIN_WIDTH - 1 });
    expect(inlineOnPhone.layout).toBe("missing");
    expect(inlineOnPhone.layout === "missing" && inlineOnPhone.reason).toMatch(/inline at 640px/);
    const nothing = jobsFiltersLayout({ triggerVisible: false, inlineFieldsVisible: false, viewportWidth: 390 });
    expect(nothing.layout).toBe("missing");
    expect(nothing.layout === "missing" && nothing.reason).toMatch(/no Filters control and no inline filters/);
  });

  it("records the layout and passes the inline layout without tapping anything", () => {
    expect(block).toContain('{ name: "jobs-filters.layout", value: "inline" }');
    expect(block).toContain('{ name: "jobs-filters.layout", value: "sheet" }');
    expect(block).toContain('{ name: "jobs-filters.viewport_width", value: reading.viewportWidth }');
    // The inline branch returns before the sheet click: nothing on the inline layout is tapped.
    const inlineBranch = block.slice(block.indexOf('if (decision.layout === "inline")'));
    expect(inlineBranch).toContain("return;");
    expect(inlineBranch.indexOf("return;")).toBeLessThan(inlineBranch.indexOf('{ name: "jobs-filters.layout", value: "sheet" }'));
  });
});

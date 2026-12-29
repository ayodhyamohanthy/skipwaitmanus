// @vitest-environment node
// PERF-jobs-filters-sheet: the catalogue's filters module must not import Radix at module scope. When it
// did, the /jobs first-load graph carried @radix-ui/react-dialog and its runtime (assets/Combination-*.js)
// for a sheet that only exists after a tap. The sheet keeps its own module and stays a dynamic import.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

describe("PERF-jobs-filters-sheet", () => {
  it("keeps Radix out of the catalogue's static filters module", () => {
    const filters = read("JobsResultsFilters.tsx");
    expect(filters).not.toMatch(/from "@radix-ui\/react-dialog"/);
    expect(filters).toMatch(/lazy\(\(\) => import\("\.\/JobsFiltersSheet"\)/);
  });

  it("keeps the sheet's dialog in its own module", () => {
    const sheet = read("JobsFiltersSheet.tsx");
    expect(sheet).toMatch(/from "@radix-ui\/react-dialog"/);
    expect(sheet).toMatch(/Dialog\.Content/);
  });
});

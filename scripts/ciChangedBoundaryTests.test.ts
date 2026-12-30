// @vitest-environment node
// CI-pr-boundary-audits (29 Dec 2026): a pull request that touches client/src/pages or client/src/components must
// run the import-graph audits. --changed selects by import graph, and the audits read the graph with readFileSync
// instead of importing it, so #6770's green pull-request selection never ran them and main went red on both.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isVitestTestFile } from "./ciChangedScriptTests.mjs";
import { AUDITED_TREES, BOUNDARY_AUDITS, boundaryAuditsFor, main, touchesAuditedTree } from "./ciChangedBoundaryTests.mjs";

describe("touchesAuditedTree", () => {
  it("names a change to a page or a component", () => {
    expect(touchesAuditedTree(["client/src/pages/jobs/JobsFiltersSheet.tsx"])).toBe(true);
    expect(touchesAuditedTree(["client/src/components/goal/GoalNum.tsx"])).toBe(true);
    expect(touchesAuditedTree(["scripts/x.mjs", "client/src/pages/explore/ExploreCompany.tsx"])).toBe(true);
  });

  it("leaves every other tree alone, including a look-alike path", () => {
    expect(touchesAuditedTree(["server/companySeoEdge.test.ts"])).toBe(false);
    expect(touchesAuditedTree(["shared/referralOutcomes.ts"])).toBe(false);
    expect(touchesAuditedTree(["client/src/lib/useInViewOnce.ts"])).toBe(false);
    expect(touchesAuditedTree(["docs/client/src/pages/note.md"])).toBe(false);
    expect(touchesAuditedTree(["client/src/pagesX/Thing.tsx"])).toBe(false);
    expect(touchesAuditedTree([])).toBe(false);
  });
});

describe("boundaryAuditsFor", () => {
  it("selects every audit for a change that adds a file under client/src/pages", () => {
    expect(boundaryAuditsFor({ changed: ["client/src/pages/jobs/JobsFiltersSheet.tsx"] })).toEqual([...BOUNDARY_AUDITS]);
  });

  it("selects every audit for a change under client/src/components", () => {
    expect(boundaryAuditsFor({ changed: ["client/src/components/goal/GoalNum.tsx"] })).toEqual([...BOUNDARY_AUDITS]);
  });

  it("selects nothing for a change outside those trees, so no other pull request pays for the suite", () => {
    expect(boundaryAuditsFor({ changed: [".github/workflows/ci.yml", "scripts/ciChangedBoundaryTests.mjs"] })).toEqual([]);
  });
});

describe("the audits the gate names", () => {
  it("names the two audits #6770 reddened main on", () => {
    expect(BOUNDARY_AUDITS).toContain("client/src/test/goalPagesBoundary.test.ts");
    expect(BOUNDARY_AUDITS).toContain("client/src/components/goal/goalBoundary.test.ts");
  });

  it("names the other two audits of the same class, which --changed can miss the same way", () => {
    expect(BOUNDARY_AUDITS).toContain("client/src/pages/jobs/jobsFiltersSheetBoundary.test.ts");
    expect(BOUNDARY_AUDITS).toContain("client/src/components/goal/wrapper/appWrapperBoundary.test.ts");
  });

  it("names files that exist and that vitest's include list selects", () => {
    for (const audit of BOUNDARY_AUDITS) {
      expect(existsSync(audit), `${audit} does not exist`).toBe(true);
      expect(isVitestTestFile(audit), `${audit} is not in vitest's include list`).toBe(true);
    }
  });

  it("walks only trees that exist, so a rename cannot leave the gate pointing at nothing", () => {
    for (const tree of AUDITED_TREES) expect(existsSync(tree), `${tree} does not exist`).toBe(true);
  });
});

describe("main", () => {
  const fakeGit = (diffOut: string) => {
    const calls: string[][] = [];
    const run = (args: string[]) => {
      calls.push(args);
      if (args[0] === "diff") return diffOut;
      return "";
    };
    return { run, calls };
  };
  const collect = () => {
    const out: string[] = [];
    return { out, write: (chunk: string) => out.push(chunk) };
  };

  it("prints both audits for a base whose diff adds a page file", () => {
    const { run, calls } = fakeGit("client/src/pages/jobs/JobsFiltersSheet.tsx\n");
    const { out, write } = collect();
    expect(main(["--base", "abc123"], run, write)).toBe(0);
    expect(out.join("").trim().split("\n")).toEqual([...BOUNDARY_AUDITS]);
    expect(calls[0]).toEqual(["cat-file", "-e", "abc123^{commit}"]);
    expect(calls[1]).toEqual(["diff", "--name-only", "--no-renames", "abc123"]);
  });

  it("prints nothing for a diff outside the audited trees", () => {
    const { run } = fakeGit("docs/LANES.md\n");
    const { out, write } = collect();
    expect(main(["--base", "abc123"], run, write)).toBe(0);
    expect(out.join("")).toBe("");
  });

  it("fails rather than reading as nothing to run when the base cannot be read", () => {
    const run = (args: string[]) => {
      if (args[0] === "cat-file") throw new Error("fatal: Not a valid object name");
      return "";
    };
    const { out, write } = collect();
    expect(main(["--base", "deadbeef"], run, write)).toBe(1);
    expect(out.join("")).toBe("");
  });

  it("fails on a usage error instead of selecting nothing", () => {
    const { out, write } = collect();
    expect(main([], () => "", write)).toBe(2);
    expect(main(["--base"], () => "", write)).toBe(2);
    expect(out.join("")).toBe("");
  });
});

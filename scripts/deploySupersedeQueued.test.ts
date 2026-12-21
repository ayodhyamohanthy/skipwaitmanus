import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { supersededRunIds } from "./deploySupersedeQueued.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

describe("supersededRunIds", () => {
  it("cancels a waiting run behind this one", () => {
    const runs = [
      { id: 3, status: "pending" },
      { id: 2, status: "in_progress" },
      { id: 1, status: "completed", conclusion: "success" },
    ];
    expect(supersededRunIds(runs, 3)).toEqual([]);
    expect(supersededRunIds(runs, 2)).toEqual([3]);
  });

  it("never cancels the run in flight, whatever its position", () => {
    const runs = [
      { id: 9, status: "in_progress" },
      { id: 8, status: "queued" },
    ];
    expect(supersededRunIds(runs, 7)).toEqual([8]);
  });

  it("ignores finished runs and the current run", () => {
    const runs = [
      { id: 5, status: "completed", conclusion: "cancelled" },
      { id: 4, status: "completed", conclusion: "success" },
      { id: 3, status: "queued" },
    ];
    expect(supersededRunIds(runs, 3)).toEqual([]);
  });

  it("survives an empty or unreadable list", () => {
    expect(supersededRunIds([], 1)).toEqual([]);
    expect(supersededRunIds(undefined, 1)).toEqual([]);
  });
});

describe("the Deploy API workflow supersedes queued runs", () => {
  it("cancels waiting runs from resolve-target and may do so with actions: write", () => {
    const wf = readFileSync(join(root, ".github/workflows/deploy-api.yml"), "utf8");
    expect(wf).toContain("Supersede queued deploys");
    expect(wf).toContain("node scripts/deploySupersedeQueued.mjs");
    expect(wf).toContain("/actions/runs/$id/cancel");
    expect(wf).toMatch(/^permissions:\n {2}contents: write\n {2}issues: write\n(?: {2}#.*\n)* {2}actions: write$/m);
  });
});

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

describe("no workflow cancels a deploy that has not started", () => {
  // DEPLOY-no-cancel-unstarted (21 Dec 2026): a run cancelled before its first job can never execute, and the
  // release gate then waits 45 minutes on a CI run that never starts. Superseding a waiting run is strictly
  // worse than letting it wait, so the step that did it is gone from Deploy API. GitHub's own one-pending rule
  // still replaces a waiting run when a new one arrives, which is why reconcile now refuses to dispatch while
  // any deploy is outstanding (scripts/deployReconcile.mjs).
  it("has no supersede step in Deploy API", () => {
    const wf = readFileSync(join(root, ".github/workflows/deploy-api.yml"), "utf8");
    expect(wf).not.toContain("Supersede queued deploys");
    expect(wf).not.toContain("node scripts/deploySupersedeQueued.mjs");
  });
});

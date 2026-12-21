import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * DEPLOY-resolve-once-at-execution (21 Dec 2026): resolve-target must anchor its walk on the live tip of
 * main, not on the sha the run was queued for. A dispatched run waits for a runner, main moves while it
 * waits, and anchoring on its own sha shipped the commit that was newest at dispatch (run 50682440121
 * deployed 9b410c914 while main was already bc9625c8a). These assertions pin that anchor and the walk
 * depth that covers the CI lag, so a later edit cannot quietly put the stale anchor back.
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const workflow = readFileSync(join(root, ".github/workflows/deploy-api.yml"), "utf8");

/** The resolve-target job's own lines: from its key to the next job key at the same indent. */
function resolveTargetJob() {
  const start = workflow.indexOf("\n  resolve-target:\n");
  expect(start).toBeGreaterThan(-1);
  const rest = workflow.slice(start + 1);
  const end = rest.search(/\n {2}[a-z][a-z-]*:\n/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("resolve-target anchors on the live tip", () => {
  it("walks from origin/main rather than from the sha this run was queued for", () => {
    const job = resolveTargetJob();
    expect(job).toContain("start=$(git rev-parse origin/main)");
    expect(job).not.toContain("start=$HEAD_SHA");
  });

  it("walks deep enough to cover the CI lag", () => {
    const depth = /rev-list --first-parent -n (\d+) "\$start"/.exec(resolveTargetJob());
    expect(depth).not.toBeNull();
    expect(Number(depth?.[1])).toBeGreaterThanOrEqual(60);
  });

  it("keeps the green-only walk, the fetch and the four required checks", () => {
    const job = resolveTargetJob();
    expect(job).toContain("git fetch --no-tags origin main");
    expect(job).toContain('"typecheck"');
    expect(job).toContain('"unit + component + route tests"');
    expect(job).toContain('"production build"');
    expect(job).toContain('"e2e journeys"');
    expect(job).toContain('if [ "$verdict" = "green" ]');
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * DEPLOY-resolve-once-at-execution (21 Dec 2026): resolve-target must anchor on the live tip of main, not
 * on the sha the run was queued for. A dispatched run waits for a runner, main moves while it waits, and
 * anchoring on its own sha shipped the commit that was newest at dispatch (run 50682440121 deployed
 * 9b410c914 while main was already bc9625c8a). These assertions pin that anchor and the green-only target,
 * so a later edit cannot quietly put the stale anchor back.
 *
 * DEPLOY-newest-tested-at-execution (21 Dec 2026): the green-only target is now the newest commit CI itself
 * reports as passed, not a fixed-depth walk back from the tip. The walk stopped at 60 commits, merges arrive
 * faster than CI finishes, so it found nothing, fell back to the run's own sha and the release gate waited
 * 45 minutes on a CI run that never started (run 50705848703, target 0de747971).
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const workflow = readFileSync(join(root, ".github/workflows/deploy-api.yml"), "utf8");
// RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the resolver moved out of the workflow's inline
// shell into scripts/releaseTarget.mjs, which reads the newest green main runs through gh.greenMainRuns.
const resolver = readFileSync(join(root, "scripts/releaseTarget.mjs"), "utf8");
const greenRelease = readFileSync(join(root, "scripts/require-green-release.mjs"), "utf8");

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

  it("takes the newest commit CI reports as passed instead of walking back a fixed depth", () => {
    const job = resolveTargetJob();
    // RELEASE-walk-has-a-budget: the walk carries its own deadline so an exhausted walk names what it did not
    // reach instead of being killed silently. The cap and the rule are unchanged.
    // DEPLOY-honour-dispatched-head (1 Jan 2027): the walk no longer picks what ships - the requested head does, or
    // the run refuses. The walk still runs with the same cap and budget, only for a refusal, to name the newest
    // journey-tested commit a person could dispatch instead.
    expect(job).toContain('newest=$(node scripts/releaseTarget.mjs --deployed "$live" --cap 25 --budget-ms 90000)');
    expect(resolver).toContain("gh.greenMainRuns(cap)");
    expect(greenRelease).toContain("/actions/workflows/ci.yml/runs?branch=${RELEASE_BRANCH}&status=success&per_page=${limit}");
    expect(greenRelease).toContain("workflow_runs");
    // A fixed depth was the defect: 60 commits was shallower than the CI lag, so the walk found nothing and
    // fell back to this run's own sha (run 50705848703, 21 Dec 2026).
    expect(job).not.toContain("rev-list --first-parent -n");
  });

  it("keeps the fetch and the anchor, and no longer falls back to this run's commit when CI reports no green run", () => {
    const job = resolveTargetJob();
    expect(job).toContain("git fetch --no-tags origin main");
    expect(job).not.toContain('if [ -z "$target" ]');
    expect(job).not.toContain("target=$HEAD_SHA");
  });
});

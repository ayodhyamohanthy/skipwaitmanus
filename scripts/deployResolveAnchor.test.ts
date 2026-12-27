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

  it("takes the newest journey-tested commit CI reports as passed instead of walking back a fixed depth", () => {
    const job = resolveTargetJob();
    // RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the target is the newest commit on main whose
    // own tree executed and passed the journeys, resolved by scripts/releaseTarget.mjs (scripts/releaseTarget.test.ts)
    // and anchored on the deployed commit.
    expect(job).toContain("node scripts/releaseTarget.mjs");
    expect(job).toContain('--deployed "$live" --cap 25');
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

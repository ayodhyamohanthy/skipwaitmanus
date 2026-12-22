import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { assertDeployShipped, awaitShipped, healthUrl, servedCommitOf } from "./assertDeployShipped.mjs";
import { deployWouldShipNothing } from "./deployDispatchGuard.mjs";

const TARGET = "a1f42bbb1c290ab13f80d62c5605ad8ff26d2e81";
const LIVE = "514c647d43b9ad18a2c49850ed326c408fcbade7";

// DEPLOY-green-means-live (21 Dec 2026): five Deploy API runs concluded success while production stayed on
// 514c647d4. These pin the two clauses that make that a failure, and the dispatch question that stops it earlier.
describe("DEPLOY-health-cache-busted", () => {
  it("asks for a URL no cache has seen, so a stale edge copy cannot decide the verdict", () => {
    const first = healthUrl(1_700_000_000_000);
    const second = healthUrl(1_700_000_001_000);
    expect(first).toBe("https://skipwait.me/api/health?cb=1700000000000");
    expect(first).not.toBe(second);
    expect(first.startsWith("https://skipwait.me/api/health?")).toBe(true);
  });
});

describe("a deploy that ships nothing is not a successful deploy", () => {
  it("fails when the run resolved to the commit production already served", () => {
    const verdict = assertDeployShipped({ expected: LIVE, liveBefore: LIVE, served: LIVE });
    expect(verdict.ok).toBe(false);
    expect(verdict.clause).toBe("nothing-owed");
    expect(verdict.message).toContain("nothing was deployed");
  });

  it("fails when the run deployed but production still serves something else", () => {
    const verdict = assertDeployShipped({ expected: TARGET, liveBefore: LIVE, served: LIVE });
    expect(verdict.ok).toBe(false);
    expect(verdict.clause).toBe("did-not-land");
    expect(verdict.message).toContain(`still serves ${LIVE}`);
  });

  it("fails when production's commit cannot be read, rather than assuming the deploy landed", () => {
    const verdict = assertDeployShipped({ expected: TARGET, liveBefore: LIVE, served: null });
    expect(verdict.ok).toBe(false);
    expect(verdict.clause).toBe("did-not-land");
  });

  it("passes only when production moved to the target", () => {
    const verdict = assertDeployShipped({ expected: TARGET, liveBefore: LIVE, served: TARGET });
    expect(verdict.ok).toBe(true);
    expect(verdict.clause).toBe("shipped");
    expect(verdict.message).toContain(LIVE);
  });

  it("reads the served commit from /api/health and refuses an unreadable one", () => {
    expect(servedCommitOf(JSON.stringify({ commitSha: TARGET }))).toBe(TARGET);
    expect(servedCommitOf("not json")).toBeNull();
    expect(servedCommitOf(JSON.stringify({ commitSha: "unknown" }))).toBeNull();
  });
});

describe("a dispatch that would ship nothing does not start", () => {
  it("does not dispatch when production already serves the newest green main commit", () => {
    const decision = deployWouldShipNothing({ live: LIVE, target: LIVE });
    expect(decision.dispatch).toBe(false);
    expect(decision.reason).toContain("nothing to deploy");
  });

  it("dispatches when production is behind the newest green main commit", () => {
    const decision = deployWouldShipNothing({ live: LIVE, target: TARGET });
    expect(decision.dispatch).toBe(true);
  });

  it("dispatches rather than guessing when either commit is unreadable", () => {
    expect(deployWouldShipNothing({ live: null, target: TARGET }).dispatch).toBe(true);
    expect(deployWouldShipNothing({ live: LIVE, target: null }).dispatch).toBe(true);
  });
});

// The container swap is not instant: the release can be active while the edge still answers the previous commit for
// a few seconds. A deploy that shipped must not fail on that, and one that never lands must still fail.
describe("a deploy is given a moment to appear at the edge, not forever", () => {
  const noSleep = async () => {};

  it("passes once production answers the deployed commit", async () => {
    const answers = [LIVE, LIVE, TARGET];
    const verdict = await awaitShipped({ expected: TARGET, liveBefore: LIVE, read: async () => answers.shift() ?? TARGET, sleep: noSleep });
    expect(verdict.ok).toBe(true);
  });

  it("still fails when production never answers it", async () => {
    const verdict = await awaitShipped({ expected: TARGET, liveBefore: LIVE, read: async () => LIVE, sleep: noSleep, attempts: 3 });
    expect(verdict.ok).toBe(false);
    expect(verdict.clause).toBe("did-not-land");
    expect(verdict.message).toContain(LIVE);
  });

  it("does not retry a run that owed nothing", async () => {
    let reads = 0;
    const verdict = await awaitShipped({ expected: LIVE, liveBefore: LIVE, read: async () => { reads += 1; return LIVE; }, sleep: noSleep });
    expect(verdict.clause).toBe("nothing-owed");
    expect(reads).toBe(1);
  });
});


// D-1030 (DEPLOY-assert-target-script): the Deploy API job checks out the resolved target, which can
// predate a script added on main. The assert step must run scripts/assertDeployShipped.mjs from the
// triggering commit (github.sha / $GITHUB_SHA), never from the target checkout.
describe("the Deploy API assert step runs the script from the workflow's own commit (D-1030)", () => {
  const workflow = readFileSync(path.resolve(__dirname, "../.github/workflows/deploy-api.yml"), "utf8");
  const stepStart = workflow.indexOf("      - name: Assert production serves the commit this run deployed\n");
  const stepEnd = stepStart < 0 ? -1 : workflow.indexOf("\n      - name:", stepStart + 1);
  const step = stepStart < 0 ? "" : workflow.slice(stepStart, stepEnd < 0 ? undefined : stepEnd);

  it("finds the assert step and keeps its runtime-only condition and target/live inputs", () => {
    expect(step).not.toBe("");
    expect(step).toContain("if: steps.changes.outputs.classification == 'runtime'");
    expect(step).toContain("EXPECTED_SHA: ${{ needs.resolve-target.outputs.target }}");
    expect(step).toContain("LIVE_BEFORE: ${{ needs.resolve-target.outputs.live }}");
  });

  it("runs scripts/assertDeployShipped.mjs from the triggering commit, never from the target checkout", () => {
    expect(step).toMatch(/\bgithub\.sha\b|\$\{?GITHUB_SHA\}?/);
    expect(step).toMatch(/git (?:worktree add|show)[^\n]*(?:github\.sha|\$\{?GITHUB_SHA\}?)/);
    expect(step).toMatch(/node\s+(?:\.deploy-assertion\/scripts\/|"\$RUNNER_TEMP\/|\$RUNNER_TEMP\/|.*\$\{?GITHUB_SHA\}?.*)assertDeployShipped\.mjs/);
    expect(step).not.toMatch(/^\s*node scripts\/assertDeployShipped\.mjs\s*$/m);
  });
});

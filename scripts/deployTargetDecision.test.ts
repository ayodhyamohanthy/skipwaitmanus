import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { decideDeployTarget, decisionOutputs } from "./deployTargetDecision.mjs";

/**
 * DEPLOY-head-move-is-loud (23 Dec 2026). The failure being designed out: a deploy run whose resolved target
 * production cannot take skipped every later job and concluded success, so a green run reported nothing while
 * production stayed stale. The two stuck shapes must now be loud; a real no-op and production-ahead stay quiet.
 */
const LIVE = "1111111111111111111111111111111111111111";
const TARGET = "2222222222222222222222222222222222222222";
const TIP = "3333333333333333333333333333333333333333";

describe("decideDeployTarget", () => {
  it("ships when production is behind the resolved target", () => {
    const decision = decideDeployTarget({ live: LIVE, target: TARGET, liveIsAncestorOfTarget: true });
    expect(decision).toMatchObject({ ship: true, blocked: false });
    expect(decision.reason).toContain("carries it forward");
  });

  it("says out loud that the head moved while the run was queued, and still ships the re-resolved target", () => {
    const decision = decideDeployTarget({ live: LIVE, target: TARGET, tip: TIP, headSha: LIVE, liveIsAncestorOfTarget: "true" });
    expect(decision.ship).toBe(true);
    expect(decision.reason).toContain(`main moved to ${TIP}`);
  });

  it("is a quiet no-op when production already serves the newest green commit", () => {
    expect(decideDeployTarget({ live: LIVE, target: LIVE })).toMatchObject({ ship: false, blocked: false });
  });

  it("does not cry wolf when production is ahead of the newest green commit", () => {
    const decision = decideDeployTarget({ live: LIVE, target: TARGET, targetIsAncestorOfLive: true });
    expect(decision).toMatchObject({ ship: false, blocked: false });
    expect(decision.reason).toContain("already in it");
  });

  it("blocks loudly when histories diverged, because no run can move production", () => {
    const decision = decideDeployTarget({ live: LIVE, target: TARGET });
    expect(decision).toMatchObject({ ship: false, blocked: true });
    expect(decision.reason).toContain("diverged");
  });

  it("blocks loudly when there is no readable green commit while production is behind", () => {
    expect(decideDeployTarget({ live: LIVE, target: "" })).toMatchObject({ ship: false, blocked: true });
  });

  it("blocks loudly when production's own sha is unreadable, instead of shipping blind", () => {
    for (const live of ["", "unknown", null, "not-a-sha"]) {
      const decision = decideDeployTarget({ live, target: TARGET });
      expect(decision, String(live)).toMatchObject({ ship: false, blocked: true });
      expect(decision.reason).toContain("unreadable");
    }
  });

  it("blocks loudly when production's sha is unreadable and no green target is readable either", () => {
    expect(decideDeployTarget({ live: "unknown", target: "" })).toMatchObject({ ship: false, blocked: true });
  });

  it("prints the outputs the workflow reads, with a one-line reason", () => {
    const out = decisionOutputs(decideDeployTarget({ live: LIVE, target: TARGET }));
    expect(out.split("\n").map(line => line.split("=")[0])).toEqual(["is_tip", "blocked", "reason", "target", "decision"]);
    expect(out).toContain("blocked=true");
    expect(out.split("\n").find(line => line.startsWith("reason="))).not.toContain("\n");
  });
});

/**
 * DEPLOY-honour-dispatched-head (incident #7856; owner fix shape, docs/deploy-target-mismatch.md, 1 Jan 2027): a run
 * ships the head it was dispatched for or refuses it and says why. The newest journey-tested commit is named in a
 * refusal so a person knows what would ship, but it is never shipped in the requested head's place.
 */
const REQUESTED = "4444444444444444444444444444444444444444";
describe("the head a run was dispatched for is honoured or refused, never swapped", () => {
  const honour = (extra: Record<string, unknown>) => decideDeployTarget({ live: LIVE, target: TARGET, tip: TIP, headSha: REQUESTED, ...extra });

  it("ships the requested head when it qualifies and production is behind it", () => {
    const decision = honour({ requestedState: "qualified", requestedWhy: "its own CI run 70 tested this exact tree", liveIsAncestorOfHead: true });
    expect(decision).toMatchObject({ ship: true, blocked: false, target: REQUESTED, decision: "ship what was requested" });
    expect(decision.reason).toContain(REQUESTED);
  });

  it("ships the requested head while its own CI is still running, and says the release gate judges it", () => {
    const decision = honour({ requestedState: "pending", requestedWhy: "its own CI run 71 is in_progress; the release gate waits for it", liveIsAncestorOfHead: "true" });
    expect(decision).toMatchObject({ ship: true, blocked: false, target: REQUESTED });
    expect(decision.reason).toContain("release gate");
  });

  it("refuses loudly when the requested head does not qualify, naming both shas and the reason", () => {
    const decision = honour({ requestedState: "refused", requestedWhy: "its own CI run 73 concluded failure", liveIsAncestorOfHead: true });
    expect(decision).toMatchObject({ ship: false, blocked: true, target: "" });
    expect(decision.decision).toMatch(/^blocked: /);
    expect(decision.reason).toContain(REQUESTED);
    expect(decision.reason).toContain(TARGET);
    expect(decision.reason).toContain("concluded failure");
  });

  it("refuses loudly, and says so, when no journey-tested commit could be named either", () => {
    const decision = decideDeployTarget({ live: LIVE, target: "", tip: TIP, headSha: REQUESTED, requestedState: "refused", requestedWhy: "it has no CI run of its own", liveIsAncestorOfHead: true });
    expect(decision).toMatchObject({ ship: false, blocked: true, target: "" });
    expect(decision.reason).toContain("no journey-tested commit");
  });

  // DEPLOY-ship-newest-green (owner, 2 Jan 2027): the reversal of the no-substitution rule, guarded three ways.
  describe("shipping the newest green main commit in the requested head's place", () => {
    it("ships the newest green commit when the requested head reached no verdict and production is behind it", () => {
      const decision = honour({ requestedState: "refused", requestedWhy: "its own CI run 74 was cancelled", liveIsAncestorOfHead: true, liveIsAncestorOfTarget: true });
      expect(decision).toMatchObject({ ship: true, blocked: false, target: TARGET, decision: "ship-substitute" });
      // Both commits are named, so a substitution can never be silent.
      expect(decision.reason).toContain(REQUESTED);
      expect(decision.reason).toContain(TARGET);
      expect(decision.reason).toContain("cancelled");
      expect(decision.reason).toContain("nothing production carries is dropped");
    });

    it("refuses the substitution when production is not an ancestor of the green commit", () => {
      const decision = honour({ requestedState: "refused", requestedWhy: "its own CI run 74 was cancelled", liveIsAncestorOfHead: true, liveIsAncestorOfTarget: false });
      expect(decision).toMatchObject({ ship: false, blocked: true, target: "" });
      expect(decision.reason).toContain(TARGET);
    });

    it("refuses when there is no green commit to ship, and says so", () => {
      const decision = decideDeployTarget({ live: LIVE, target: "", tip: TIP, headSha: REQUESTED, requestedState: "refused", requestedWhy: "it has no CI run of its own", liveIsAncestorOfHead: true, liveIsAncestorOfTarget: true });
      expect(decision).toMatchObject({ ship: false, blocked: true, target: "" });
      expect(decision.reason).toContain("no journey-tested commit");
    });

    it("never substitutes a commit for itself", () => {
      const decision = decideDeployTarget({ live: LIVE, target: REQUESTED, tip: TIP, headSha: REQUESTED, requestedState: "refused", requestedWhy: "x", liveIsAncestorOfHead: true, liveIsAncestorOfTarget: true });
      expect(decision).toMatchObject({ ship: false, blocked: true });
    });
  });

  it("is a quiet no-op when production already runs the requested head", () => {
    const decision = decideDeployTarget({ live: REQUESTED, target: TARGET, headSha: REQUESTED, requestedState: "refused", requestedWhy: "x" });
    expect(decision).toMatchObject({ ship: false, blocked: false, decision: "nothing owed" });
  });

  it("is a quiet no-op when production is already ahead of the requested head, whatever its verdict", () => {
    for (const requestedState of ["qualified", "pending", "refused"]) {
      const decision = honour({ requestedState, requestedWhy: "x", headIsAncestorOfLive: true });
      expect(decision, requestedState).toMatchObject({ ship: false, blocked: false, decision: "nothing owed" });
      expect(decision.reason, requestedState).toContain("already in it");
    }
  });

  it("refuses loudly when production and the requested head diverged", () => {
    const decision = honour({ requestedState: "qualified", requestedWhy: "x" });
    expect(decision).toMatchObject({ ship: false, blocked: true });
    expect(decision.reason).toContain("diverged");
  });

  it("refuses loudly when production's sha or the requested head is unreadable", () => {
    expect(decideDeployTarget({ live: "unknown", headSha: REQUESTED, requestedState: "qualified", requestedWhy: "x" })).toMatchObject({ ship: false, blocked: true });
    const bad = decideDeployTarget({ live: LIVE, headSha: "main", requestedState: "qualified", requestedWhy: "x" });
    expect(bad).toMatchObject({ ship: false, blocked: true });
    expect(bad.reason).toContain("not a full sha");
  });

  it("refuses an unknown verdict instead of guessing", () => {
    expect(honour({ requestedState: "maybe", requestedWhy: "x", liveIsAncestorOfHead: true })).toMatchObject({ ship: false, blocked: true });
  });

  // DEPLOY-docs-only-head (1 Jan 2027, Deploy API run 53132737962): a documentation-only head over production.
  it("is a quiet no-op when production already serves everything the requested head changes", () => {
    const decision = honour({ requestedState: "unchanged", requestedWhy: "production already serves everything it changes: every file between them is documentation (2 files)", liveIsAncestorOfHead: true });
    expect(decision).toMatchObject({ ship: false, blocked: false, decision: "nothing owed" });
    expect(decision.reason).toContain(LIVE);
    expect(decision.reason).toContain(REQUESTED);
    expect(decision.reason).toContain("documentation");
  });

  it("still refuses loudly when an unchanged verdict arrives for diverged histories", () => {
    const decision = honour({ requestedState: "unchanged", requestedWhy: "x" });
    expect(decision).toMatchObject({ ship: false, blocked: true });
    expect(decision.reason).toContain("diverged");
  });
});

/** The workflow must actually fail on a blocked decision, and must keep the output name the shape tests pin. */
const root = fileURLToPath(new URL("../", import.meta.url));
const workflow = readFileSync(join(root, ".github/workflows/deploy-api.yml"), "utf8");

function resolveTargetJob() {
  const start = workflow.indexOf("\n  resolve-target:\n");
  expect(start).toBeGreaterThan(-1);
  const rest = workflow.slice(start + 1);
  const end = rest.search(/\n {2}[a-z][a-z-]*:\n/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("resolve-target uses that decision and fails loudly", () => {
  const job = resolveTargetJob();

  it("asks the tested module instead of its own inline chain", () => {
    expect(job).toContain("node scripts/deployTargetDecision.mjs");
    // DEPLOY-honour-dispatched-head: the decision is about the requested head, so its ancestry is what it reads.
    expect(job).toContain("--live-ancestor-of-head");
    expect(job).toContain("--head-ancestor-of-live");
    expect(job).toContain('--requested-state "$requested_state"');
    // The output name stays `is_tip`: requireGreenRelease's shape test pins the two `if:` lines that read it.
    expect(job).toContain("echo \"is_tip=$is_tip\"");
  });

  it("fails the job with the reason when the decision is blocked", () => {
    expect(job).toContain('if [ "$blocked" = "true" ]');
    expect(job).toContain("::error::");
    expect(job).toMatch(/if \[ "\$blocked" = "true" \][\s\S]*?exit 1/);
  });

  it("asks for the verdict on the requested head, prints the pair and the decision, and ships only what it decided", () => {
    expect(job).toContain('requested="$HEAD_SHA"');
    expect(job).toContain('node scripts/releaseTarget.mjs --requested "$requested" --deployed "$live"');
    expect(job).toContain('echo "deploy requested: $requested"');
    expect(job).toContain('target=$(printf \'%s\\n\' "$decision" | sed -n \'s/^target=//p\')');
    expect(job).toContain('echo "deploy target: $target"');
    expect(job).toContain('echo "decision: $decided"');
    // The target line is printed from the decision, after it, so it cannot describe a commit the run will not ship.
    expect(job.indexOf('echo "deploy target: $target"')).toBeGreaterThan(job.indexOf("node scripts/deployTargetDecision.mjs"));
  });

  it("skips the ancestor checks when production's sha is unreadable", () => {
    expect(job).toContain('if [ "$live" != "unknown" ]');
  });

  it("never falls back to this run's commit when CI reports no green run on main", () => {
    // D-1241: the fallback let a run deploy its own queued sha when CI had no successful run to point at.
    expect(job).not.toContain("target=$HEAD_SHA");
    expect(job).not.toContain("falling back to this run");
    expect(job).not.toContain('if [ -z "$target" ]');
  });
});

/** The CLI is what the workflow runs, so it must be runnable on its own. */
describe("the CLI", () => {
  it("prints the outputs and exits 0 for a blocked decision, so the workflow owns the failure", () => {
    const out = execFileSync(process.execPath, [
      join(root, "scripts/deployTargetDecision.mjs"),
      "--live", LIVE, "--target", TARGET, "--tip", TIP, "--head", LIVE,
      "--live-ancestor-of-target", "false", "--target-ancestor-of-live", "false",
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(out).toContain("blocked=true");
    expect(out).toContain("is_tip=false");
  });

  it("prints blocked=true when production's sha is unreadable or no green target is readable", () => {
    for (const args of [
      ["--live", "unknown", "--target", TARGET, "--tip", TIP, "--head", TIP],
      ["--live", LIVE, "--target", "", "--tip", TIP, "--head", TIP],
    ]) {
      const out = execFileSync(process.execPath, [join(root, "scripts/deployTargetDecision.mjs"), ...args], {
        encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      expect(out, args.join(" ")).toContain("blocked=true");
      expect(out, args.join(" ")).toContain("is_tip=false");
    }
  });
});

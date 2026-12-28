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

  it("prints the three outputs the workflow reads, with a one-line reason", () => {
    const out = decisionOutputs(decideDeployTarget({ live: LIVE, target: TARGET }));
    expect(out.split("\n").map(line => line.split("=")[0])).toEqual(["is_tip", "blocked", "reason"]);
    expect(out).toContain("blocked=true");
    expect(out.split("\n").find(line => line.startsWith("reason="))).not.toContain("\n");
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
    expect(job).toContain("--live-ancestor-of-target");
    expect(job).toContain("--target-ancestor-of-live");
    // The output name stays `is_tip`: requireGreenRelease's shape test pins the two `if:` lines that read it.
    expect(job).toContain("echo \"is_tip=$is_tip\"");
  });

  it("fails the job with the reason when the decision is blocked", () => {
    expect(job).toContain('if [ "$blocked" = "true" ]');
    expect(job).toContain("::error::");
    expect(job).toMatch(/if \[ "\$blocked" = "true" \][\s\S]*?exit 1/);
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

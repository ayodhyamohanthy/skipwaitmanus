// @vitest-environment node
// DEPLOY-journeys-gate (owner, 31 Dec 2026): the policy that decides what a deploy ships when the gate speaks. The two
// branches that matter are "the journeys ran and failed" (broken code: refuse) and "the gate could not run" (broken
// pipeline: ship the newest qualified commit and name both shas). Collapsing them is the failure this file exists to
// prevent, so each one is pinned on its own.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GATE_DECISION, journeyGateDeployDecision, main } from "./journeyGateDeployDecision.mjs";

const TIP = "b".repeat(40);
const TARGET = "c".repeat(40);

describe("what a deploy ships when the gate has spoken", () => {
  it("ships the tip when the journeys ran on it and passed, on the image the gate tested", () => {
    const decision = journeyGateDeployDecision({ gateResult: "success", gateKind: "passed", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.SHIP_TIP);
    expect(decision.ship).toBe(TIP);
    expect(decision.useGateImage).toBe(true);
    expect(decision.reason).toContain("passed");
  });

  it("refuses when the journeys ran on the tip and failed, and does not offer the older commit", () => {
    const decision = journeyGateDeployDecision({ gateResult: "failure", gateKind: "journeys-failed", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(decision.ship).toBeNull();
    expect(decision.reason).toContain("broken code");
  });

  // Owner decision (31 Dec 2026, restated): there is no fallback to an older qualified commit. What is live must be a
  // prefix of main, so a gate that could not run refuses the deploy and says the pipeline is broken - it does not ship
  // past itself. These three cases are the ones that would otherwise have shipped the target.
  it("refuses when the gate could not run, and says it was the pipeline rather than the code", () => {
    const decision = journeyGateDeployDecision({ gateResult: "failure", gateKind: "gate-could-not-run", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(decision.ship).toBeNull();
    expect(decision.kind).toBe("pipeline");
    expect(decision.reason).toContain("pipeline is broken, not the code");
  });

  it("refuses a gate that ran nothing rather than shipping the target past it", () => {
    const decision = journeyGateDeployDecision({ gateResult: "success", gateKind: "gate-ran-nothing", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(decision.ship).toBeNull();
    expect(decision.reason).toContain("started no journey");
  });

  it("refuses a cancelled gate with no verdict, and says nothing is known about the tip", () => {
    const decision = journeyGateDeployDecision({ gateResult: "cancelled", gateKind: "", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(decision.ship).toBeNull();
    expect(decision.reason).toContain("nothing is known");
  });

  it("ships the target with its own action when the target already is the tip, so a skipped gate is never read as a passed one", () => {
    const decision = journeyGateDeployDecision({ gateResult: "skipped", gateKind: "", tip: TIP, target: TIP });
    expect(decision.action).toBe(GATE_DECISION.SHIP_TARGET_TIP_IS_TARGET);
    expect(decision.action).not.toBe(GATE_DECISION.SHIP_TARGET);
    expect(decision.ship).toBe(TIP);
    expect(decision.useGateImage).toBe(false);
  });

  it("says in the summary that no gate run happened", async () => {
    const summary: string[] = [];
    await main({
      env: { GATE_RESULT: "skipped", GATE_KIND: "", TIP, TARGET: TIP, GITHUB_STEP_SUMMARY: "/sum" },
      append: (_file: string, text: string) => summary.push(text),
      out: () => {},
    });
    expect(summary.join("\n")).toContain("ship-target-because-tip-is-target");
    expect(summary.join("\n")).toContain("no gate run happened");
  });

  it("refuses rather than guessing when the resolver did not name both commits", () => {
    expect(journeyGateDeployDecision({ gateResult: "success", gateKind: "passed", tip: "", target: TARGET }).action).toBe(GATE_DECISION.REFUSE);
    expect(journeyGateDeployDecision({ gateResult: "success", gateKind: "passed", tip: TIP, target: "not-a-sha" }).action).toBe(GATE_DECISION.REFUSE);
  });
});

describe("the CLI the deploy job runs", () => {
  it("writes the ship sha to GITHUB_OUTPUT and refuses loudly on broken journeys", async () => {
    const outputs: string[] = [];
    const summary: string[] = [];
    const printed: string[] = [];
    const decision = await main({
      env: { GATE_RESULT: "failure", GATE_KIND: "journeys-failed", TIP, TARGET, GITHUB_OUTPUT: "/out", GITHUB_STEP_SUMMARY: "/sum" },
      append: (file: string, text: string) => (file === "/out" ? outputs : summary).push(text),
      out: (line: string) => printed.push(line),
    });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(outputs.join("\n")).toContain("action=refuse");
    expect(outputs.join("\n")).toContain("ship=\n");
    expect(summary.join("\n")).toContain("What this deploy ships: refuse");
    expect(summary.join("\n")).toContain("broken code, not a pipeline problem");
    expect(summary.join("\n")).toContain("ship: `nothing`");
    expect(printed.join("\n")).toContain('"action":"refuse"');
    expect(printed.join("\n")).toContain("broken code");
  });
});

// The summary is read by someone a month later who needs to know why the shipped sha is not the one the resolver named.
describe("the run summary explains why the tip shipped", () => {
  const run = async (gateKind: string, gateResult: string) => {
    const summary: string[] = [];
    await main({
      env: { GATE_RESULT: gateResult, GATE_KIND: gateKind, TIP, TARGET, GITHUB_STEP_SUMMARY: "/sum" },
      append: (_file: string, text: string) => summary.push(text),
      out: () => {},
    });
    return summary.join("\n");
  };

  it("says the tip differed from the target and that the gate is why the tip shipped", async () => {
    const text = await run("passed", "success");
    expect(text).toContain("tip and target differed: yes");
    expect(text).toContain("Without the gate it would have shipped the target");
    expect(text).toContain(TIP);
    expect(text).toContain(TARGET);
  });

  it("says a broken pipeline is why nothing shipped, and that it is not broken code", async () => {
    const text = await run("gate-could-not-run", "failure");
    expect(text).toContain("What this deploy ships: refuse");
    expect(text).toContain("broken pipeline, not broken code");
    expect(text).not.toContain("newest commit a run already qualified");
  });
});

// DEPLOY-journeys-gate-decision (owner, 31 Dec 2026): a cancelled gate must not deploy. This is the shape the whole row
// was opened for - a job that concludes neither success nor failure, and a `needs:` that lets the deploy through because
// it only ever checked for failure. The reasoning is three links and each one is pinned separately, so a reader sees
// which link broke rather than only that the chain did.
describe("a cancelled gate cannot reach production", () => {
  const workflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-api.yml"), "utf8");
  // A job block runs from its own `  name:` line to the next job's, which is the next line at two spaces that starts a
  // job key. Comment lines sit at two spaces too, so the boundary is a key, not any indented line.
  const block = (name: string): string => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][a-z0-9-]*:\\n|$)`).exec(workflow)?.[0] ?? "";

  it("refuses when the gate was cancelled and reported no verdict", () => {
    const decision = journeyGateDeployDecision({ gateResult: "cancelled", gateKind: "", tip: TIP, target: TARGET });
    expect(decision.action).toBe(GATE_DECISION.REFUSE);
    expect(decision.ship).toBeNull();
    expect(decision.reason).toContain("no verdict");
  });

  // REVERT-journeys-gate (owner, 31 Dec 2026): the gate is off the deploy path, so there is no decision job for a
  // cancelled gate to reach. These two keep the property by pinning the absence instead of the wiring: the deploy
  // path must not read a gate decision at all, and if anyone puts one back, the cancelled-gate clauses below have to
  // come back with it - a gate whose decision the deploy reads without `always()` and `result == 'success'` is the
  // silent pass these tests existed to prevent.
  it("has no gate decision on the deploy path, so no cancelled gate can reach production", () => {
    expect(block("deploy")).not.toContain("gate-decision");
    expect(block("deploy")).not.toContain("journey-gate");
  });

  it("keeps the cancelled-gate clauses out of the deploy while the gate is off the path", () => {
    // The two clauses that made a cancelled gate safe. Absent together is correct; present without both is not.
    const deploy = block("deploy");
    const hasResult = deploy.includes("needs.gate-decision.result == 'success'");
    const hasWeak = deploy.includes("needs.gate-decision.result != 'failure'");
    expect(hasWeak).toBe(false);
    expect(hasResult).toBe(false);
  });

  it("makes the refusal red rather than a green run with a skipped deploy", () => {
    // A skipped deploy that concludes success is the failure shape this row was opened for, so the decision job has to
    // fail. The exit code is the only thing that turns it red.
    const decisionScript = readFileSync(path.join(process.cwd(), "scripts", "journeyGateDeployDecision.mjs"), "utf8");
    expect(decisionScript).toContain("process.exitCode = decision.action === GATE_DECISION.REFUSE ? 1 : 0");
  });
});

// DEPLOY-journeys-gate-image (owner, 31 Dec 2026): the Dockerfile's last instruction is `COPY commit-sha.txt`, a file
// that is generated rather than committed. The deploy job has always written it; the gate's image job did not, and its
// first real run died on that COPY with a bare exit 1 and no wrangler error to read. This pins both jobs writing it, and
// pins the gate's to the sha it is testing rather than to the resolver's target.
describe("the image build has the file the Dockerfile copies", () => {
  const gateWorkflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-journeys.yml"), "utf8");
  const deployWorkflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-api.yml"), "utf8");

  it("writes commit-sha.txt before the gate builds the image", () => {
    // The anchors are the executed lines, not the prose: both the write and the build are described in comments above
    // their steps, and a plain indexOf finds the comment first - which is how a test can pass while checking nothing.
    const write = gateWorkflow.indexOf(`printf '%s\\n' "$SHA" > commit-sha.txt`);
    const build = gateWorkflow.indexOf("npx wrangler containers build");
    expect(write).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(-1);
    expect(write).toBeLessThan(build);
  });

  it("bakes the sha the gate is testing, not the resolver's target", () => {
    const start = gateWorkflow.indexOf("- name: Write the commit this image bakes");
    const step = gateWorkflow.slice(start, gateWorkflow.indexOf("npx wrangler containers build", start));
    expect(step).toContain("SHA: ${{ inputs.sha }}");
    expect(step).not.toContain("resolve-target");
  });

  it("still writes it in the deploy job, where the Dockerfile was first satisfied", () => {
    expect(deployWorkflow).toContain("> commit-sha.txt");
  });
});

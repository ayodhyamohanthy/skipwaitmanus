import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ancestryOf, classifyDrift, summaryLine } from "./deployDriftAfterShip.mjs";

const DEPLOYED = "a4a5d436d94819c7a0191064c00a68286cc5db62";
const NEWER = "d5a039c4bb4f7613eb7d08de6f3861f13d675863";
const OLDER = "922c9f57b871e6dae5a59dc2ab6874b64129dac2";
const OTHER = "982fd78e57e6bff778ee5aa364352bfad5ae50aa";

// DEPLOY-drift-in-the-deploy (31 Dec 2026): the run that shipped says whether production still serves it, and
// only a backwards or unrelated move counts as drift - main moving forward while the deploy ran is not.
describe("what the deploy run says about production after it ships", () => {
  it("is serving when production answers with the commit this run deployed", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: DEPLOYED, ancestry: "deployed-is-ancestor" });
    expect(verdict.state).toBe("serving");
    expect(verdict.drift).toBe(false);
  });

  it("is moved-forward, not drift, when production serves a commit that contains the deployed one", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: NEWER, ancestry: "deployed-is-ancestor" });
    expect(verdict.state).toBe("moved-forward");
    expect(verdict.drift).toBe(false);
  });

  it("is drift when production serves an ancestor of what this run deployed", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: OLDER, ancestry: "served-is-ancestor" });
    expect(verdict.state).toBe("moved-backwards");
    expect(verdict.drift).toBe(true);
    expect(verdict.message).toContain(OLDER);
  });

  it("is drift when production serves a commit unrelated to what this run deployed", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: OTHER, ancestry: "diverged" });
    expect(verdict.state).toBe("diverged");
    expect(verdict.drift).toBe(true);
  });

  it("does not claim drift from an unreadable production, and says so", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: null, ancestry: "unplaceable" });
    expect(verdict.state).toBe("unreadable");
    expect(verdict.drift).toBe(false);
    expect(verdict.message).toContain("cannot say");
  });

  it("does not claim drift when the checkout cannot place the served commit in history", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: OTHER, ancestry: "unplaceable" });
    expect(verdict.state).toBe("unplaceable");
    expect(verdict.drift).toBe(false);
  });

  it("names the state in the summary line so the run's own page carries the answer", () => {
    const verdict = classifyDrift({ deployed: DEPLOYED, served: OLDER, ancestry: "served-is-ancestor" });
    const line = summaryLine({ deployed: DEPLOYED, served: OLDER, verdict, url: "https://skipwait.me/api/health?cb=1" });
    expect(line).toContain(OLDER);
    expect(line).toContain(DEPLOYED);
    expect(line).toContain("moved-backwards");
    expect(line).toContain("cb=1");
  });
});

describe("how two commits sit in history", () => {
  it("calls the deployed commit an ancestor when git says so", () => {
    const ancestry = ancestryOf({ deployed: DEPLOYED, served: NEWER, isAncestor: (a, b) => a === DEPLOYED && b === NEWER });
    expect(ancestry).toBe("deployed-is-ancestor");
  });

  it("calls it a backwards move when the served commit is the ancestor", () => {
    const ancestry = ancestryOf({ deployed: DEPLOYED, served: OLDER, isAncestor: (a, b) => a === OLDER && b === DEPLOYED });
    expect(ancestry).toBe("served-is-ancestor");
  });

  it("calls it diverged when neither contains the other", () => {
    const ancestry = ancestryOf({ deployed: DEPLOYED, served: OTHER, isAncestor: () => false });
    expect(ancestry).toBe("diverged");
  });

  it("calls it unplaceable when git cannot resolve a commit, instead of guessing diverged", () => {
    const ancestry = ancestryOf({
      deployed: DEPLOYED,
      served: OTHER,
      isAncestor: () => {
        throw new Error("fatal: bad object");
      },
    });
    expect(ancestry).toBe("unplaceable");
  });
});

// The step has to compare against the commit this run deployed, not main's tip, or it reports drift every time
// main advances - which is most of the time. This pins the wiring, because the decision above is only as good as
// the sha it is handed.
describe("the deploy workflow runs the check against the commit it deployed", () => {
  const workflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-api.yml"), "utf8");
  const start = workflow.indexOf("- name: Say whether production still serves what this run deployed");
  const rest = workflow.slice(start);
  const nextStep = rest.indexOf("\n      - name:", 1);
  const block = nextStep === -1 ? rest : rest.slice(0, nextStep);
  // Comments explain what the step must not do; the check is about the code, so the prose is dropped first.
  const step = block
    .split("\n")
    .filter(line => !/^\s*#/.test(line))
    .join("\n");

  it("runs the check inside the job that shipped", () => {
    expect(start).toBeGreaterThan(-1);
    expect(step).toContain("node .deploy-drift/deployDriftAfterShip.mjs");
  });

  it("hands it the resolved target, never the tip", () => {
    expect(step).toContain("DEPLOYED_SHA: ${{ needs.resolve-target.outputs.target }}");
    expect(step).not.toContain("needs.resolve-target.outputs.tip");
  });

  it("never dispatches a deploy from the drift check", () => {
    expect(step).not.toContain("gh workflow run");
  });
});

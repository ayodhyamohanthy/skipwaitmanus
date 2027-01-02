// @vitest-environment node
// DRIFT-announce (owner, 31 Dec 2026): nothing detected the API half serving a commit it was not deployed to. This pins
// the three outcomes, and - more important than any of them - that the step cannot fail a deploy or force one. A
// detector that goes red on drift stops the deploy that would fix it; a detector that dispatches turns a watch into a
// writer.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DRIFT, driftVerdict, main, summaryFor } from "./deployDriftAnnounce.mjs";

const SERVED = "a".repeat(40);
const DEPLOYED = "b".repeat(40);

describe("what the served commit means next to the last deployed one", () => {
  it("says nothing is wrong when they are the same commit", () => {
    const verdict = driftVerdict({ served: SERVED, deployed: SERVED });
    expect(verdict.state).toBe(DRIFT.NONE);
    expect(verdict.direction).toBe("same");
    expect(verdict.reason).toContain("agree");
  });

  it("announces drift and calls it backwards when production serves an ancestor of the deployed commit", () => {
    // The 30 Dec case: the API half moved from f3933543c back to cd41af360, two first-parent commits backwards, while
    // readiness answered ready throughout.
    const verdict = driftVerdict({ served: SERVED, deployed: DEPLOYED, ancestry: "served-is-ancestor" });
    expect(verdict.state).toBe(DRIFT.DRIFT);
    expect(verdict.direction).toBe("behind");
    expect(verdict.reason).toContain("went backwards");
  });

  it("announces drift when production is ahead of the marker, and when the histories diverge", () => {
    expect(driftVerdict({ served: SERVED, deployed: DEPLOYED, ancestry: "served-is-descendant" }).direction).toBe("ahead");
    expect(driftVerdict({ served: SERVED, deployed: DEPLOYED, ancestry: "diverged" }).direction).toBe("diverged");
  });

  it("still announces drift when git could not place one commit against the other", () => {
    const verdict = driftVerdict({ served: SERVED, deployed: DEPLOYED, ancestry: "" });
    expect(verdict.state).toBe(DRIFT.DRIFT);
    expect(verdict.direction).toBe("unknown");
    expect(verdict.reason).toContain("could not place");
  });

  it("says it could not check rather than claiming drift when a sha is unreadable", () => {
    expect(driftVerdict({ served: "", deployed: DEPLOYED }).state).toBe(DRIFT.UNKNOWN);
    expect(driftVerdict({ served: SERVED, deployed: "" }).state).toBe(DRIFT.UNKNOWN);
    // A short or malformed sha is unreadable, not agreement and not drift.
    expect(driftVerdict({ served: "abc123", deployed: "abc123" }).state).toBe(DRIFT.UNKNOWN);
  });
});

describe("the summary a person reads afterwards", () => {
  it("names the drift, both commits and the direction", () => {
    const text = summaryFor(driftVerdict({ served: SERVED, deployed: DEPLOYED, ancestry: "served-is-ancestor" }));
    expect(text).toContain("Live API drift: production does not serve the commit this pipeline deployed");
    expect(text).toContain(SERVED);
    expect(text).toContain(DEPLOYED);
    expect(text).toContain("direction: behind");
  });

  it("keeps the two facts that stop it being read as coverage", () => {
    const text = summaryFor(driftVerdict({ served: SERVED, deployed: SERVED }));
    expect(text).toContain("does not deploy and it cannot fail a deploy");
    expect(text).toContain("drift-watch.yml");
    expect(text).toContain("twice in fourteen hours");
  });
});

describe("the step the deploy job runs", () => {
  const run = async (readers: Record<string, unknown> = {}) => {
    const warnings: string[] = [];
    const summary: string[] = [];
    const verdict = await main({
      env: { GITHUB_STEP_SUMMARY: "/sum", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "1" },
      readServed: readers.readServed ?? (async () => SERVED),
      readDeployed: readers.readDeployed ?? (async () => DEPLOYED),
      readAncestry: readers.readAncestry ?? (async () => "served-is-ancestor"),
      append: (file: string, text: string) => summary.push(text),
      warn: (line: string) => warnings.push(line),
      log: () => {},
    });
    return { verdict, warnings, summary: summary.join("\n") };
  };

  it("warns and writes the summary on drift, and never errors", async () => {
    const { verdict, warnings, summary } = await run();
    expect(verdict.state).toBe(DRIFT.DRIFT);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("::warning title=Live API drift::");
    expect(warnings[0]).not.toContain("::error");
    expect(summary).toContain("Live API drift");
  });

  it("warns rather than erroring when it cannot read production", async () => {
    const { verdict, warnings, summary } = await run({
      readServed: async () => {
        throw new Error("/api/health answered HTTP 503");
      },
    });
    expect(verdict.state).toBe(DRIFT.UNKNOWN);
    expect(warnings[0]).toContain("could not be checked");
    expect(warnings[0]).not.toContain("::error");
    expect(summary).toContain("could not be checked");
  });

  it("does not reject when the tag is missing, so the deploy that is running is not failed by the check", async () => {
    const { verdict } = await run({
      readDeployed: async () => {
        throw new Error("no such tag");
      },
    });
    expect(verdict.state).toBe(DRIFT.UNKNOWN);
  });

  it("says nothing alarming when production serves what was deployed", async () => {
    const { verdict, warnings, summary } = await run({
      readServed: async () => SERVED,
      readDeployed: async () => SERVED,
      readAncestry: async () => "",
    });
    expect(verdict.state).toBe(DRIFT.NONE);
    expect(warnings).toEqual([]);
    expect(summary).toContain("No API drift");
  });
});

// The step has to sit after the marker is moved, or it compares production against the *previous* deploy's commit and
// announces drift on every single deploy.
describe("where the step sits in deploy-api.yml", () => {
  const workflow = readFileSync(path.join(process.cwd(), ".github", "workflows", "deploy-api.yml"), "utf8");

  it("runs after the api-runtime marker is updated", () => {
    const marker = workflow.indexOf("name: Update deployed runtime marker");
    const drift = workflow.indexOf("name: Announce drift between the served API and the last commit this pipeline deployed");
    expect(marker).toBeGreaterThan(-1);
    expect(drift).toBeGreaterThan(-1);
    expect(drift).toBeGreaterThan(marker);
  });

  it("cannot fail the deploy and cannot force one", () => {
    const start = workflow.indexOf("name: Announce drift between the served API and the last commit this pipeline deployed");
    // The step ends at the next step, or at the blank line before the next step's own comment block - which is where
    // the reconcile's `gh workflow run` lives, two steps later. A fixed character window either ran past the step (and
    // failed this test for the wrong reason) or was short enough to pass while checking almost nothing.
    const boundaries = [workflow.indexOf("\n      - name:", start), workflow.indexOf("\n\n      #", start)].filter(i => i > start);
    const step = workflow.slice(start, boundaries.length ? Math.min(...boundaries) : undefined);
    expect(step).toContain("continue-on-error: true");
    expect(step).not.toContain("exit 1");
    expect(step).not.toContain("gh workflow run");
    expect(step).not.toContain("deploy-cloudflare");
  });
});

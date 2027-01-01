// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEPENDABOT_LABEL, JOURNEY_JOB, NEEDS_JOURNEY_LABEL, dependabotMergeDecision, main } from "./dependabotMergeGate.mjs";

const TIP = "a".repeat(40);
const MERGE = "c".repeat(40);
const HEAD = "d".repeat(40);
const REQUIRED = ["typecheck", "unit + component + route tests", "production build"];
const green = (names = REQUIRED) => names.map(name => ({ name, status: "completed", conclusion: "success" }));
const pull = (extra = {}) => ({
  state: "open", merged: false, head: { sha: HEAD }, merge_commit_sha: MERGE, base: { sha: TIP },
  user: { login: "dependabot[bot]" }, labels: [{ name: DEPENDABOT_LABEL }], ...extra,
});
const suite = green().map(check => ({ name: check.name }));

describe("dependabotMergeDecision", () => {
  it("merges only when the tree is tested, and says so", () => {
    const decision = dependabotMergeDecision({ pull: pull(), tip: TIP, checks: green(), suiteChecks: suite });
    expect(decision.act).toBe(true);
    expect(decision.verdict).toBe("tested");
    expect(decision.head).toBe(HEAD);
  });

  it("does nothing for a pull request that is already merged or closed, before anything else", () => {
    for (const extra of [{ merged: true }, { state: "closed" }]) {
      const decision = dependabotMergeDecision({ pull: pull(extra), tip: TIP, checks: green(), suiteChecks: suite });
      expect(decision.act).toBe(false);
      expect(decision.reason).toBe("not an open pull request");
    }
  });

  it("does nothing for a pull request that is not Dependabot's or is not labelled", () => {
    expect(dependabotMergeDecision({ pull: pull({ user: { login: "someone" } }), tip: TIP, checks: green(), suiteChecks: suite }).reason).toBe("not a Dependabot pull request");
    expect(dependabotMergeDecision({ pull: pull({ labels: [] }), tip: TIP, checks: green(), suiteChecks: suite }).reason).toBe(`no ${DEPENDABOT_LABEL} label`);
  });

  it("does nothing for a completed suite that carries none of the required jobs", () => {
    const decision = dependabotMergeDecision({ pull: pull(), tip: TIP, checks: green(), suiteChecks: [{ name: "CodeQL" }] });
    expect(decision.act).toBe(false);
    expect(decision.reason).toBe("this suite carries none of the required jobs");
  });


  // DEPENDABOT-group-journey (owner, 1 Jan 2027): a group carrying a runtime dependency requires the journeys on the
  // merge tree, because the group merges as one change. Without the label nothing changes.
  it("requires the journeys when the group carries a runtime dependency", () => {
    const labelled = pull({ labels: [{ name: DEPENDABOT_LABEL }, { name: NEEDS_JOURNEY_LABEL }] });
    const withoutJourneys = dependabotMergeDecision({ pull: labelled, tip: TIP, checks: green(), suiteChecks: suite });
    expect(withoutJourneys.act).toBe(false);
    expect(withoutJourneys.verdict).toBe("untested");
    expect(String(withoutJourneys.reason)).toContain(JOURNEY_JOB);

    const withJourneys = dependabotMergeDecision({ pull: labelled, tip: TIP, checks: green([...REQUIRED, JOURNEY_JOB]), suiteChecks: suite });
    expect(withJourneys.act).toBe(true);
    expect(withJourneys.verdict).toBe("tested");
  });

  it("keeps a devDependency group on the same required set it has today", () => {
    const decision = dependabotMergeDecision({ pull: pull(), tip: TIP, checks: green(), suiteChecks: suite });
    expect(decision.act).toBe(true);
  });

  it("does nothing when the base moved, even if the merge tree looks green", () => {
    const decision = dependabotMergeDecision({ pull: pull({ base: { sha: "b".repeat(40) } }), tip: TIP, checks: green(), suiteChecks: suite });
    expect(decision.act).toBe(false);
    expect(decision.verdict).toBe("stale");
  });
});

describe("main: the CLI the workflow runs", () => {
  const repo = "o/r";
  const reads = { pull: pull(), tip: { sha: TIP }, checks: { check_runs: green() }, suite: { check_runs: suite } };
  const read = async path => {
    if (path.includes("/pulls/")) return reads.pull;
    if (path.includes("/commits/main")) return reads.tip;
    if (path.includes("/check-suites/")) return reads.suite;
    if (path.includes("/check-runs")) return reads.checks;
    throw new Error(`unexpected read ${path}`);
  };
  const run = async (argv, reader = read) => {
    const lines = [];
    const result = await main({ argv, env: { GITHUB_REPOSITORY: repo }, read: reader, out: line => lines.push(line) });
    return { result, lines };
  };

  it("writes act, verdict, head and reason for a tested tree", async () => {
    const { result, lines } = await run(["7373", "suite:55"]);
    expect(result.act).toBe(true);
    expect(lines).toContain("act=true");
    expect(lines).toContain("verdict=tested");
    expect(lines).toContain(`head=${HEAD}`);
  });

  it("stops at the pull read for a merged pull request, with no further reads", async () => {
    const asked = [];
    const merged = async path => { asked.push(path); return { ...reads.pull, merged: true }; };
    const { result } = await run(["7373", "suite:55"], merged);
    expect(result.act).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it("refuses to act without a pull request number or a repository", async () => {
    const result = await main({ argv: [], env: {}, read, out: () => {} });
    expect(result.act).toBe(false);
    expect(result.reason).toContain("no pull request");
  });
});

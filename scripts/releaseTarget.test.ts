// @vitest-environment node
// RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the deploy target is the newest commit on main whose
// own tree actually executed and passed the journeys. A docs-only or scripts-only merge is green with the "Journeys"
// step skipped, so it is not a target: production rides on the last tree a journey really ran on, and the deploy
// output says which commits it stepped over and why.
import { describe, expect, it } from "vitest";
import { TARGET_CAP, journeyTestedMainTarget, targetLines } from "./releaseTarget.mjs";

const DEPLOYED = "a".repeat(40);
const TIP = "b".repeat(40);
const ANCESTOR = "c".repeat(40);
const OLDER = "d".repeat(40);
const TIP_HEAD = "e".repeat(40);
const ANCESTOR_HEAD = "f".repeat(40);
const OLDER_HEAD = "1".repeat(40);
const DEPLOYED_HEAD = "2".repeat(40);

type Run = { id: number; path: string; event: string; head_branch: string; head_sha: string; status: string; conclusion: string | null; run_attempt: number };
type Job = { name: string; status: string; conclusion: string | null; head_sha: string; steps?: { name: string; status: string; conclusion: string | null }[] };

const mainRun = (id: number, head_sha: string): Run => ({ id, path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha, status: "completed", conclusion: "success", run_attempt: 1 });
const prRun = (id: number, head_sha: string): Run => ({ ...mainRun(id, head_sha), event: "pull_request", head_branch: "feat/x" });
// The journey lane as CI reports it: four shards, each with a "Journeys" step. `skipped` is the docs-only and
// non-UI path the classifier sends a merge down, and it is the shape that is not evidence.
const journeyJobs = (head: string, step: { conclusion: string | null } = { conclusion: "success" }): Job[] =>
  [1, 2, 3, 4].map(n => ({ name: `e2e journeys (shard ${n}/4)`, status: "completed", conclusion: "success", head_sha: head, steps: [{ name: "Journeys", status: "completed", ...step }] }));

function fake({ green, parents = {}, prRuns = {}, jobs = {}, files = {} }: {
  green: Run[]; parents?: Record<string, string[]>; prRuns?: Record<string, Run[]>; jobs?: Record<number, Job[]>; files?: Record<string, string[]>;
}) {
  return {
    async greenMainRuns(limit: number) { return green.slice(0, limit); },
    async commitParents(sha: string) { return parents[sha] ?? [DEPLOYED]; },
    async ciRunsOf(sha: string) { return prRuns[sha] ?? []; },
    async ciJobs(id: number) { return jobs[id] ?? []; },
    async compareFiles(base: string, head: string) { return files[`${base}...${head}`] ?? ["scripts/releaseTarget.mjs"]; },
  };
}

const descendant = (a: string, b: string) => a === b || b !== DEPLOYED; // everything in these tests descends from DEPLOYED

describe("the deploy target has journey evidence", () => {
  it("skips a scripts-only tip in favour of the newest journey-tested ancestor, and says why", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR), mainRun(10, DEPLOYED)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [DEPLOYED, ANCESTOR_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD, { conclusion: "skipped" }), 21: journeyJobs(ANCESTOR_HEAD) },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(ANCESTOR);
    expect(got.gap).toHaveLength(1);
    expect(got.gap[0].sha).toBe(TIP);
    expect(got.gap[0].why).toContain("did not execute the journeys");
  });

  it("skips a documentation-only tip the same way, and names the docs-only path", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [DEPLOYED, ANCESTOR_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD, { conclusion: "skipped" }), 21: journeyJobs(ANCESTOR_HEAD) },
      files: { [`${ANCESTOR}...${TIP}`]: ["docs/plans/rows/1623-x.json", "docs/plans/REFER-x.md"] },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(ANCESTOR);
    expect(got.gap[0].why).toContain("documentation only");
  });

  it("chooses a tip that has journey evidence over every ancestor", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD) },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(TIP);
    expect(got.gap).toEqual([]);
  });

  it("never selects a commit production does not descend from, and reports it as a downgrade", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [DEPLOYED, ANCESTOR_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD), 21: journeyJobs(ANCESTOR_HEAD) },
    });
    // TIP has journey evidence, but production does not descend from it: it must not be chosen.
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: (a, b) => a === b || b === ANCESTOR });
    expect(got.target).toBe(ANCESTOR);
    expect(got.gap[0].why).toContain("would go backwards");
  });

  it("answers nothing owed when the deployed commit is itself the newest qualifying one", async () => {
    const gh = fake({ green: [mainRun(30, DEPLOYED), mainRun(20, OLDER)] });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(DEPLOYED);
    expect(got.nothingOwed).toBe(true);
  });

  it("refuses inside the cap rather than reaching further back", async () => {
    const green = Array.from({ length: TARGET_CAP }, (_, i) => mainRun(100 - i, i === 0 ? TIP : `${String(i).padStart(40, "0")}`));
    const gh = fake({
      green,
      parents: Object.fromEntries(green.map((r, i) => [r.head_sha, [i + 1 < green.length ? green[i + 1].head_sha : DEPLOYED, TIP_HEAD]])),
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD, { conclusion: "skipped" }) },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: () => true });
    expect(got.target).toBeNull();
    expect(got.refused).toContain(String(TARGET_CAP));
    expect(got.gap).toHaveLength(TARGET_CAP);
  });
});

describe("the resolver's stdout is the sha and nothing else", () => {
  // deploy-api.yml does `target=$(node scripts/releaseTarget.mjs ...)`, so anything else on stdout becomes part of the
  // target string. Run 52152130587 refused a sha it could not parse for exactly that reason.
  it("prints a bare target on stdout and sends the gap line to stderr", () => {
    const lines = targetLines({ target: ANCESTOR, gap: [{ sha: TIP, why: "documentation only, so no journey ran on it" }] });
    expect(lines.stdout).toBe(ANCESTOR);
    expect(lines.stdout).toMatch(/^[0-9a-f]{40}$/);
    expect(lines.stderr).toHaveLength(1);
    expect(lines.stderr[0]).toContain("deploy gap:");
    expect(lines.stderr[0]).toContain(TIP.slice(0, 9));
    expect(lines.summary).toContain(ANCESTOR);
    expect(lines.summary).toContain("deploy gap:");
  });

  it("sends nothing to stderr when nothing was skipped", () => {
    expect(targetLines({ target: ANCESTOR, gap: [] }).stderr).toEqual([]);
    expect(targetLines({ target: ANCESTOR, gap: [] }).summary).not.toContain("deploy gap:");
  });
});

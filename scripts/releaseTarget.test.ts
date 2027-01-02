// @vitest-environment node
// RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the deploy target is the newest commit on main whose
// own tree actually executed and passed the journeys. A docs-only or scripts-only merge is green with the "Journeys"
// step skipped, so it is not a target: production rides on the last tree a journey really ran on, and the deploy
// output says which commits it stepped over and why.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TARGET_CAP, journeyTestedMainTarget, requestedHeadVerdict, targetLines } from "./releaseTarget.mjs";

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

function fake({ green, parents = {}, prRuns = {}, jobs = {}, files = {}, mergeBaseOf = {}, recentRuns = [], prRunList = [], trees = {} }: {
  green: Run[]; parents?: Record<string, string[]>; prRuns?: Record<string, Run[]>; jobs?: Record<number, Job[]>; files?: Record<string, string[]>; mergeBaseOf?: Record<string, string>; recentRuns?: Run[]; prRunList?: Run[]; trees?: Record<string, string>;
}) {
  return {
    async greenMainRuns(limit: number) { return green.slice(0, limit); },
    // Main's newest runs whatever their conclusion, and the green pull-request runs the same-tree search reads.
    async recentMainRuns(limit: number) { return recentRuns.slice(0, limit); },
    async prRuns(limit: number) { return prRunList.slice(0, limit); },
    async commitTree(sha: string) { return trees[sha] ?? `tree-${sha}`; },
    async commitParents(sha: string) { return parents[sha] ?? [DEPLOYED]; },
    async ciRunsOf(sha: string) { return prRuns[sha] ?? []; },
    async ciJobs(id: number) { return jobs[id] ?? []; },
    async compareFiles(base: string, head: string) { return files[`${base}...${head}`] ?? ["scripts/releaseTarget.mjs"]; },
    // The gate's journey evidence walks from the merge's first parent back to the pull request's merge base, so the
    // resolver needs the same two reads the gate makes. `mergeBaseOf` names where each merge's branch forked.
    async mergeBase(_first: string, head: string) { return mergeBaseOf[head] ?? DEPLOYED; },
  };
}

const descendant = (a: string, b: string) => a === b || b !== DEPLOYED; // everything in these tests descends from DEPLOYED

// RELEASE-evidence-one-function (owner, 31 Dec 2026): a squash commit has one parent, so no pull request can be
// named by parentage - and the resolver used to refuse it for that reason alone, which made every squash merge on
// main unreachable. On 30-31 Dec 2026 that refusal is what froze production: "no commit among main's newest 25 has
// journey evidence", with all 25 examined. The question is the tree, and this is the case that proves it is asked.
describe("a single-parent commit is judged by its tree, not by its parentage", () => {
  const required = (head: string): Job[] => [
    { name: "typecheck", status: "completed", conclusion: "success", head_sha: head },
    { name: "unit + component + route tests", status: "completed", conclusion: "success", head_sha: head },
    { name: "production build", status: "completed", conclusion: "success", head_sha: head },
  ];

  it("selects a squash commit whose bytes a green pull-request run tested", async () => {
    const gh = fake({
      green: [mainRun(30, TIP)],
      // One parent: this is a squash merge, and its own push run carries no journey lane at all.
      parents: { [TIP]: [ANCESTOR] },
      trees: { [TIP]: "tree-squash", [TIP_HEAD]: "tree-squash" },
      prRunList: [prRun(31, TIP_HEAD)],
      jobs: { 31: [...journeyJobs(TIP_HEAD), ...required(TIP_HEAD)] },
      recentRuns: [mainRun(30, TIP)],
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(TIP);
    expect(got.gap).toEqual([]);
  });

  it("still refuses a squash commit no run of that tree tested, and says which bytes were never tested", async () => {
    const gh = fake({
      green: [mainRun(30, TIP)],
      parents: { [TIP]: [ANCESTOR] },
      trees: { [TIP]: "tree-squash", [TIP_HEAD]: "tree-other" },
      prRunList: [prRun(31, TIP_HEAD)],
      jobs: { 31: [...journeyJobs(TIP_HEAD), ...required(TIP_HEAD)] },
      recentRuns: [mainRun(30, TIP)],
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBeNull();
    expect(got.gap[0].why).toContain("never tested");
  });
});

describe("the walk stops inside its own budget", () => {
  it("names the candidates it never reached instead of being killed", async () => {
    const gh = fake({ green: [mainRun(30, TIP), mainRun(20, ANCESTOR), mainRun(10, DEPLOYED)], recentRuns: [mainRun(30, TIP), mainRun(20, ANCESTOR)] });
    let clock = 0;
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant, budgetMs: 1_000, now: () => (clock += 600) });
    expect(got.target).toBeNull();
    expect(got.budgetExhausted).toBe(true);
    expect(got.refused).toMatch(/stopped at its 1s budget after 1 of 3 candidates/);
    expect(got.refused).toContain(ANCESTOR.slice(0, 9));
    expect(got.gap.some(g => /not reached: the walk stopped at its 1s budget/.test(g.why))).toBe(true);
  });
});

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
      // The intervening commit's own green push run: the gate requires it, so the fixture has to carry it, or the
      // test would be asking the resolver to accept a merge the gate would refuse.
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR]: [mainRun(20, ANCESTOR)] },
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

// RELEASE-target-gate-agreement (28 Dec 2026): the resolver selected 6c7e4dba1 on the pull-request journeys of its
// second parent, and the gate then refused that same commit because a main commit landed between the pull request's
// merge base and the merge had a red CI run (e42b3b3a0, run 52161912262). The thing that chooses a target and the
// thing that judges it must read one rule: a merge whose intervening main commit is red is not a target.
describe("the resolver selects only what the gate will accept", () => {
  it("steps over a merge whose intervening main commit has a red CI run", async () => {
    const RED = "9".repeat(40);
    const MERGE = "8".repeat(40);
    const HEAD = "7".repeat(40);
    const gh = fake({
      green: [mainRun(30, MERGE), mainRun(20, OLDER)],
      parents: { [MERGE]: [RED, HEAD], [RED]: [DEPLOYED], [OLDER]: [DEPLOYED, OLDER_HEAD] },
      prRuns: { [HEAD]: [prRun(40, HEAD)], [OLDER_HEAD]: [prRun(41, OLDER_HEAD)] },
      jobs: { 40: journeyJobs(HEAD), 41: journeyJobs(OLDER_HEAD) },
      mergeBaseOf: { [HEAD]: DEPLOYED, [OLDER_HEAD]: DEPLOYED },
      // The intervening commit's own CI run is red: the gate refuses the merge, so the resolver must too.
      files: {},
    });
    const withRed: typeof gh = Object.assign(Object.create(Object.getPrototypeOf(gh)), gh, {
      async ciRunsOf(sha: string) { return sha === RED ? [{ ...mainRun(99, RED), conclusion: "failure" }] : gh.ciRunsOf(sha); },
    });
    const result = await journeyTestedMainTarget({ gh: withRed, deployed: DEPLOYED, isAncestor: descendant });
    expect(result.target).not.toBe(MERGE);
    expect(result.gap.some((entry: { sha: string; why: string }) => entry.sha === MERGE && /unproven|concluded failure/.test(entry.why))).toBe(true);
  });
});

// QUEUE-pr-same-tree-target (28 Dec 2026): the newest merge commit usually has no completed run of its own, so the
// resolver shipped a target ten first-parent merges old. Its tree is the tree the pull request's merge ref tested, so
// a green pull-request run of that identical tree qualifies it - but only when the run executed the journeys.
describe("a commit whose own CI has not concluded may borrow an identical tree", () => {
  const REQUIRED = ["typecheck", "unit + component + route tests", "production build"];
  const requiredJobs = (head: string): Job[] => REQUIRED.map(name => ({ name, status: "completed", conclusion: "success", head_sha: head }));
  const inFlight = (id: number, head_sha: string): Run => ({ ...mainRun(id, head_sha), status: "in_progress", conclusion: null });
  const borrowFake = (journeyStep: { conclusion: string | null }, tipTree = "same-tree") => fake({
    green: [],
    recentRuns: [inFlight(50, TIP)],
    prRunList: [prRun(40, TIP_HEAD)],
    trees: { [TIP]: tipTree, [TIP_HEAD]: "same-tree" },
    jobs: { 40: [...requiredJobs(TIP_HEAD), ...journeyJobs(TIP_HEAD, journeyStep)] },
  });

  it("selects the newest commit when a pull-request run of its tree executed the journeys", async () => {
    const result = await journeyTestedMainTarget({ gh: borrowFake({ conclusion: "success" }), deployed: DEPLOYED, isAncestor: descendant });
    expect(result.target).toBe(TIP);
    expect(result.sameTree).toBe(true);
    expect(result.run).toContain("40");
  });

  it("refuses a pull-request run whose journeys were skipped, and one of a different tree", async () => {
    const skipped = await journeyTestedMainTarget({ gh: borrowFake({ conclusion: "skipped" }), deployed: DEPLOYED, isAncestor: descendant });
    expect(skipped.target).toBeNull();
    expect(skipped.gap[0].why).toMatch(/never tested|journeys/);
    const otherTree = await journeyTestedMainTarget({ gh: borrowFake({ conclusion: "success" }, "a-different-tree"), deployed: DEPLOYED, isAncestor: descendant });
    // A different tree is refused for TIP; the walk still refuses overall because nothing else qualifies.
    expect(otherTree.target).toBeNull();
  });

  it("never borrows for a commit whose own CI concluded red", async () => {
    const gh = {
      ...borrowFake({ conclusion: "success" }),
      async ciRunsOf(sha: string) { return sha === TIP ? [{ ...mainRun(51, TIP), conclusion: "failure" }] : []; },
    };
    const result = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(result.target).toBeNull();
    expect(result.gap[0].why).toMatch(/concluded without success/);
  });
});

describe("main's head is read first, and the walk stays as the fallback", () => {
  const counted = (gh: Record<string, unknown>, counter: { calls: number }) => new Proxy(gh, {
    get(target, property) {
      const value = (target as Record<string, unknown>)[property as string];
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => { counter.calls += 1; return (value as (...a: unknown[]) => unknown).apply(target, args); };
    },
  });

  it("takes the head on fewer reads than the walk needs for the same answer", async () => {
    const fixture = {
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR]: [mainRun(20, ANCESTOR)] },
      jobs: { 31: journeyJobs(TIP_HEAD) },
    };
    const headFirst = { calls: 0 };
    const viaHead = await journeyTestedMainTarget({ gh: counted(fake({ ...fixture, recentRuns: [mainRun(30, TIP)] }), headFirst), deployed: DEPLOYED, isAncestor: descendant });
    expect(viaHead.target).toBe(TIP);
    // The saving is in the size of the list, not in the number of calls: the fake returns whatever limit it is asked
    // for, so it cannot model paging. What it can prove is that the head is decided in a handful of calls and without
    // the walk's 25-candidate list being built at all.
    expect(headFirst.calls).toBeLessThanOrEqual(14);
  });

  it("falls back to the walk when the head's own run concluded red, rather than deploying nothing", async () => {
    const gh = fake({
      green: [mainRun(20, ANCESTOR)],
      recentRuns: [{ ...mainRun(30, TIP), conclusion: "failure" }, mainRun(20, ANCESTOR)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [DEPLOYED, ANCESTOR_HEAD] },
      prRuns: { [TIP]: [{ ...mainRun(30, TIP), conclusion: "failure" }], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 21: journeyJobs(ANCESTOR_HEAD) },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(ANCESTOR);
    expect(got.gap.some(g => g.sha === TIP && /concluded without success/.test(g.why))).toBe(true);
  });

  it("says how many reads the walk spent when it runs out of budget", async () => {
    const gh = fake({ green: [mainRun(30, TIP), mainRun(20, ANCESTOR), mainRun(10, DEPLOYED)], recentRuns: [mainRun(30, TIP), mainRun(20, ANCESTOR)] });
    let clock = 0;
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant, budgetMs: 1_000, now: () => (clock += 600) });
    expect(got.refused).toMatch(/and \d+ GitHub reads/);
  });
});

// RELEASE-walk-reads-once (29 Dec 2026): the walk re-reads the same commits for candidate after candidate. On 28 Dec
// that cost 223 reads for 11 candidates and the walk spent its 90s budget 16 candidates short of the fix production
// was waiting for. These pin the sharing, not the timing: the same commit is read once inside one walk.
describe("a walk reads each object once", () => {
  it("reads a candidate that also appears in the previous candidate's chain only once", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR), mainRun(10, OLDER)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [OLDER, ANCESTOR_HEAD], [OLDER]: [DEPLOYED, DEPLOYED_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD), 21: journeyJobs(ANCESTOR_HEAD) },
      mergeBaseOf: { [TIP_HEAD]: OLDER },
    });
    const parentReads: string[] = [];
    const counting = new Proxy(gh, {
      get(target, property) {
        const value = (target as Record<string, unknown>)[property as string];
        if (property !== "commitParents") return value;
        return (sha: string) => { parentReads.push(sha); return (value as (s: string) => unknown)(sha); };
      },
    }) as unknown as Parameters<typeof journeyTestedMainTarget>[0]["gh"];
    const got = await journeyTestedMainTarget({ gh: counting, deployed: DEPLOYED, isAncestor: descendant });
    // The tip is stepped over for the gate's own reason, and its first parent is the next candidate: one read of it.
    expect(got.target).toBeNull();
    expect(parentReads.filter(sha => sha === ANCESTOR)).toHaveLength(1);
  });
});

// RELEASE-walk-reads-once (29 Dec 2026): the walk re-reads the same commits for candidate after candidate. On 28 Dec
// that cost 223 reads for 11 candidates and the walk spent its 90s budget 16 candidates short of the fix production
// was waiting for. These pin the sharing, not the timing: the same commit is read once inside one walk.
describe("a walk reads each object once", () => {
  it("reads a candidate that also appears in the previous candidate's chain only once", async () => {
    const gh = fake({
      green: [mainRun(30, TIP), mainRun(20, ANCESTOR), mainRun(10, OLDER)],
      parents: { [TIP]: [ANCESTOR, TIP_HEAD], [ANCESTOR]: [OLDER, ANCESTOR_HEAD], [OLDER]: [DEPLOYED, DEPLOYED_HEAD] },
      prRuns: { [TIP_HEAD]: [prRun(31, TIP_HEAD)], [ANCESTOR_HEAD]: [prRun(21, ANCESTOR_HEAD)] },
      jobs: { 31: journeyJobs(TIP_HEAD), 21: journeyJobs(ANCESTOR_HEAD) },
      mergeBaseOf: { [TIP_HEAD]: OLDER },
    });
    const parentReads: string[] = [];
    const counting = new Proxy(gh, {
      get(target, property) {
        const value = (target as Record<string, unknown>)[property as string];
        if (property !== "commitParents") return value;
        return (sha: string) => { parentReads.push(sha); return (value as (s: string) => unknown)(sha); };
      },
    }) as unknown as Parameters<typeof journeyTestedMainTarget>[0]["gh"];
    const got = await journeyTestedMainTarget({ gh: counting, deployed: DEPLOYED, isAncestor: descendant });
    // The tip is stepped over for the gate's own reason, and its first parent is the next candidate: one read of it.
    expect(got.target).toBeNull();
    expect(parentReads.filter(sha => sha === ANCESTOR)).toHaveLength(1);
  });
});

// MERGE-QUEUE-evidence (29 Dec 2026): the queue tests the merged tree and then advances main to that commit, so a
// merge_group run of the commit itself is evidence about its own bytes. Without this the resolver would refuse every
// queue merge - the pull request's tree differs by whatever entered the queue ahead of it - and enabling the queue
// would freeze production instead of fixing it.
describe("a merge-queue run is evidence about the commit it tested", () => {
  const queued = (id: number, head: string): Run => ({ ...mainRun(id, head), event: "merge_group", head_branch: "gh-readonly-queue/main/pr-6711-abc" });

  it("takes the tip when its own merge_group run executed the journeys", async () => {
    const gh = fake({
      green: [],
      // The tip is a candidate through its push run; its evidence is the merge_group run of the same commit.
      recentRuns: [mainRun(42, TIP)],
      prRuns: { [TIP]: [queued(40, TIP)] },
      jobs: { 40: journeyJobs(TIP) },
      parents: { [TIP]: [ANCESTOR, TIP_HEAD] },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(TIP);
    expect(got.run).toContain("CI run 40");
  });

  it("refuses the same run when the journey lane was skipped", async () => {
    const gh = fake({
      green: [],
      recentRuns: [mainRun(43, TIP)],
      prRuns: { [TIP]: [queued(41, TIP)] },
      jobs: { 41: journeyJobs(TIP, { conclusion: "skipped" }) },
      parents: { [TIP]: [ANCESTOR, TIP_HEAD] },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBeNull();
  });
});

// PROCESS-ci-main-queue (31 Dec 2026): ci.yml serialises main pushes in one concurrency group, so the main push
// run that completes is the evidence about its own tree (main always runs the full suite and the journeys in one
// shard) and pushes queued behind it are superseded. The resolver must read that own run as evidence instead of
// walking back to a pull-request run, and must still reach the newest completed green run when more superseded
// pushes than the cap sit above it.
describe("a main push run is evidence about its own tree, and superseded pushes are stepped over", () => {
  const REQUIRED = ["typecheck", "unit + component + route tests", "production build"];
  const pushJobs = (head: string): Job[] => [
    ...REQUIRED.map(name => ({ name, status: "completed", conclusion: "success", head_sha: head })),
    { name: "e2e journeys (shard 1/1)", status: "completed", conclusion: "success", head_sha: head, steps: [{ name: "Journeys", status: "completed", conclusion: "success" }] },
  ];

  it("selects a main tip whose own push run executed the journeys in one shard", async () => {
    const gh = fake({
      green: [mainRun(60, TIP)],
      recentRuns: [mainRun(60, TIP)],
      prRuns: { [TIP]: [mainRun(60, TIP)] },
      jobs: { 60: pushJobs(TIP) },
      parents: { [TIP]: [ANCESTOR, TIP_HEAD] },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(TIP);
    expect(got.gap).toEqual([]);
  });

  it("finds the newest completed green main run behind more no-verdict pushes than the cap, and names them as stepped over", async () => {
    const GREEN = "3".repeat(40);
    const superseded = Array.from({ length: TARGET_CAP + 5 }, (_, i) => {
      const sha = (i + 10).toString(16).padStart(40, "0");
      return { sha, run: { ...mainRun(200 + i, sha), status: "completed", conclusion: "cancelled" } };
    }).reverse();
    const gh = fake({
      green: [mainRun(100, GREEN)],
      recentRuns: superseded.map(s => s.run),
      prRuns: { [GREEN]: [mainRun(100, GREEN)], ...Object.fromEntries(superseded.map(s => [s.sha, [s.run]])) },
      jobs: { 100: pushJobs(GREEN) },
      parents: { [GREEN]: [DEPLOYED, TIP_HEAD] },
    });
    const got = await journeyTestedMainTarget({ gh, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.target).toBe(GREEN);
    expect(got.gap.length).toBeGreaterThan(0);
    expect(got.gap.some(g => g.sha === superseded[0].sha && /stepped over/.test(g.why) && /no verdict/.test(g.why))).toBe(true);
    expect(got.refused).toBeUndefined();
  });
});

// DEPLOY-honour-dispatched-head (incident #7856, owner fix shape 1 Jan 2027): resolve-target honours the head a run was
// dispatched for, or refuses it and says why. The verdict reads the same evidence the walk and the release gate read,
// for one commit: its own completed green run with the journeys, or an identical tree a pull-request run tested. A head
// whose own run is still in flight is honoured too - the release gate already waits for that run and judges it - and
// a head whose run concluded red, ran no journeys, or was superseded before it started is refused with the reason.
describe("the head a run was dispatched for is honoured or refused, never swapped", () => {
  const REQUIRED = ["typecheck", "unit + component + route tests", "production build"];
  const pushJobs = (head: string, journeys: string | null = "success"): Job[] => [
    ...REQUIRED.map(name => ({ name, status: "completed", conclusion: "success", head_sha: head })),
    { name: "e2e journeys (shard 1/1)", status: "completed", conclusion: "success", head_sha: head, steps: [{ name: "Journeys", status: "completed", conclusion: journeys }] },
  ];
  const own = (id: number, status: string, conclusion: string | null): Run => ({ ...mainRun(id, TIP), status, conclusion });

  it("qualifies a head whose own main run executed the journeys", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(70, "completed", "success")] }, jobs: { 70: pushJobs(TIP) }, parents: { [TIP]: [ANCESTOR, TIP_HEAD] } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("qualified");
    expect(got.why).toContain("70");
  });

  it("honours a head whose own run is still in flight, because the release gate waits for it", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(71, "in_progress", null)] }, trees: { [TIP]: "tip-tree" }, parents: { [TIP]: [ANCESTOR, TIP_HEAD] } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("pending");
    expect(got.why).toContain("CI run 71");
    expect(got.why).toContain("in_progress");
    expect(got.why).toContain("release gate");
  });

  it("qualifies an in-flight head at once when a pull-request run of the identical tree executed the journeys", async () => {
    const gh = fake({
      green: [], prRuns: { [TIP]: [own(72, "queued", null)] },
      prRunList: [prRun(40, TIP_HEAD)], trees: { [TIP]: "same-tree", [TIP_HEAD]: "same-tree" },
      jobs: { 40: [...REQUIRED.map(name => ({ name, status: "completed", conclusion: "success", head_sha: TIP_HEAD })), ...journeyJobs(TIP_HEAD)] },
    });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("qualified");
  });

  it("refuses a head whose own run concluded red, naming the run and the conclusion", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(73, "completed", "failure")] } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("refused");
    expect(got.why).toContain("CI run 73");
    expect(got.why).toContain("failure");
  });

  it("refuses a head whose own green run never executed the journeys", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(74, "completed", "success")] }, jobs: { 74: pushJobs(TIP, "skipped") }, parents: { [TIP]: [ANCESTOR, TIP_HEAD] } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("refused");
  });

  it("refuses a head whose own run was superseded before it reached a verdict, since nothing will ever test it", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(75, "completed", "cancelled")] }, trees: { [TIP]: "tip-tree" } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("refused");
    expect(got.why).toContain("no verdict");
    expect(got.why).toContain("cancelled");
  });

  it("refuses a head with no CI run at all and no identical tested tree", async () => {
    const gh = fake({ green: [], trees: { [TIP]: "tip-tree" } });
    const got = await requestedHeadVerdict({ gh, requested: TIP });
    expect(got.state).toBe("refused");
    expect(got.why).toContain("no CI run");
  });

  it("refuses a requested value that is not a full sha", async () => {
    for (const requested of ["", "main", TIP.slice(0, 12)]) {
      const got = await requestedHeadVerdict({ gh: fake({ green: [] }), requested });
      expect(got.state, requested).toBe("refused");
      expect(got.why, requested).toContain("not a full 40-character sha");
    }
  });
});

// DEPLOY-docs-only-head (1 Jan 2027): Deploy API run 53132737962 was dispatched for the documentation-only tip
// 2abea61b44 and was refused, although production 032e950143 already served everything it changed; light 4 went red
// and, with only documentation able to land, every later dispatch was documentation-only and refused the same way.
describe("a documentation-only head over production is nothing owed, not refused", () => {
  const REQUIRED = ["typecheck", "unit + component + route tests", "production build"];
  const pushJobs = (head: string, journeys: string | null = "success"): Job[] => [
    ...REQUIRED.map(name => ({ name, status: "completed", conclusion: "success", head_sha: head })),
    { name: "e2e journeys (shard 1/1)", status: "completed", conclusion: "success", head_sha: head, steps: [{ name: "Journeys", status: "completed", conclusion: journeys }] },
  ];
  const own = (id: number, status: string, conclusion: string | null): Run => ({ ...mainRun(id, TIP), status, conclusion });
  const docs = { [`${DEPLOYED}...${TIP}`]: ["docs/plans/AUTH-session-transient-503.md", "docs/plans/rows/1-AUTH-session-transient-503.json", "AGENTS.md"] };

  it("answers unchanged for a head whose green run skipped the journeys, when production already serves every non-documentation byte", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(80, "completed", "success")] }, jobs: { 80: pushJobs(TIP, "skipped") }, parents: { [TIP]: [DEPLOYED, TIP_HEAD] }, files: docs });
    const got = await requestedHeadVerdict({ gh, requested: TIP, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.state).toBe("unchanged");
    expect(got.why).toContain(DEPLOYED.slice(0, 9));
    expect(got.why).toContain("documentation");
    expect(got.why).toContain("3 files");
  });

  it("answers unchanged before waiting on the head's own run, so a documentation merge never rebuilds the container", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(81, "in_progress", null)] }, files: docs });
    const got = await requestedHeadVerdict({ gh, requested: TIP, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.state).toBe("unchanged");
  });

  it("keeps the refusal when any file between production and the head is not documentation", async () => {
    const gh = fake({
      green: [], prRuns: { [TIP]: [own(82, "completed", "cancelled")] }, trees: { [TIP]: "tip-tree" },
      files: { [`${DEPLOYED}...${TIP}`]: ["docs/plans/x.md", "server/db.ts"] },
    });
    const got = await requestedHeadVerdict({ gh, requested: TIP, deployed: DEPLOYED, isAncestor: descendant });
    expect(got.state).toBe("refused");
    expect(got.why).toContain("no verdict");
  });

  it("keeps the refusal when production is not an ancestor of the head", async () => {
    const gh = fake({ green: [], prRuns: { [TIP]: [own(83, "completed", "cancelled")] }, trees: { [TIP]: "tip-tree" }, files: docs });
    const got = await requestedHeadVerdict({ gh, requested: TIP, deployed: DEPLOYED, isAncestor: () => false });
    expect(got.state).toBe("refused");
  });

  it("keeps the refusal when the comparison is empty or could be truncated, since neither proves the bytes match", async () => {
    for (const files of [[], Array.from({ length: 300 }, (_, n) => `docs/plans/p${n}.md`)]) {
      const gh = fake({ green: [], prRuns: { [TIP]: [own(84, "completed", "cancelled")] }, trees: { [TIP]: "tip-tree" }, files: { [`${DEPLOYED}...${TIP}`]: files } });
      const got = await requestedHeadVerdict({ gh, requested: TIP, deployed: DEPLOYED, isAncestor: descendant });
      expect(got.state, String(files.length)).toBe("refused");
    }
  });

  it("ignores an unreadable production sha and judges the head on its own evidence", async () => {
    for (const deployed of ["unknown", "", TIP]) {
      const gh = fake({ green: [], prRuns: { [TIP]: [own(85, "in_progress", null)] }, files: docs });
      const got = await requestedHeadVerdict({ gh, requested: TIP, deployed, isAncestor: descendant });
      expect(got.state, deployed).toBe("pending");
    }
  });
});

describe("the --requested CLI the workflow runs", () => {
  it("answers key=value lines and exits 0 for a refused head, so the decision script owns the failure", () => {
    const script = fileURLToPath(new URL("./releaseTarget.mjs", import.meta.url));
    const out = execFileSync(process.execPath, [script, "--requested", "main"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_TOKEN: "", GITHUB_REPOSITORY: "o/r" },
    });
    expect(out.trim().split("\n")).toEqual(["requested_state=refused", 'requested_why=the requested head "main" is not a full 40-character sha']);
  });

  it("accepts the deployed commit beside the requested head", () => {
    const script = fileURLToPath(new URL("./releaseTarget.mjs", import.meta.url));
    const out = execFileSync(process.execPath, [script, "--requested", "main", "--deployed", "unknown"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GITHUB_TOKEN: "", GITHUB_REPOSITORY: "o/r" },
    });
    expect(out.trim().split("\n")[0]).toBe("requested_state=refused");
  });
});

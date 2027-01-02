// @vitest-environment node
// P1-deploy-green-gate (#748): no production migration or deployment starts until the CI
// workflow has passed on the exact commit being released. On Oct 27 main 2dcea864 migrated
// and deployed while its CI failed; these tests pin every path that must now refuse it.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MEASURE_WINDOW_MS, REQUIRED_JOBS, SCHEMA_CONTRACT, ancestorSuiteEvidence, ciVerdict, contextProblem, evaluateRelease, gitHubClient, journeyProblem, firstFailingAssertion, journeyRepairs, parseCompare, prJourneyEvidence, readLiveWebMarker, recoveryProblem, requestMeasurement, runGate, sameTreeVerdict, schemaSkewProblem, unitProblem, describeGitHubFailure } from "./require-green-release.mjs";

const root = path.resolve(__dirname, "..");
const T = "a".repeat(40);
const NEWER = "b".repeat(40);
const OLDER = "c".repeat(40);
type Run = { id: number; name: string; path: string; event: string; head_branch: string; head_sha: string; status: string; conclusion: string | null; run_attempt: number };
type Step = { name: string; status: string; conclusion: string | null };
type Job = { name: string; status: string; conclusion: string | null; head_sha: string; steps?: Step[] };
type Cmp = { status: string; ahead_by: number; behind_by: number };
const run = (extra: Partial<Run> = {}): Run => ({
  id: 1, name: "CI", path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: T, status: "completed", conclusion: "success", run_attempt: 1, ...extra,
});
// The journey lane as CI actually reports it: four shards, each with a "Journeys" step that ran. A shard can
// conclude success with that step skipped (a docs-only diff), which is why the gate reads the step.
const journeyJobs = (over: Partial<Job> = {}, sha = T, step: Partial<Step> = {}): Job[] =>
  [1, 2, 3, 4].map(n => ({ name: `e2e journeys (shard ${n}/4)`, status: "completed", conclusion: "success", head_sha: sha, steps: [{ name: "Journeys", status: "completed", conclusion: "success", ...step }], ...over }));
// The unit lane as CI reports it. GATE-unit-ran: a shard can conclude success with "Vitest" skipped (a docs-only
// merge commit), which is why the gate reads the step rather than the job.
const unitJobs = (over: Partial<Job> = {}, sha = T, step: Partial<Step> = {}): Job[] =>
  [{ name: "unit tests (shard 1/1)", status: "completed", conclusion: "success", head_sha: sha, steps: [{ name: "Vitest", status: "completed", conclusion: "success", ...step }], ...over }];
const jobs = (over: Record<string, Partial<Job>> = {}, sha = T): Job[] =>
  [...REQUIRED_JOBS.map((name: string) => ({ name, status: "completed", conclusion: "success", head_sha: sha, ...over[name] })), ...unitJobs(over.unit ?? {}, sha, over.unitStep ?? {}), ...journeyJobs(over.journeys ?? {}, sha, over.journeyStep ?? {})];
// Counts as GitHub reports them for each status: a diverged compare has commits on both sides.
const cmp = (status: string): Cmp => ({ status, ahead_by: status === "ahead" || status === "diverged" ? 2 : 0, behind_by: status === "behind" || status === "diverged" ? 3 : 0 });

// The schema contract as GitHub's contents API reports it, the same at every ref unless a test overrides "<path>@<ref>".
type Contents = { kind: "dir"; entries: { name: string; sha: string }[] } | { kind: "file"; sha: string } | null;
const sameSchema = (p: string): Contents => (p === "drizzle/deploy" ? { kind: "dir", entries: [{ name: "0120_job_catalog.sql", sha: "m120" }] } : { kind: "file", sha: `blob-${p}` });

// A GitHub stand-in with the same calls the gate makes. `compares` keys are "<base>...<head>"; a value is a status, or a raw response body.
function fake({ runs = [run()], jobsOf = { 1: jobs() } as Record<number, Job[]>, compares = {} as Record<string, string | Record<string, unknown>>, marker = null as string | null, webMarker = null as string | null, pages = [] as Partial<Run>[], trees = {} as Record<string, string | null>, greenRuns = [] as Partial<Run>[], commitsHistory = [] as { sha: string; tree: string }[], fail = 0, schema = {} as Record<string, Contents>, files = {} as Record<string, string[]>, recentRuns = [] as Partial<Run>[], parents = {} as Record<string, string[]>, allRuns = {} as Record<string, Run[]>, mergeBases = {} as Record<string, string>, prRuns = [] as Partial<Run>[] } = {}) {
  const calls: string[] = [];
  let failures = fail;
  const gate = (what: string) => { calls.push(what); if (failures > 0) { failures--; throw new Error("HTTP 502 from GitHub"); } };
  return {
    calls,
    async compare(base: string, head: string) { gate(`compare ${base}...${head}`); const v = compares[`${base}...${head}`] ?? (head === "main" ? "identical" : "behind"); return typeof v === "string" ? cmp(v) : v; },
    async compareFiles(base: string, head: string) { gate(`files ${base}...${head}`); return files[`${base}...${head}`] ?? []; },
    async ciRuns(sha: string) { gate(`runs ${sha}`); return runs; },
    async ciJobs(id: number) { gate(`jobs ${id}`); return jobsOf[id] ?? []; },
    async commitTree(sha: string) { gate(`tree ${sha}`); return sha in trees ? trees[sha] : `tree-${sha}`; },
    // A commit with one parent is not a merge, so nothing identifies a pull-request run for it: the default keeps
    // every test that predates the merge-commit journey rule refusing exactly as it did.
    async commitParents(sha: string) { gate(`parents ${sha}`); return parents[sha] ?? [OLDER]; },
    // PROCESS-ci-main-queue (31 Dec 2026): main's commit history with each commit's tree, one page of 100 per
    // read, for the same-tree search that cannot rely on the newest-green-runs window holding the match.
    async mainCommits(page: number) { gate(`commits ${page}`); return commitsHistory.slice((page - 1) * 100, page * 100); },
    async ciRunsOf(sha: string) { gate(`allruns ${sha}`); return allRuns[sha] ?? runs; },
    async mergeBase(base: string, head: string) { gate(`mergebase ${base}...${head}`); return mergeBases[`${base}...${head}`] ?? OLDER; },
    async greenMainRuns(limit: number) { gate(`green ${limit}`); return greenRuns.map(r => run({ path: ".github/workflows/ci.yml", event: "push", head_branch: "main", status: "completed", conclusion: "success", ...r })); },
    async prRuns(limit: number) { gate(`prruns ${limit}`); return prRuns.map(r => run({ path: ".github/workflows/ci.yml", event: "pull_request", status: "completed", conclusion: "success", ...r })); },
    async apiRuntimeMarker() { gate("marker"); return marker; },
    async liveWebMarker() { gate("webMarker"); return webMarker; },
    async pagesRuns() { gate("pages"); return pages.map(p => run({ path: ".github/workflows/deploy-pages.yml", ...p })); },
    async contents(p: string, ref: string) { gate(`contents ${p}@${ref}`); return `${p}@${ref}` in schema ? schema[`${p}@${ref}`] : sameSchema(p); },
    // Diagnostics only: the newest main runs whatever their conclusion. Tests name the run a refusal should carry.
    async recentMainRuns(limit: number) { gate(`recent ${limit}`); return recentRuns.map(r => run({ path: ".github/workflows/ci.yml", event: "push", head_branch: "main", ...r })); },
  };
}
const verdict = (runs: Run[], jobsOf: Record<number, Job[]> = { 1: jobs() }) => ciVerdict({ sha: T, runs, jobsByRun: new Map(Object.entries(jobsOf).map(([k, v]) => [Number(k), v])) });

describe("CI verdict for the exact commit", () => {
  it("passes only when every required job of the main run succeeded on that commit", () => {
    expect(verdict([run()]).state).toBe("green");
    expect(REQUIRED_JOBS).toEqual(["typecheck", "unit + component + route tests", "production build"]);
  });

  it("refuses the #748 incident shape: tests failed while typecheck and build passed", () => {
    // Real run 40486604317 for 2dcea864 (read-only GitHub API, Oct 27): conclusion failure.
    const red = run({ id: 40486604317, conclusion: "failure" });
    const v = verdict([red], { 40486604317: jobs({ "unit + component + route tests": { conclusion: "failure" } }) });
    expect(v.state).toBe("red");
    expect(v.reason).toContain("40486604317");
  });

  it("waits while CI is missing, queued or running and never treats that as a pass", () => {
    expect(verdict([]).state).toBe("missing");
    for (const status of ["queued", "in_progress", "waiting", "requested", "pending"]) expect(verdict([run({ status, conclusion: null })]).state).toBe("pending");
  });

  it.each(["failure", "timed_out", "action_required", "neutral", "stale", "startup_failure", null])("refuses a run that concluded %s", conclusion => {
    expect(verdict([run({ conclusion })]).state).toBe("red");
  });

  it.each(["cancelled", "skipped"])("refuses a commit whose only CI run concluded %s, and says how to get a verdict", conclusion => {
    const v = verdict([run({ conclusion })]);
    expect(v.state).toBe("red");
    expect(v.reason).toContain("dispatch the CI workflow");
  });

  it("does not let a cancelled or superseded run block a commit that a green run already covers", () => {
    // The 20 Dec 2026 waste: commit 2880bd2c's CI run was cancelled by the next push, and Deploy Web 1463
    // refused at "Require green CI on this exact commit" although cancel-in-progress says nothing about the code.
    const pass = run({ id: 1 });
    for (const conclusion of ["cancelled", "skipped"]) {
      expect(verdict([pass, run({ id: 2, conclusion })], { 1: jobs() }).state).toBe("green");
      expect(verdict([run({ id: 2, conclusion }), pass], { 1: jobs() }).state).toBe("green");
    }
    // A real failure still decides, cancelled or not.
    expect(verdict([pass, run({ id: 2, conclusion: "failure" }), run({ id: 3, conclusion: "cancelled" })], { 1: jobs(), 2: jobs() }).state).toBe("red");
  });

  // PROCESS-ci-main-queue (31 Dec 2026): a push to main runs the full suite and the journeys in one shard
  // (e2e journeys (shard 1/1)); the gate must accept that own run as the release's evidence, so the resolver and
  // the gate read one rule on the commits serialised main CI completes.
  it("accepts a main push run whose own one-shard journey lane executed the journeys", async () => {
    const oneShard = [
      ...REQUIRED_JOBS.map((name: string) => ({ name, status: "completed", conclusion: "success", head_sha: T })),
      ...unitJobs(),
      { name: "e2e journeys (shard 1/1)", status: "completed", conclusion: "success", head_sha: T, steps: [{ name: "Journeys", status: "completed", conclusion: "success" }] },
    ];
    const gh = fake({ runs: [run({ id: 7 })], jobsOf: { 7: oneShard } });
    const v = await evaluateRelease({ gh, sha: T, target: "api", runId: "999" });
    expect(v.state).toBe("green");
    expect(v.reason).not.toContain("differs");
  });

  it("refuses a run whose required job was skipped, failed, missing or ran on another commit", () => {
    expect(verdict([run()], { 1: jobs({ "production build": { conclusion: "skipped" } }) }).state).toBe("red");
    expect(verdict([run()], { 1: jobs({ typecheck: { conclusion: "failure" } }) }).state).toBe("red");
    expect(verdict([run()], { 1: jobs().filter(j => j.name !== "typecheck") }).state).toBe("red");
    expect(verdict([run()], { 1: jobs({ typecheck: { head_sha: NEWER } }) }).state).toBe("red");
  });

  it("ignores runs that did not test this exact commit on main: pull requests, other branches, other SHAs, other workflows", () => {
    // A pull_request run tests a merge ref, not the release commit; a zero-second Workers Builds check is not a CI run at all.
    expect(verdict([run({ event: "pull_request" })]).state).toBe("missing");
    expect(verdict([run({ head_branch: "agent/queue/x" })]).state).toBe("missing");
    expect(verdict([run({ head_sha: NEWER })]).state).toBe("missing");
    expect(verdict([run({ path: ".github/workflows/design-gate.yml" })]).state).toBe("missing");
    expect(verdict([run({ event: "workflow_dispatch" })]).state).toBe("green");
  });

  // QUEUE-merge-group-evidence (28 Dec 2026): with the merge queue on, the commit that lands on main is the
  // merge commit the queue built, and its CI run is a merge_group run on gh-readonly-queue/main/... . Judging it
  // by head_branch alone calls it untested and refuses the deploy the queue just made safe, so the sha decides.
  it("accepts a merge_group run of the exact commit the queue is landing, and nothing looser", () => {
    const queued = run({ event: "merge_group", head_branch: "gh-readonly-queue/main/pr-6265-0123456789abcdef" });
    expect(verdict([queued]).state).toBe("green");
    // The queue run tests the tree that lands, so a run of another commit is not evidence for this one.
    expect(verdict([run({ event: "merge_group", head_branch: "gh-readonly-queue/main/pr-6265-0123456789abcdef", head_sha: NEWER })]).state).toBe("missing");
    // A merge_group run outside the queue ref is not evidence either: only the queue builds these.
    expect(verdict([run({ event: "merge_group", head_branch: "main" })]).state).toBe("missing");
    // A red queue run decides against the commit, like any other real conclusion.
    expect(verdict([run({ id: 4, event: "merge_group", head_branch: "gh-readonly-queue/main/pr-6265-0123456789abcdef", conclusion: "failure" })], { 4: jobs() }).state).toBe("red");
  });

  it("never lets an older green run hide a newer red or running one on the same commit", () => {
    const pass = run({ id: 1 });
    expect(verdict([pass, run({ id: 2, event: "workflow_dispatch", conclusion: "failure" })], { 1: jobs(), 2: jobs() }).state).toBe("red");
    expect(verdict([run({ id: 2, conclusion: "failure" }), pass], { 1: jobs(), 2: jobs() }).state).toBe("red");
    // A re-run of a passed run shows the newest attempt: while it runs the gate waits, and its result decides.
    expect(verdict([run({ run_attempt: 2, status: "in_progress", conclusion: null })]).state).toBe("pending");
    expect(verdict([run({ run_attempt: 2, conclusion: "failure" })]).state).toBe("red");
    expect(verdict([run({ run_attempt: 2 })]).state).toBe("green");
  });
});

describe("release context", () => {
  it("accepts a push or a manual dispatch of main only", () => {
    expect(contextProblem({ sha: T, ref: "refs/heads/main", event: "push", target: "api" })).toBeNull();
    expect(contextProblem({ sha: T, ref: "refs/heads/main", event: "workflow_dispatch", target: "web" })).toBeNull();
    expect(contextProblem({ sha: T, ref: "refs/heads/agent/queue/x", event: "workflow_dispatch", target: "api" })).toMatch(/main/);
    expect(contextProblem({ sha: T, ref: "refs/tags/api-runtime", event: "workflow_dispatch", target: "api" })).toMatch(/main/);
    expect(contextProblem({ sha: T, ref: "refs/heads/main", event: "pull_request", target: "api" })).toMatch(/pull_request/);
    expect(contextProblem({ sha: "abc", ref: "refs/heads/main", event: "push", target: "api" })).toMatch(/commit/);
    expect(contextProblem({ sha: T, ref: "refs/heads/main", event: "push", target: "db" })).toMatch(/target/);
  });
});

describe("the journeys have to have run", () => {
  // 23 Dec 2026, three times in one night: a docs-only diff sends the e2e shards down "Docs-only change exits
  // green", every later step including "Journeys" is skipped, and the job still reports success. 586a30bb0 was
  // called green that way while two e2e files could not even load.
  it("passes when every shard ran its Journeys step", () => {
    expect(verdict([run()]).state).toBe("green");
    expect(journeyProblem(jobs(), T, "run 1")).toBeNull();
  });

  it("refuses a run whose shards concluded success with the Journeys step skipped", () => {
    const skipped = jobs({ journeyStep: { conclusion: "skipped" } });
    const v = verdict([run()], { 1: skipped });
    expect(v.state).toBe("red");
    expect(v.reason).toContain("Journeys");
    expect(v.reason).toContain("executed nothing");
    // The three required jobs really did pass in that shape; the journey lane is the only thing that did not run.
    expect(skipped.filter(j => REQUIRED_JOBS.includes(j.name)).every(j => j.conclusion === "success")).toBe(true);
  });

  it("refuses a run with no journey job at all, and one whose shard has no Journeys step", () => {
    const absent = jobs().filter(j => !j.name.startsWith("e2e journeys"));
    expect(verdict([run()], { 1: absent }).state).toBe("red");
    const noStep = jobs({ journeys: { steps: [] } });
    const v = verdict([run()], { 1: noStep });
    expect(v.state).toBe("red");
    expect(v.reason).toContain("no \"Journeys\" step");
  });

  it("waits rather than passing while a shard or its step is still running", () => {
    expect(verdict([run()], { 1: jobs({ journeys: { status: "in_progress", conclusion: null } }) }).state).toBe("pending");
    expect(verdict([run()], { 1: jobs({ journeyStep: { status: "in_progress", conclusion: null } }) }).state).toBe("pending");
  });

  // QUEUE-pr-same-tree-evidence (28 Dec 2026): the merge commit's tree is the tree the pull request's merge ref
  // tested, so a green pull-request run of that tree is evidence for it - but only when the journeys actually ran.
  it("borrows a pull-request run of the identical tree, and only when its journeys ran", async () => {
    const sameTree = "d".repeat(40);
    const mergeRef = "e".repeat(40);
    const borrow = (journeyStep: Partial<Step>) => fake({
      runs: [run({ status: "completed", conclusion: "cancelled" })],
      trees: { [T]: sameTree, [mergeRef]: sameTree },
      prRuns: [{ id: 11, head_sha: mergeRef, head_branch: "feat/x" }],
      jobsOf: { 1: jobs(), 11: jobs({ journeyStep }, mergeRef) },
    });
    const passed = await sameTreeVerdict({ gh: borrow({}), sha: T, jobsByRun: new Map() });
    expect(passed?.state).toBe("green");
    expect(passed?.reason).toMatch(/merge ref/);
    // The guard: a green pull-request run whose journeys were skipped is not evidence for the same bytes.
    await expect(sameTreeVerdict({ gh: borrow({ conclusion: "skipped" }), sha: T, jobsByRun: new Map() })).resolves.toBeNull();
    // And a pull-request run of a different tree is not evidence either.
    const other = fake({
      runs: [run({ status: "completed", conclusion: "cancelled" })],
      trees: { [T]: sameTree, [mergeRef]: "f".repeat(40) },
      prRuns: [{ id: 12, head_sha: mergeRef, head_branch: "feat/y" }],
      jobsOf: { 1: jobs(), 12: jobs({}, mergeRef) },
    });
    await expect(sameTreeVerdict({ gh: other, sha: T, jobsByRun: new Map() })).resolves.toBeNull();
  });

  it("does not borrow the evidence of a same-tree run whose journeys never ran", async () => {
    const sameTree = "d".repeat(40);
    const gh = fake({
      runs: [run({ status: "completed", conclusion: "cancelled" })],
      trees: { [T]: sameTree, [NEWER]: sameTree },
      greenRuns: [{ id: 7, head_sha: NEWER }],
      jobsOf: { 1: jobs(), 7: jobs({ journeyStep: { conclusion: "skipped" } }, NEWER) },
    });
    await expect(sameTreeVerdict({ gh, sha: T, jobsByRun: new Map() })).resolves.toBeNull();
  });
});

describe("journeys evidence from the pull-request run of a merge's second parent", () => {
  // QUEUE-main-light (owner, 27 Dec 2026): ci.yml runs the e2e shards for pull_request and schedule only, so a
  // main push run has no "Journeys" step at all and every release was refused. Owner decision, 27 Dec: the
  // journeys evidence for a merge commit comes from the pull-request run of its second parent, and only when
  // every main commit that landed between that run's merge base and the merge's first parent has its own green
  // CI run. The pass must say in plain words that the tested tree differs, so the next reader is not told the
  // interaction was proven when it was not.
  const FIRST = "e".repeat(40);
  const HEAD = "f".repeat(40);
  const BASE = "1".repeat(40);
  const pushOnly = jobs().filter(j => !j.name.startsWith("e2e journeys"));
  const merge = (extra: { parents?: Record<string, string[]>; allRuns?: Record<string, Run[]>; mergeBases?: Record<string, string>; jobsOf?: Record<number, Job[]> } = {}) => fake({
    runs: [run({ status: "completed", conclusion: "success" })],
    jobsOf: { 1: pushOnly, 42: jobs({}, HEAD), 7: jobs({}, FIRST), ...(extra.jobsOf ?? {}) },
    parents: { [T]: [FIRST, HEAD], [FIRST]: [BASE], ...(extra.parents ?? {}) },
    allRuns: {
      [HEAD]: [run({ id: 42, event: "pull_request", head_branch: "feat/x", head_sha: HEAD })],
      [FIRST]: [run({ id: 7, event: "push", head_branch: "main", head_sha: FIRST })],
      ...(extra.allRuns ?? {}),
    },
    mergeBases: { [`${FIRST}...${HEAD}`]: BASE, ...(extra.mergeBases ?? {}) },
  });
  const evaluate = (gh: ReturnType<typeof fake>) => evaluateRelease({ gh, sha: T, target: "api", runId: "999" });

  it("passes on that run and says plainly that the tested tree differs by the intervening commits", async () => {
    const v = await evaluate(merge());
    expect(v.state).toBe("green");
    expect(v.reason).toContain("42");
    expect(v.reason).toContain(HEAD);
    expect(v.reason).toContain("differs");
    expect(v.reason).toContain("interaction");
  });

  it("refuses when the pull-request run's Journeys step did not run", async () => {
    const v = await evaluate(merge({ jobsOf: { 42: jobs({ journeyStep: { conclusion: "skipped" } }, HEAD) } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain("Journeys");
  });

  it("refuses when the pull-request run itself failed", async () => {
    const failed = run({ id: 42, event: "pull_request", head_branch: "feat/x", head_sha: HEAD, conclusion: "failure" });
    const v = await evaluate(merge({ allRuns: { [HEAD]: [failed] } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain("failure");
  });

  it("refuses when a main commit that landed after the merge base has no green run of its own", async () => {
    const red = run({ id: 7, event: "push", head_branch: "main", head_sha: FIRST, conclusion: "failure" });
    const v = await evaluate(merge({ allRuns: { [FIRST]: [red] } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain(FIRST);
  });

  it("refuses when an intervening main commit has no CI run at all", async () => {
    const v = await evaluate(merge({ allRuns: { [FIRST]: [] } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain(FIRST);
  });

  it("waits while the pull-request run is still going", async () => {
    const open = run({ id: 42, event: "pull_request", head_branch: "feat/x", head_sha: HEAD, status: "in_progress", conclusion: null });
    expect((await evaluate(merge({ allRuns: { [HEAD]: [open] } }))).state).toBe("pending");
  });

  it("waits while an intervening main commit's run is still going", async () => {
    const open = run({ id: 7, event: "push", head_branch: "main", head_sha: FIRST, status: "queued", conclusion: null });
    expect((await evaluate(merge({ allRuns: { [FIRST]: [open] } }))).state).toBe("pending");
  });

  it("refuses a commit that is not a merge, because no pull-request run identifies its journeys", async () => {
    const v = await evaluate(merge({ parents: { [T]: [FIRST] } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain("not a merge commit");
  });

  it("refuses when the first parent's chain never reaches the pull request's merge base", async () => {
    const v = await evaluate(merge({ parents: { [T]: [FIRST, HEAD], [FIRST]: [] } }));
    expect(v.state).toBe("red");
    expect(v.reason).toContain("merge base");
  });

  it("reads the pull-request run's jobs, never the main run's, for the journey lane", () => {
    const gh = merge();
    return evaluate(gh).then(() => {
      expect(gh.calls).toContain("allruns " + HEAD);
      expect(gh.calls).toContain("mergebase " + FIRST + "..." + HEAD);
      expect(gh.calls).toContain("allruns " + FIRST);
    });
  });

  // CI-docs-light: a documentation-only pull request reports the e2e shards green with the "Journeys" step skipped, so
  // every docs-only merge at main's head has no run that executed a journey. Owner decision, 27 Dec: carry the evidence
  // forward across a documentation-only tail, and only across documentation.
  describe("a documentation-only tail carries the journeys forward", () => {
    const DOCS_MERGE = "3".repeat(40);
    const DOCS_HEAD = "4".repeat(40);
    const CODE_MERGE = "5".repeat(40);
    const CODE_HEAD = "6".repeat(40);
    const docsTail = (files: string[], extra: { allRuns?: Record<string, Run[]> } = {}) => fake({
      runs: [run({ status: "completed", conclusion: "success" })],
      jobsOf: { 1: pushOnly, 51: jobs({ journeyStep: { conclusion: "skipped" } }, DOCS_HEAD), 52: jobs({}, CODE_HEAD) },
      parents: { [T]: [DOCS_MERGE, DOCS_HEAD], [DOCS_MERGE]: [CODE_MERGE, CODE_HEAD], [CODE_MERGE]: [BASE] },
      allRuns: {
        [DOCS_HEAD]: [run({ id: 51, event: "pull_request", head_branch: "docs/x", head_sha: DOCS_HEAD })],
        [CODE_HEAD]: [run({ id: 52, event: "pull_request", head_branch: "feat/x", head_sha: CODE_HEAD })],
        [T]: [run({ id: 8, event: "push", head_branch: "main", head_sha: T })],
        [DOCS_MERGE]: [run({ id: 9, event: "push", head_branch: "main", head_sha: DOCS_MERGE })],
        ...(extra.allRuns ?? {}),
      },
      files: { [`${DOCS_MERGE}...${T}`]: files, [`${CODE_MERGE}...${DOCS_MERGE}`]: files },
    });

    it("passes on the newest ancestor whose pull-request run ran the journeys, and says the evidence is carried forward", async () => {
      const v = await evaluate(docsTail(["docs/plans/rows/1623-x.json", "docs/plans/REFER-x.md"]));
      expect(v.state).toBe("green");
      expect(v.reason).toContain("carried forward");
      expect(v.reason).toContain(CODE_HEAD);
      expect(v.reason).toContain("cannot change what a journey does");
    });

    it("refuses when one commit in the tail is not documentation", async () => {
      const v = await evaluate(docsTail(["docs/plans/rows/1623-x.json", "server/companySeoRoutes.ts"]));
      expect(v.state).toBe("red");
      expect(v.reason).toContain("server/companySeoRoutes.ts");
      expect(v.reason).toContain("not documentation");
    });

    it("refuses when a commit in the tail has no green run of its own", async () => {
      const v = await evaluate(docsTail(["docs/plans/REFER-x.md"], { allRuns: { [DOCS_MERGE]: [run({ id: 9, event: "push", head_branch: "main", head_sha: DOCS_MERGE, conclusion: "failure" })] } }));
      expect(v.state).toBe("red");
      expect(v.reason).toContain(DOCS_MERGE);
    });
  });
});

describe("superseded and out-of-line releases", () => {
  const evaluate = (gh: ReturnType<typeof fake>, target = "api") => evaluateRelease({ gh, sha: T, target, runId: "999" });

  it("refuses a commit that is not on main", async () => {
    for (const status of ["behind", "diverged"]) expect((await evaluate(fake({ compares: { [`${T}...main`]: status } }))).state).toBe("red");
    expect((await evaluate(fake({ compares: { [`${T}...main`]: "ahead" } }))).state).toBe("green");
  });

  it("refuses a stale API rerun once production runs a newer commit, and allows a same-commit redeploy", async () => {
    expect((await evaluate(fake({ marker: NEWER, compares: { [`${T}...${NEWER}`]: "ahead" } }))).state).toBe("red");
    expect((await evaluate(fake({ marker: T }))).state).toBe("green");
    expect((await evaluate(fake({ marker: OLDER, compares: { [`${T}...${OLDER}`]: "behind" } }))).state).toBe("green");
    expect((await evaluate(fake({ marker: null }))).state).toBe("green");
  });

  it("refuses a stale Web rerun once a newer commit deployed successfully", async () => {
    const pages = [{ id: 5, head_sha: NEWER }, { id: 4, head_sha: T }, { id: 3, head_sha: OLDER }];
    expect((await evaluate(fake({ pages, compares: { [`${T}...${NEWER}`]: "ahead" } }), "web")).state).toBe("red");
    expect((await evaluate(fake({ pages: [{ id: 4, head_sha: T }, { id: 3, head_sha: OLDER }] }), "web")).state).toBe("green");
  });

  it("retries a live-site read that fails, so one dropped connection is not an unreadable site", async () => {
    // 23 Dec 2026, Deploy Web re-check run 51253154426: one failed read fell through to the run list and
    // refused b0c1d9476 as superseded by 1101e7f27 - a run's head_sha, not what the site served.
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls < 3) throw new Error("ECONNRESET");
      return new Response(`<meta name="git-commit" content="${T}" />`, { status: 200 });
    }) as typeof fetch;
    try {
      expect(await readLiveWebMarker(3, 0)).toBe(T);
      expect(calls).toBe(3);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("judges the Web by what the live site serves, not by a Pages run's head_sha", async () => {
    // 23 Dec 2026: run 51221598425 has head_sha b3788409 (a descendant of the target) and published
    // 3bc8ea1c0, which is what the live site carried. The run list alone refused every web deploy for
    // 34 minutes and the Web fell 49 commits behind main.
    const published = [{ id: 5, head_sha: NEWER }];
    expect((await evaluate(fake({ pages: published, webMarker: T, compares: { [`${T}...${NEWER}`]: "ahead" } }), "web")).state).toBe("green");
    expect((await evaluate(fake({ pages: published, webMarker: NEWER, compares: { [`${T}...${NEWER}`]: "ahead" } }), "web")).state).toBe("red");
    expect((await evaluate(fake({ pages: published, webMarker: OLDER, compares: { [`${T}...${OLDER}`]: "behind" } }), "web")).state).toBe("green");
    // A site that cannot be read falls back to the run list rather than passing everything.
    expect((await evaluate(fake({ pages: published, webMarker: null, compares: { [`${T}...${NEWER}`]: "ahead" } }), "web")).state).toBe("red");
  });

  it("refuses a target production left several merges behind, and releases one production is behind", async () => {
    // Parsing the tag is not the decision: ancestry is. Production seven commits ahead of the target refuses;
    // production seven commits behind it is a genuine lag and must release, or the Web never catches up.
    const sevenAhead = { status: "ahead", ahead_by: 7, behind_by: 0 };
    const sevenBehind = { status: "behind", ahead_by: 0, behind_by: 7 };
    const stale = await evaluate(fake({ webMarker: NEWER, compares: { [`${T}...${NEWER}`]: sevenAhead } }), "web");
    expect(stale.state).toBe("red");
    expect(stale.reason).toContain(NEWER);
    expect((await evaluate(fake({ webMarker: OLDER, compares: { [`${T}...${OLDER}`]: sevenBehind } }), "web")).state).toBe("green");
  });

  it("never reads superseded state for a commit whose CI is not green", async () => {
    const gh = fake({ runs: [run({ conclusion: "failure" })], marker: NEWER });
    expect((await evaluate(gh)).state).toBe("red");
    expect(gh.calls).not.toContain("marker");
  });
});

describe("the waiting gate", () => {
  const clock = () => { let t = 0; return { now: () => t, sleep: async (ms: number) => { t += ms; } }; };
  const opts = { sha: T, ref: "refs/heads/main", event: "push", target: "api", runId: "999", timeoutMs: 45 * 60_000, appearMs: 10 * 60_000, intervalMs: 30_000, log: () => {} };

  it("waits for running CI, then passes once it is green", async () => {
    let n = 0;
    const gh = fake();
    gh.ciRuns = async () => (++n < 4 ? [run({ status: "in_progress", conclusion: null })] : [run()]);
    const result = await runGate({ ...opts, ...clock(), gh });
    expect(result).toMatchObject({ ok: true });
    expect(n).toBe(4);
  });

  it("refuses at once when CI is red, without waiting", async () => {
    const c = clock();
    const result = await runGate({ ...opts, ...c, gh: fake({ runs: [run({ conclusion: "failure" })] }) });
    expect(result.ok).toBe(false);
    expect(c.now()).toBe(0);
  });

  it("says a run was still going when its budget runs out, rather than calling it a refusal", async () => {
    // RELEASE-gate-still-running (29 Dec 2026): on 29 Dec the gate gave up after 965 s on a CI run that was
    // still in progress and printed REFUSED, which is the same word a red main gets. Different facts.
    const result = await runGate({ ...opts, ...clock(), gh: fake({ runs: [run({ status: "in_progress", conclusion: null })] }) });
    expect(result.ok).toBe(false);
    expect(result.pending).toBe(true);
    expect(result.reason).toMatch(/still running after \d+ s of its 2700 s wait/);
    expect(result.reason).toMatch(/Nothing was refused: that run had not concluded/);
    expect(result.reason).not.toMatch(/timed out/);
  });

  it("refuses when no CI run appears, and says how to start one for a [skip ci] commit", async () => {
    const result = await runGate({ ...opts, ...clock(), gh: fake({ runs: [] }) });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/dispatch the CI workflow on main/);
  });

  it("retries a GitHub error but refuses after five in a row", async () => {
    expect(await runGate({ ...opts, ...clock(), gh: fake({ fail: 2 }) })).toMatchObject({ ok: true });
    expect(await runGate({ ...opts, ...clock(), gh: fake({ fail: 5 }) })).toMatchObject({ ok: false });
  });

  it("re-checks without waiting right before a production step: anything but green refuses", async () => {
    const once = { ...opts, once: true };
    expect(await runGate({ ...once, ...clock(), gh: fake() })).toMatchObject({ ok: true });
    expect(await runGate({ ...once, ...clock(), gh: fake({ runs: [run({ run_attempt: 2, status: "in_progress", conclusion: null })] }) })).toMatchObject({ ok: false });
    expect(await runGate({ ...once, ...clock(), gh: fake({ runs: [] }) })).toMatchObject({ ok: false });
  });

  it("refuses a bad context before calling GitHub", async () => {
    const gh = fake();
    expect(await runGate({ ...opts, ...clock(), gh, ref: "refs/heads/feature" })).toMatchObject({ ok: false });
    expect(gh.calls).toEqual([]);
  });
});

// Deliberate manual recovery (rollback.yml, #751): an older known-green main commit, chosen on purpose.
const MAIN = "d".repeat(40);
const intent = (extra: Record<string, string> = {}) => ({ system: "api", commit: OLDER, confirm: OLDER, reason: "API errors after the latest release", ...extra });

describe("manual recovery intent", () => {
  it("needs the API, a full commit typed twice and a reason", () => {
    expect(recoveryProblem(intent())).toBeNull();
    for (const system of ["web", "all", ""]) expect(recoveryProblem(intent({ system }))).toMatch(/only the API/);
    for (const commit of ["", "c0ffee", OLDER.toUpperCase(), `${OLDER} `, `${OLDER}; rm -rf /`]) expect(recoveryProblem(intent({ commit, confirm: commit }))).toMatch(/40-character/);
    expect(recoveryProblem(intent({ confirm: NEWER }))).toMatch(/confirmation/);
    for (const reason of ["", "   \n "]) expect(recoveryProblem(intent({ reason }))).toMatch(/reason/);
    expect(recoveryProblem(intent({ reason: "x".repeat(501) }))).toMatch(/500/);
  });

  it("runs only from a manual dispatch of main", () => {
    expect(contextProblem({ sha: OLDER, ref: "refs/heads/main", event: "workflow_dispatch", target: "api", recovery: true })).toBeNull();
    expect(contextProblem({ sha: OLDER, ref: "refs/heads/main", event: "push", target: "api", recovery: true })).toMatch(/manual dispatch/);
    expect(contextProblem({ sha: OLDER, ref: "refs/heads/old-release", event: "workflow_dispatch", target: "api", recovery: true })).toMatch(/main/);
  });
});

describe("recovery evaluation", () => {
  const older = (extra: Partial<Run> = {}) => run({ head_sha: OLDER, ...extra });
  const base = { runs: [older()], jobsOf: { 1: jobs({}, OLDER) }, marker: T, compares: { [`${OLDER}...${T}`]: "ahead" } };
  const evaluate = (gh: ReturnType<typeof fake>, recovery: boolean) => evaluateRelease({ gh, sha: OLDER, target: "api", runId: "999", recovery, workflowSha: MAIN });

  it("accepts an older known-green main commit that an ordinary deploy would refuse as superseded", async () => {
    expect((await evaluate(fake(base), false)).state).toBe("red");
    const gh = fake(base);
    const result = await evaluate(gh, true);
    expect(result.state).toBe("green");
    expect(gh.calls).not.toContain("marker");
    for (const p of SCHEMA_CONTRACT) expect(gh.calls).toEqual(expect.arrayContaining([`contents ${p}@${OLDER}`, `contents ${p}@${MAIN}`]));
  });

  it("still refuses a red, running, missing or off-main recovery target", async () => {
    expect((await evaluate(fake({ ...base, runs: [older({ conclusion: "failure" })] }), true)).state).toBe("red");
    expect((await evaluate(fake({ ...base, runs: [older({ status: "in_progress", conclusion: null })] }), true)).state).toBe("pending");
    expect((await evaluate(fake({ ...base, runs: [] }), true)).state).toBe("missing");
    expect((await evaluate(fake({ ...base, runs: [older({ event: "pull_request" })] }), true)).state).toBe("missing");
    expect((await evaluate(fake({ ...base, compares: { [`${OLDER}...main`]: "diverged" } }), true)).state).toBe("red");
  });

  it("refuses a target whose schema contract differs from main, naming what differs", async () => {
    const newer: Contents = { kind: "dir", entries: [{ name: "0120_job_catalog.sql", sha: "m120" }, { name: "0121_more.sql", sha: "m121" }] };
    const drift = await evaluate(fake({ ...base, schema: { [`drizzle/deploy@${MAIN}`]: newer } }), true);
    expect(drift.state).toBe("red");
    expect(drift.reason).toContain("drizzle/deploy/0121_more.sql");
    const reconcile = await evaluate(fake({ ...base, schema: { [`server/schemaReconcile.ts@${OLDER}`]: null } }), true);
    expect(reconcile.state).toBe("red");
    expect(reconcile.reason).toContain("server/schemaReconcile.ts");
    expect((await evaluate(fake({ ...base, schema: { [`drizzle/schema.ts@${OLDER}`]: { kind: "file", sha: "older" } } }), true)).state).toBe("red");
  });

  it("refuses a malformed request before any GitHub call", async () => {
    const gh = fake(base);
    const opts = { gh, sha: OLDER, ref: "refs/heads/main", event: "workflow_dispatch", target: "api", runId: "999", recovery: true, workflowSha: MAIN, timeoutMs: 1, appearMs: 1, intervalMs: 1, sleep: async () => {} };
    expect(await runGate({ ...opts, intent: intent({ confirm: T }) })).toMatchObject({ ok: false });
    expect(await runGate({ ...opts, intent: intent({ reason: " " }) })).toMatchObject({ ok: false });
    expect(await runGate({ ...opts, intent: intent(), workflowSha: "" })).toMatchObject({ ok: false });
    expect(gh.calls).toEqual([]);
    expect(await runGate({ ...opts, intent: intent() })).toMatchObject({ ok: true });
  });
});

// P1-release-gate-strict-compare (#748): a compare count that is missing or malformed was read as NaN, which
// "descends" treats as "not newer", so a stale release passed. Every compare body must be GitHub's exact shape.
describe("strict compare responses", () => {
  const VALID = [
    { status: "identical", ahead_by: 0, behind_by: 0 },
    { status: "ahead", ahead_by: 3, behind_by: 0 },
    { status: "behind", ahead_by: 0, behind_by: 2 },
    { status: "diverged", ahead_by: 2, behind_by: 1 },
  ];
  const MALFORMED: [string, unknown][] = [
    ["a missing behind_by", { status: "ahead", ahead_by: 3 }],
    ["a missing ahead_by", { status: "behind", behind_by: 3 }],
    ["a null count", { status: "ahead", ahead_by: 3, behind_by: null }],
    ["string counts", { status: "ahead", ahead_by: "3", behind_by: "0" }],
    ["a non-finite count", JSON.parse('{"status":"ahead","ahead_by":1e309,"behind_by":0}')],
    ["a negative count", { status: "behind", ahead_by: 0, behind_by: -1 }],
    ["a fractional count", { status: "ahead", ahead_by: 1.5, behind_by: 0 }],
    ["an unknown status", { status: "unknown", ahead_by: 0, behind_by: 0 }],
    ["no status", { ahead_by: 0, behind_by: 0 }],
    ["ahead with nothing ahead", { status: "ahead", ahead_by: 0, behind_by: 0 }],
    ["identical with commits between", { status: "identical", ahead_by: 1, behind_by: 0 }],
    ["behind with commits ahead", { status: "behind", ahead_by: 2, behind_by: 3 }],
    ["diverged on one side only", { status: "diverged", ahead_by: 0, behind_by: 2 }],
    ["an array body", ["ahead"]],
    ["a null body", null],
  ];
  const client = (body: unknown) => gitHubClient({ apiUrl: "http://gh.test", repo: "o/r", token: "", fetchImpl: async () => ({ ok: true, status: 200, json: async () => body }) });

  it("accepts GitHub's four consistent shapes at the client boundary", async () => {
    for (const body of VALID) {
      expect(await client(body).compare(T, "main")).toEqual(body);
      expect(parseCompare(body)).toEqual(body);
    }
  });

  it.each(MALFORMED)("refuses a compare response with %s instead of coercing it", async (_, body) => {
    await expect(client(body).compare(T, "main")).rejects.toThrow(/unexpected GitHub response/);
    expect(() => parseCompare(body)).toThrow(/unexpected GitHub response/);
  });

  const clock = () => { let t = 0; return { now: () => t, sleep: async (ms: number) => { t += ms; } }; };
  const opts = { sha: T, ref: "refs/heads/main", event: "push", target: "api", runId: "999", timeoutMs: 45 * 60_000, appearMs: 10 * 60_000, intervalMs: 30_000, log: () => {} };
  const missingBehind = { status: "ahead", ahead_by: 3 };

  it("never lets a malformed count turn a stale API rerun into a pass", async () => {
    const result = await runGate({ ...opts, ...clock(), gh: fake({ marker: NEWER, compares: { [`${T}...${NEWER}`]: missingBehind } }) });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/unexpected GitHub response/);
  });

  it("never lets a malformed count turn a stale Web rerun into a pass", async () => {
    const gh = fake({ pages: [{ id: 5, head_sha: NEWER }], compares: { [`${T}...${NEWER}`]: missingBehind } });
    const result = await runGate({ ...opts, ...clock(), target: "web", gh });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/unexpected GitHub response/);
  });

  it("DEPLOY-web-own-target: a web target newer than the live API commit passes --target web on its own green CI", async () => {
    // api-runtime still points at an older commit (OLDER); the web target is the web's own newest green merge (T)
    // and the live page already carries it. The web gate reads the web's own marker and never requires the API.
    const gh = fake({ runs: [run({ head_sha: T })], jobsOf: { 1: jobs() }, marker: OLDER, webMarker: T });
    const result = await runGate({ ...opts, ...clock(), target: "web", gh });
    expect(result.ok).toBe(true);
    expect(gh.calls).toContain("webMarker");
    expect(gh.calls).not.toContain("marker");
  });

  it("refuses when main membership comes back malformed, for a release and a recovery alike", async () => {
    const release = await runGate({ ...opts, ...clock(), gh: fake({ compares: { [`${T}...main`]: { status: "ahead", ahead_by: 2, behind_by: "0" } } }) });
    expect(release.ok).toBe(false);
    expect(release.reason).toMatch(/unexpected GitHub response/);
    const older = { runs: [run({ head_sha: OLDER })], jobsOf: { 1: jobs({}, OLDER) } };
    const recovery = { ...opts, ...clock(), event: "workflow_dispatch", recovery: true, intent: intent(), workflowSha: MAIN };
    const malformed = await runGate({ ...recovery, gh: fake({ ...older, compares: { [`${OLDER}...main`]: { status: "ahead", ahead_by: 2 } } }) });
    expect(malformed.ok).toBe(false);
    expect(malformed.reason).toMatch(/unexpected GitHub response/);
  });

  it("keeps deliberate recovery of an older green target working on well-formed responses", async () => {
    const older = { runs: [run({ head_sha: OLDER })], jobsOf: { 1: jobs({}, OLDER) }, marker: T, compares: { [`${OLDER}...main`]: "ahead", [`${OLDER}...${T}`]: "ahead" } };
    const recovery = { ...opts, ...clock(), event: "workflow_dispatch", recovery: true, intent: intent(), workflowSha: MAIN };
    expect(await runGate({ ...recovery, gh: fake(older) })).toMatchObject({ ok: true });
    expect(await runGate({ ...opts, ...clock(), sha: OLDER, event: "workflow_dispatch", gh: fake(older) })).toMatchObject({ ok: false });
  });

  it("re-checks with --once without waiting for CI, but retries a GitHub error at most five times", async () => {
    const failing = clock();
    const gh = fake({ fail: 99 });
    const refused = await runGate({ ...opts, ...failing, once: true, gh });
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/5 attempts in a row/);
    expect(gh.calls).toHaveLength(5);
    expect(failing.now()).toBe(4 * opts.intervalMs);
    const blip = clock();
    expect(await runGate({ ...opts, ...blip, once: true, gh: fake({ fail: 1 }) })).toMatchObject({ ok: true });
    expect(blip.now()).toBe(opts.intervalMs);
    const running = clock();
    expect(await runGate({ ...opts, ...running, once: true, gh: fake({ runs: [run({ status: "in_progress", conclusion: null })] }) })).toMatchObject({ ok: false });
    expect(running.now()).toBe(0);
  });
});

// The real script, as a process, against a local HTTP stand-in for the GitHub REST API.
function serve(handler: (url: URL, req: IncomingMessage) => unknown) {
  const seen: { url: string; auth: string | undefined }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://local");
    seen.push({ url: url.pathname + url.search, auth: req.headers.authorization });
    const body = handler(url, req);
    res.writeHead(body === undefined ? 404 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(body ?? { message: "Not Found" }));
  });
  return new Promise<{ base: string; seen: typeof seen; close: () => void }>(resolve => server.listen(0, "127.0.0.1", () => {
    resolve({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => server.close() });
  }));
}
function cli(base: string, target: string, extra: Record<string, string> = {}, flags: string[] = []) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "", GITHUB_API_URL: base, GITHUB_REPOSITORY: "o/r", GITHUB_SHA: T, GITHUB_REF: "refs/heads/main",
    GITHUB_EVENT_NAME: "push", GITHUB_RUN_ID: "999", GITHUB_TOKEN: "test-token-not-printed", RELEASE_GATE_INTERVAL_SECONDS: "0.05", RELEASE_GATE_TIMEOUT_MINUTES: "0.01", RELEASE_GATE_APPEAR_MINUTES: "0.01", ...extra,
  };
  return new Promise<{ code: number | null; out: string }>(resolve => {
    const child = spawn(process.execPath, ["scripts/require-green-release.mjs", "--target", target, ...flags], { cwd: root, env });
    let out = "";
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { out += d; });
    child.on("close", code => resolve({ code, out }));
  });
}
const api = (runs: Run[], jobList: Job[]) => (url: URL) => {
  if (url.pathname.endsWith("/actions/workflows/ci.yml/runs")) return { total_count: runs.length, workflow_runs: runs };
  if (/\/actions\/runs\/\d+\/jobs$/.test(url.pathname)) return { total_count: jobList.length, jobs: jobList };
  if (url.pathname.includes("/compare/")) return cmp("identical");
  if (url.pathname.endsWith("/actions/workflows/deploy-pages.yml/runs")) return { total_count: 0, workflow_runs: [] };
  if (url.pathname.endsWith("/contents/drizzle/deploy")) return [{ name: "0120_job_catalog.sql", path: "drizzle/deploy/0120_job_catalog.sql", sha: "m120", type: "file" }];
  if (url.pathname.includes("/contents/")) return { type: "file", sha: "same-blob" };
  return undefined; // refs/tags/api-runtime: no marker yet
};

describe("require-green-release.mjs as a process", () => {
  it("exits 0 and names the run for a fully green exact commit, sending the token without printing it", async () => {
    const s = await serve(api([run()], jobs()));
    try {
      const { code, out } = await cli(s.base, "api");
      expect(out).toContain(`RELEASE GATE PASS (api): ${T}`);
      expect(code).toBe(0);
      expect(out).not.toContain("test-token-not-printed");
      expect(s.seen.every(r => r.auth === "Bearer test-token-not-printed")).toBe(true);
      expect(s.seen.some(r => r.url.includes(`head_sha=${T}`))).toBe(true);
    } finally { s.close(); }
  });

  it("exits 1 for red CI and an unreachable API, and 75 for a run that was still going", async () => {
    const red = await serve(api([run({ conclusion: "failure" })], jobs({ "unit + component + route tests": { conclusion: "failure" } })));
    const running = await serve(api([run({ status: "in_progress", conclusion: null })], []));
    try {
      const a = await cli(red.base, "web");
      expect(a.code).toBe(1);
      expect(a.out).toContain("RELEASE GATE REFUSED (web)");
      // RELEASE-gate-still-running: a budget that expires on a run still going is not a refusal, and the run page
      // must not say it is. 75 is EX_TEMPFAIL, and the line names the elapsed wait and the run's state.
      const b = await cli(running.base, "api");
      expect(b.code).toBe(75);
      expect(b.out).toContain("RELEASE GATE STILL RUNNING (api)");
      expect(b.out).toMatch(/still running after \d+ s of its \d+ s wait/);
      expect(b.out).not.toContain("RELEASE GATE REFUSED");
      const c = await cli("http://127.0.0.1:9", "api");
      expect(c.code).toBe(1);
    } finally { red.close(); running.close(); }
  });

  it("recovers only a deliberate request: records who, what and why, and refuses a mismatch before any request", async () => {
    const s = await serve(api([run({ head_sha: OLDER, event: "push" })], jobs({}, OLDER)));
    const summary = path.join(mkdtempSync(path.join(os.tmpdir(), "gate-")), "summary.md");
    writeFileSync(summary, "");
    const recovery = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: MAIN, GITHUB_ACTOR: "owner-login", GITHUB_STEP_SUMMARY: summary, RECOVERY_SYSTEM: "api", RECOVERY_COMMIT: OLDER, RECOVERY_CONFIRM: OLDER, RECOVERY_REASON: "API errors `after` release\nline two" };
    try {
      const ok = await cli(s.base, "api", recovery, ["--recovery"]);
      expect(ok.out).toContain(`RELEASE GATE PASS (api recovery): ${OLDER}`);
      expect(ok.code).toBe(0);
      const record = readFileSync(summary, "utf8");
      for (const part of ["owner-login", OLDER, MAIN, "API errors 'after' release line two"]) expect(record).toContain(part);
      const before = s.seen.length;
      const refused = await cli(s.base, "api", { ...recovery, RECOVERY_CONFIRM: T }, ["--recovery"]);
      expect(refused.code).toBe(1);
      expect(refused.out).toMatch(/confirmation/);
      expect(s.seen.length).toBe(before);
    } finally { s.close(); }
  });

  it("refuses a stale rerun whose compare response is missing a count, as a real process", async () => {
    const base = api([run()], jobs());
    const s = await serve(url => {
      if (url.pathname.endsWith("/git/ref/tags/api-runtime")) return { ref: "refs/tags/api-runtime", object: { type: "commit", sha: NEWER } };
      if (url.pathname.endsWith(`/compare/${T}...${NEWER}`)) return { status: "ahead", ahead_by: 3 };
      return base(url);
    });
    try {
      const { code, out } = await cli(s.base, "api");
      expect(out).toContain("RELEASE GATE REFUSED (api)");
      expect(out).toMatch(/unexpected GitHub response/);
      expect(code).toBe(1);
    } finally { s.close(); }
  });

  it("judges RELEASE_TARGET_SHA when it is a full commit", async () => {
    const s = await serve(api([run({ head_sha: NEWER })], jobs({}, NEWER)));
    try {
      const { code, out } = await cli(s.base, "api", { RELEASE_TARGET_SHA: NEWER });
      expect(code).toBe(0);
      expect(out).toContain(`RELEASE GATE PASS (api): ${NEWER}`);
      expect(s.seen.some(r => r.url.includes(`head_sha=${NEWER}`))).toBe(true);
    } finally { s.close(); }
  });

  it("falls back to GITHUB_SHA when RELEASE_TARGET_SHA is empty or not a full commit", async () => {
    const s = await serve(api([run()], jobs()));
    try {
      for (const unresolved of ["", "not-a-commit", "e".repeat(39), "e".repeat(41)]) {
        const { code, out } = await cli(s.base, "api", { RELEASE_TARGET_SHA: unresolved });
        expect(code).toBe(0);
        expect(out).toContain(`RELEASE GATE PASS (api): ${T}`);
      }
    } finally { s.close(); }
  });

  it("keeps a recovery on RECOVERY_COMMIT and its schema comparison on GITHUB_SHA when RELEASE_TARGET_SHA is set", async () => {
    const base = api([run({ head_sha: OLDER, event: "push" })], jobs({}, OLDER));
    // If the gate compared the schema against RELEASE_TARGET_SHA, this different contract would refuse it.
    const s = await serve(url => (url.searchParams.get("ref") === NEWER ? { type: "file", sha: "different-schema" } : base(url)));
    const summary = path.join(mkdtempSync(path.join(os.tmpdir(), "gate-")), "summary.md");
    writeFileSync(summary, "");
    const recovery = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: T, RELEASE_TARGET_SHA: NEWER, GITHUB_ACTOR: "owner-login", GITHUB_STEP_SUMMARY: summary, RECOVERY_SYSTEM: "api", RECOVERY_COMMIT: OLDER, RECOVERY_CONFIRM: OLDER, RECOVERY_REASON: "schema comparison" };
    try {
      const ok = await cli(s.base, "api", recovery, ["--recovery"]);
      expect(ok.code).toBe(0);
      expect(ok.out).toContain(`RELEASE GATE PASS (api recovery): ${OLDER}`);
      expect(s.seen.some(r => r.url.includes("/contents/") && r.url.includes(`ref=${T}`))).toBe(true);
      expect(s.seen.some(r => r.url.includes(`ref=${NEWER}`))).toBe(false);
    } finally { s.close(); }
  });

  it("exits 1 without a target or a commit", async () => {
    const s = await serve(api([run()], jobs()));
    try {
      expect((await cli(s.base, "")).code).toBe(1);
      expect((await cli(s.base, "api", { GITHUB_SHA: "" })).code).toBe(1);
    } finally { s.close(); }
  });
});

// Workflow structure: a minimal reader for the two deploy workflows (no YAML dependency).
type Step = { name: string; body: string[] };
function workflow(file: string) {
  const text = readFileSync(path.join(root, ".github/workflows", file), "utf8");
  const lines = text.split("\n");
  const jobs = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of lines.slice(lines.indexOf("jobs:") + 1)) {
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) { current = []; jobs.set(key[1], current); continue; }
    if (/^\S/.test(line)) break;
    if (current) current.push(line);
  }
  const needs = (job: string) => (jobs.get(job) ?? []).find(l => /^ {4}needs:/.test(l))?.replace(/^ {4}needs:\s*/, "").replace(/[[\]\s]/g, "").split(",").filter(Boolean) ?? [];
  const steps = (job: string): Step[] => {
    const out: Step[] = [];
    for (const line of jobs.get(job) ?? []) {
      if (/^ {6}- /.test(line)) out.push({ name: /name:\s*(.+)$/.exec(line)?.[1] ?? line.trim(), body: [line] });
      else if (out.length && /^ {8}/.test(line)) out[out.length - 1].body.push(line);
    }
    return out;
  };
  return { text, jobs, needs, steps };
}
const has = (step: Step, pattern: RegExp) => step.body.some(l => pattern.test(l));
// A production write is a wrangler COMMAND, not any mention of the word: the "Build web app" step carries a
// comment saying the server half of a switch "lives in wrangler.jsonc", and matching that called the build a
// production step and failed "no production step before the re-check" on a workflow that was correct. A comment
// is not a write.
const PRODUCTION = /npx wrangler|wrangler deploy|wrangler pages deploy|deploy-cloudflare-gated|apply-deploy-migrations|git push -f origin refs\/tags\/api-runtime|gh api --method PATCH .*git\/refs\/tags\/api-runtime/;
const RECHECK = (target: string) => target === "web"
  ? /^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/require-green-release\.mjs" --target web --once$/
  : /^ {8}run: node scripts\/require-green-release\.mjs --target api --once$/;

describe.each([
  { file: "deploy-api.yml", target: "api", sideJobs: ["migrate-db", "deploy"] },
  { file: "deploy-pages.yml", target: "web", sideJobs: ["deploy"] },
])("$file", ({ file, target, sideJobs }) => {
  const wf = workflow(file);

  it("has a waiting release gate that every production job depends on", () => {
    const gate = wf.steps("release-gate");
    expect(gate.some(s => has(s, new RegExp(`node scripts/require-green-release\\.mjs --target ${target}\\s*$`)))).toBe(true);
    expect(gate.some(s => has(s, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/))).toBe(true);
    // DEPLOY-tip-only: in deploy-api.yml the gate itself waits on the read-only pre-gate job that decides whether this
    // run is still the tip; every other workflow keeps an empty needs here.
    expect(wf.needs("release-gate")).toEqual(file === "deploy-api.yml" ? ["resolve-target"] : []);
    const reaches = (job: string, seen = new Set<string>()): boolean => wf.needs(job).some(n => n === "release-gate" || (!seen.has(n) && seen.add(n) && reaches(n, seen)));
    // DEPLOY-tip-only: resolve-target runs BEFORE the gate by design - it only reads the tip of main and the deployed
    // commit from /api/health, and it is what decides whether the gate runs at all. It is held to the same intent from
    // the other side: read-only permissions, and no production command anywhere in it.
    const preGate = "resolve-target";
    // DEPLOY-red-fallback-loud (#5879): red-fallback-check is a read-only diagnostic job that must NOT depend on
    // the release gate (the last-green deploy still finishes); held from the other side: needs resolve-target,
    // read-only permissions and no production command.
    const diagnostic = "red-fallback-check";
    // DEPLOY-requested-vs-resolved witness (owner, 1 Jan 2027, ruling on PR #7849): verdict-witness is a reader
    // dispatcher after the deploy - it runs whatever the deploy did (shipped, skipped, refused, cancelled), holds
    // no production command, and never decides whether anything deploys. Held from the other side: it depends
    // on deploy and its only step raises the separate Deploy API verdict workflow.
    const verdictWitness = "verdict-witness";
    const apiWorkflow = file === "deploy-api.yml";
    if (apiWorkflow) {
      expect(wf.jobs.has(preGate)).toBe(true);
      const preGateLines = (wf.jobs.get(preGate) ?? []).join("\n");
      expect(preGateLines).toContain("contents: read");
      expect(preGateLines).not.toContain("contents: write");
      for (const s of wf.steps(preGate)) expect(has(s, PRODUCTION)).toBe(false);
      expect(wf.jobs.has(diagnostic)).toBe(true);
      expect(wf.needs(diagnostic)).toEqual([preGate]);
      const diagnosticLines = (wf.jobs.get(diagnostic) ?? []).join("\n");
      expect(diagnosticLines).toContain("permissions: {}");
      for (const s of wf.steps(diagnostic)) expect(has(s, PRODUCTION)).toBe(false);
      expect(wf.jobs.has(verdictWitness)).toBe(true);
      expect(wf.needs(verdictWitness)).toEqual(["deploy"]);
      const verdictWitnessLines = (wf.jobs.get(verdictWitness) ?? []).join("\n");
      expect(verdictWitnessLines).toContain("if: always()");
      expect(verdictWitnessLines).toContain("gh workflow run deploy-verdict.yml");
      // Run 53192209234's verdict-witness log (1 Jan 2027): without a checkout gh answers "failed to run git:
      // fatal: not a git repository" and raises no verdict run, while continue-on-error keeps the job green. The
      // dispatch must carry GH_REPO so the repo context never depends on a working tree this job does not have.
      expect(verdictWitnessLines).toContain("GH_REPO: ${{ github.repository }}");
      expect(verdictWitnessLines).toContain("continue-on-error: true");
      for (const s of wf.steps(verdictWitness)) expect(has(s, PRODUCTION)).toBe(false);
    }
    for (const job of wf.jobs.keys()) {
      // DEPLOY-journeys-gate (31 Dec 2026): journey-gate is a pre-deploy job like resolve-target - it runs before
      // the release gate, reads only the resolved target, and holds no production command (pinned below).
      // DEPLOY-journeys-gate-decision (31 Dec 2026): gate-decision is the same shape one step later - it reads the
      // gate's verdict and the resolver's two shas and publishes what the deploy should ship. It is read-only, holds
      // no production command, and exists because the deploy cannot depend on a job that is skipped when the tip is
      // already the target. What it must NOT become is a way around the release gate: the deploy still reaches the
      // gate through migrate-db, which is what the assertion below keeps true.
      if (job === "release-gate" || (apiWorkflow && (job === preGate || job === diagnostic || job === "journey-gate" || job === "gate-decision" || job === verdictWitness))) continue;
      expect(reaches(job)).toBe(true);
    }
  });

  it("re-checks right before each production step in the same job, with no way around it", () => {
    for (const job of sideJobs) {
      const steps = wf.steps(job);
      const recheck = steps.findIndex(s => has(s, RECHECK(target)));
      expect(recheck).toBeGreaterThanOrEqual(0);
      const production = steps.map((s, i) => (has(s, PRODUCTION) ? i : -1)).filter(i => i >= 0);
      expect(production.length).toBeGreaterThan(0);
      for (const i of production) expect(i).toBeGreaterThan(recheck);
      const condition = steps[recheck].body.find(l => /^ {8}if:/.test(l));
      for (const i of production) expect(steps[i].body.find(l => /^ {8}if:/.test(l))).toBe(condition);
    }
    for (const job of wf.jobs.keys()) {
      const lines = wf.jobs.get(job) ?? [];
      const conditions = lines.filter(l => /^ {4}if:/.test(l));
      if (file === "deploy-api.yml" && job === "migrate-db") {
        expect(conditions).toEqual(["    if: needs.source-retirement.outputs.mode == 'normal'"]);
      } else if (file === "deploy-api.yml" && job === "resolve-target") {
        // DEPLOY-on-ci-completion (20 Dec 2026): a CI run that concluded anything but success must not
        // start a deploy at all. This is the opposite of a bypass - it refuses earlier than the release
        // gate can - and it is the only condition this job carries.
        expect(conditions).toEqual(["    if: github.event_name != 'workflow_run' || github.event.workflow_run.conclusion == 'success'"]);
      } else if (file === "deploy-api.yml" && job === "release-gate") {
        // DEPLOY-tip-only: the gate itself is skipped when production already carries the resolved target, so a stale
        // queued run costs seconds instead of a full build. DEPLOY-noop-is-not-a-deploy (21 Dec 2026): a dispatched
        // run obeys the same decision - the dispatch exemption that used to sit here is what let five runs build the
        // commit production already served and report success.
        // DEPLOY-served-is-not-a-target (owner, 28 Dec 2026): a resolved target production already serves stops
        // before the build, the gate reads or the production steps (8570365dca).
        expect(conditions).toEqual(["    if: needs.resolve-target.outputs.is_tip == 'true' && needs.resolve-target.outputs.target != needs.resolve-target.outputs.live"]);
      } else if (file === "deploy-api.yml" && job === "deploy") {
        // DEPLOY-noop-is-not-a-deploy (21 Dec 2026): the deploy job carried no condition, so a dispatched run whose
        // resolve-target had already decided production was current still deployed - the same commit, again.
        // DEPLOY-journeys-gate (31 Dec 2026): it also requires a decision that did not refuse. The decision job is the
        // one place that knows whether the gate tested main's tip and passed, and a refusal there is what stops a
        // deploy of broken code - so the condition names it rather than trusting the job order.
        expect(conditions).toEqual(["    if: needs.resolve-target.outputs.is_tip == 'true'"]);
      } else if (file === "deploy-api.yml" && job === "gate-decision") {
        // DEPLOY-journeys-gate (31 Dec 2026): `always()` is load-bearing, not decoration. A gate that was cancelled or
        // skipped concludes neither success nor failure, and without `always()` this job would be skipped too - which
        // would leave the deploy job's `result == 'success'` requirement failing for the wrong reason and, worse,
        // leave a cancelled gate with no decision recorded at all. It runs whatever the gate did, and refuses.
        expect(conditions).toEqual(["    if: always() && needs.resolve-target.outputs.is_tip == 'true'"]);
      } else if (file === "deploy-api.yml" && job === "journey-gate") {
        // DEPLOY-journeys-gate (31 Dec 2026): the gate only runs when this run owes a deploy, so a dispatched run
        // with nothing to ship never spends ten minutes testing an image it will not push.
        // DEPLOY-journeys-gate-on-the-tip (31 Dec 2026): it also stops when the resolver's target already IS main's
        // tip. That is the case where there is nothing newer to test - the commit the deploy would ship is the commit
        // CI journeyed - and it is the reason the deploy cannot depend on this job: a skipped gate would skip it.
        expect(conditions).toEqual(["    if: needs.resolve-target.outputs.is_tip == 'true' && needs.resolve-target.outputs.tip != needs.resolve-target.outputs.target"]);
      } else if (file === "deploy-api.yml" && job === "red-fallback-check") {
        // DEPLOY-red-fallback-loud (#5879): the diagnostic fails the workflow conclusion only when a red main left
        // more than one first-parent merge unshipped; it never gates or cancels the deploy jobs.
        expect(conditions).toEqual(["    if: needs.resolve-target.outputs.fallback_red == 'true'"]);
      } else if (file === "deploy-api.yml" && job === "verdict-witness") {
        // DEPLOY-requested-vs-resolved witness (owner, 1 Jan 2027, ruling on PR #7849): `always()` is the point - the
        // reader must be raised for a run whose deploy was skipped, refused or cancelled, not only for a shipped one,
        // and carries no production step.
        expect(conditions).toEqual(["    if: always()"]);
      } else expect(conditions).toEqual([]);
      expect(lines.some(l => /^ {4}continue-on-error/.test(l))).toBe(false);
      for (const s of wf.steps(job)) if (has(s, /require-green-release|wrangler|apply-deploy-migrations|deploy-cloudflare/)) expect(has(s, /continue-on-error/)).toBe(false);
    }
  });

  it("keeps manual recovery and lets the gate read Actions", () => {
    expect(wf.text).toMatch(/^ {2}workflow_dispatch:/m);
    // The gate must be able to read this commit's CI runs. DEPLOY-supersede-queued needs actions: write
    // on deploy-api.yml, which includes the read; every other workflow keeps actions: read.
    expect(wf.text).toMatch(/^permissions:\n(?: {2}.+\n)*? {2}actions: (?:read|write)$/m);
  });
});

describe("deploy-api.yml release target", () => {
  const wf = workflow("deploy-api.yml");

  it("passes the resolved target to all three gate invocations and leaves GITHUB_SHA to the workflow", () => {
    const gates = [...wf.jobs.keys()].flatMap(job => wf.steps(job).filter(s => has(s, /require-green-release\.mjs --target api/)).map(s => ({ job, s })));
    expect(gates.map(({ job, s }) => `${job}: ${s.name}`)).toEqual([
      "release-gate: Require green CI on this exact commit",
      "migrate-db: Re-check green CI before migrating",
      "deploy: Re-check green CI before deploying",
    ]);
    for (const { job, s } of gates) {
      const producer = job === "migrate-db" ? "source-retirement" : "resolve-target";
      expect(has(s, new RegExp(`^ {10}RELEASE_TARGET_SHA: \\$\\{\\{ needs\\.${producer}\\.outputs\\.target \\}\\}$`))).toBe(true);
      expect(has(s, /^\s+GITHUB_SHA:/)).toBe(false);
    }
    // GitHub Actions exposes outputs only through direct needs. migrate-db already needs source-retirement,
    // which resolves the target, so that job publishes it without adding a dependency edge to migrate-db.
    const sourceJob = (wf.jobs.get("source-retirement") ?? []).join("\n");
    expect(sourceJob).toContain("      target: ${{ steps.before.outputs.target }}");
    const before = wf.steps("source-retirement").find(s => s.name === "- id: before");
    expect(before && has(before, /^ {10}HEAD_SHA: \$\{\{ needs\.resolve-target\.outputs\.target \}\}$/)).toBe(true);
    expect(before && has(before, /echo "target=\$HEAD_SHA" >> "\$GITHUB_OUTPUT"/)).toBe(true);
  });
});

describe("deploy-api.yml runtime marker", () => {
  const wf = workflow("deploy-api.yml");

  it("moves api-runtime through the REST ref update so a workflow-file change cannot refuse the push", () => {
    const marker = wf.steps("deploy").find(s => s.name === "Update deployed runtime marker");
    expect(marker).toBeTruthy();
    expect(has(marker!, /gh api --method PATCH "repos\/\$GITHUB_REPOSITORY\/git\/refs\/tags\/api-runtime"/)).toBe(true);
    expect(has(marker!, /-f sha="\$\{\{ needs\.resolve-target\.outputs\.target \}\}"/)).toBe(true);
    expect(has(marker!, /-F force=true/)).toBe(true);
    expect(has(marker!, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/)).toBe(true);
    expect(has(marker!, /git push|git tag -f/)).toBe(false);
  });
});

describe("deploy-api.yml migrations", () => {
  it("apply only after the release gate passed, never merely before the deploy job", () => {
    const wf = workflow("deploy-api.yml");
    // DEPLOY-newest-tested: every job that reads resolve-target's output must need it. migrate-db reads the
    // same target through source-retirement, which it already needs.
    expect(wf.needs("migrate-db")).toEqual(["release-gate", "source-retirement", "reviewer-reset-preflight"]);
    expect(wf.needs("reviewer-reset-preflight")).toEqual(["release-gate"]);
    expect(wf.needs("source-retirement")).toEqual(["release-gate", "resolve-target"]);
    // DEPLOY-journeys-gate-decision (31 Dec 2026): the deploy waits on the decision job, not on the gate. Three
    // separate assertions, each able to fail on its own, because they are three different ways to lose the property:
    //   1. the deploy's needs name the decision job - drop it and the deploy runs on whatever the gate did;
    //   2. the decision job's needs name the gate - drop it and the decision has no verdict to read and silently
    //      falls to its no-verdict branch, which refuses, so the failure is loud but the gate is bypassed;
    //   3. the deploy's condition refuses on a refusal - drop it and a refusal still ships.
    // REVERT-journeys-gate (owner, 31 Dec 2026): the gate is off the deploy path, so the deploy waits on the release
    // chain and the resolver again - the dependency list it had before the gate, and the property this test is for:
    // nothing reaches production without passing the release gate chain first. The gate's own pins moved with it.
    expect(wf.needs("deploy")).toEqual(["migrate-db", "resolve-target"]);
    expect((wf.jobs.get("deploy") ?? []).join("\n")).not.toContain("gate-decision");
  });
  it("keeps the cleanup preflight read-only and permits no skipped-gate production fallback", () => {
    const wf = workflow("deploy-api.yml");
    const preflight = (wf.jobs.get("source-retirement") ?? []).join("\n");
    expect(preflight).toContain("    permissions:\n      contents: read");
    expect(preflight).not.toMatch(/secrets\.|continue-on-error:|always\(\)/);
    expect(preflight).toContain('run: node scripts/classify-source-retirement.mjs >> "$GITHUB_OUTPUT"');
    const migrate = wf.jobs.get("migrate-db") ?? [];
    expect(migrate.filter(l => /^ {4}if:/.test(l))).toEqual(["    if: needs.source-retirement.outputs.mode == 'normal'"]);
    // DEPLOY-noop-is-not-a-deploy (21 Dec 2026): the deploy job's only condition is the resolve-target decision,
    // never a skipped gate: a run that owes nothing must not reach production, and one that owes something must not
    // be blocked by anything but that decision.
    // DEPLOY-journeys-gate-decision (31 Dec 2026): the condition now also requires the decision not to have refused.
    // It still names no fallback: there is no branch here that deploys when the gate could not run, which is the
    // property this assertion was written for and the one the 31 Dec policy restated.
    expect((wf.jobs.get("deploy") ?? []).filter(l => /^ {4}if:/.test(l))).toEqual(["    if: needs.resolve-target.outputs.is_tip == 'true'"]);
  });
});

describe("rollback.yml: deliberate API recovery", () => {
  const wf = workflow("rollback.yml");
  const inputs = wf.text.slice(wf.text.indexOf("    inputs:"), wf.text.indexOf("\nconcurrency:"));
  const recover = wf.steps("recover-api");
  const at = (pattern: RegExp) => recover.findIndex(s => has(s, pattern));

  it("is dispatch-only and asks for the system, the full commit twice and a reason", () => {
    expect(wf.text).toMatch(/^on:\n {2}workflow_dispatch:\n/m);
    expect(wf.text).not.toMatch(/^ {2}(push|pull_request|pull_request_target|schedule|workflow_run|workflow_call):/m);
    for (const name of ["target", "commit", "confirm", "reason"]) expect(inputs).toMatch(new RegExp(`\\n {6}${name}:\\n(?: {8}.+\\n)*? {8}required: true\\n`));
    // D-248 (4): the option set is exact and in declared order, so a fourth option or a
    // reordered one that skips this pin still fails.
    expect(inputs).toMatch(/ {8}options:\n {10}- api\n {10}- all\n {10}- web\n(?! {10}- )/);
  });

  it("waits in the API deploy queue and lets the gate read Actions", () => {
    expect(wf.text).toMatch(/^concurrency:\n {2}group: deploy-api\n {2}cancel-in-progress: false$/m);
    // The gate must be able to read this commit's CI runs. DEPLOY-supersede-queued needs actions: write
    // on deploy-api.yml, which includes the read; every other workflow keeps actions: read.
    expect(wf.text).toMatch(/^permissions:\n(?: {2}.+\n)*? {2}actions: (?:read|write)$/m);
  });

  // Finding on #876 (D-248 mapping): each leg enters its own gate as its own system. The API
  // gate is API-only, so a target: all dispatch must still hand it "api"; handing it "all"
  // makes the gate refuse its own request before any job starts.
  it("feeds each recovery leg its own system, so target: all reaches both gates", () => {
    expect(recoveryProblem({ system: "all", commit: T, confirm: T, reason: "drill" })).toMatch(/only the API has a recovery job/);
    const gate = wf.steps("recovery-gate");
    const apiGate = gate.find(s => has(s, /node scripts\/require-green-release\.mjs --target api --recovery\s*$/));
    const webGate = gate.find(s => has(s, /node scripts\/rollbackTarget\.mjs web-gate\s*$/));
    expect(apiGate && has(apiGate, /^ {10}RECOVERY_SYSTEM: api$/)).toBe(true);
    expect(webGate && has(webGate, /^ {10}RECOVERY_SYSTEM: \$\{\{ inputs\.target \}\}$/)).toBe(true);
    const apiRecheck = recover.find(s => has(s, /node trusted\/scripts\/require-green-release\.mjs --target api --recovery --once/));
    expect(apiRecheck && has(apiRecheck, /^ {10}RECOVERY_SYSTEM: api$/)).toBe(true);
    const webRecheck = wf.steps("rollback-web").find(s => has(s, /node scripts\/rollbackTarget\.mjs web-gate\s*$/));
    expect(webRecheck && has(webRecheck, /^ {10}RECOVERY_SYSTEM: \$\{\{ inputs\.target \}\}$/)).toBe(true);
    for (const s of [...wf.jobs.keys()].flatMap(job => wf.steps(job))) {
      if (has(s, /require-green-release\.mjs --target api/)) expect(has(s, /RECOVERY_SYSTEM: \$\{\{ inputs\.target \}\}/)).toBe(false);
    }
  });

  it("validates the request with the workflow's own code before the older target is ever checked out", () => {
    expect([...wf.jobs.keys()]).toEqual(["recovery-gate", "recover-api", "rollback-web"]);
    expect(wf.needs("recovery-gate")).toEqual([]);
    expect(wf.needs("recover-api")).toEqual(["recovery-gate", "rollback-web"]);
    expect(wf.needs("rollback-web")).toEqual(["recovery-gate"]);
    const gate = wf.steps("recovery-gate");
    expect(gate.some(s => has(s, /^ {10}ref:/))).toBe(false);
    expect(gate.some(s => has(s, /run: node scripts\/require-green-release\.mjs --target api --recovery\s*$/))).toBe(true);
    expect(gate.some(s => has(s, /run: node scripts\/rollbackTarget\.mjs web-gate\s*$/))).toBe(true);
    const trusted = at(/path: trusted/);
    const target = at(/ref: \$\{\{ inputs\.commit \}\}/);
    expect(trusted).toBeGreaterThanOrEqual(0);
    expect(has(recover[trusted], /^ {10}ref:/)).toBe(false);
    expect(has(recover[target], /path: target/)).toBe(true);
    for (const s of recover) if (has(s, /require-green-release|deploy-cloudflare-gated|verify-cloudflare-container-release/)) expect(has(s, /trusted\/scripts\//)).toBe(true);
  });

  it("never lets the older target's install or build reach the GitHub token", () => {
    const all = [...wf.jobs.keys()].flatMap(job => wf.steps(job));
    for (const s of all) if (has(s, /actions\/checkout@/)) expect(has(s, /persist-credentials: false/)).toBe(true);
    const tokened = all.filter(s => has(s, /secrets\.GITHUB_TOKEN/)).map(s => s.name);
    expect(tokened).toEqual([
      "Require a deliberate request and green CI on the recovery target",
      "Require a deliberate request and green CI on the web recovery target",
      "Re-check the recovery target",
      "Move the runtime marker to the target",
      "Re-check the web recovery target",
    ]);
    expect(wf.text).not.toMatch(/git push/);
  });

  it("re-checks before the first production write, deploys and verifies the target SHA, then moves the marker, with no migrations", () => {
    const recheck = at(/node trusted\/scripts\/require-green-release\.mjs --target api --recovery --once/);
    const deploy = at(/deploy-cloudflare-gated\.sh/);
    const verify = at(/verify-cloudflare-container-release\.sh/);
    const marker = at(/git\/refs\/tags\/api-runtime/);
    expect(recheck).toBeGreaterThanOrEqual(0);
    expect([recheck < deploy, deploy < verify, verify < marker]).toEqual([true, true, true]);
    for (const i of [deploy, verify, marker]) {
      expect(recover[i].body.some(l => /^ {8}if:/.test(l))).toBe(false);
      expect(has(recover[i], /EXPECTED_SHA: \$\{\{ inputs\.commit \}\}/)).toBe(true);
    }
    expect(wf.text).not.toMatch(/apply-deploy-migrations|MYSQL_PWD|NEWDB_PASSWORD|npx wrangler deploy/);
  });

  it("never puts a dispatch input into a shell command", () => {
    for (const job of wf.jobs.keys()) for (const s of wf.steps(job)) {
      const runAt = s.body.findIndex(l => /^ {8}run:/.test(l));
      if (runAt >= 0) expect(s.body.slice(runAt).join("\n")).not.toMatch(/\$\{\{\s*(inputs|github\.event\.inputs)\./);
    }
  });

  it("recovers the web from the trusted checkout with the gate, build, deploy and verify Deploy Web uses", () => {
    const web = wf.steps("rollback-web");
    const at = (pattern: RegExp) => web.findIndex(s => has(s, pattern));
    const trusted = at(/path: trusted/);
    const target = at(/ref: \$\{\{ inputs\.commit \}\}/);
    expect(trusted).toBeGreaterThanOrEqual(0);
    expect(target).toBeGreaterThan(trusted);
    expect(has(web[trusted], /^ {10}ref:/)).toBe(false);
    expect(has(web[target], /path: target/)).toBe(true);
    // Every control script runs from the trusted commit, never the older target's own copy.
    const scripts = web.filter(s => has(s, /rollbackTarget\.mjs/));
    expect(scripts.map(s => s.name)).toEqual(["Re-check the web recovery target", "Verify the live web is the target"]);
    for (const s of scripts) expect(has(s, /working-directory: trusted/)).toBe(true);
    const gate = at(/node scripts\/rollbackTarget\.mjs web-gate/);
    const build = at(/VITE_GIT_COMMIT_SHA: \$\{\{ inputs\.commit \}\}/);
    const deploy = at(/npx wrangler pages deploy dist\/public --project-name skipwait --branch main/);
    const verify = at(/node scripts\/rollbackTarget\.mjs verify-web/);
    expect([gate, build, deploy, verify].every(i => i >= 0)).toBe(true);
    expect([gate < deploy, deploy < verify]).toEqual([true, true]);
    // The build carries the target SHA, so the live page can prove which release it is.
    expect(has(web[build], /pnpm build/)).toBe(true);
    expect(has(web[gate], /^ {8}if:/)).toBe(false);
    // No migration, no container deploy, no runtime tag: the web leg touches the web only.
    expect(web.some(s => has(s, /apply-deploy-migrations|MYSQL_PWD|npx wrangler deploy|api-runtime/))).toBe(false);
  });

  it("runs the web leg in the web deploy queue, alone, and before the API leg when both are asked for", () => {
    const web = wf.jobs.get("rollback-web") ?? [];
    expect(web).toContain("    concurrency:");
    expect(web).toContain("      group: deploy-pages");
    expect(web).toContain("      cancel-in-progress: false");
    expect(web.some(l => /^ {4}if: .*inputs\.target != 'api'/.test(l))).toBe(true);
    const api = wf.jobs.get("recover-api") ?? [];
    expect(api.some(l => /^ {4}if: .*inputs\.target != 'web'/.test(l))).toBe(true);
    expect(api.some(l => /needs\.rollback-web\.result == 'success'/.test(l))).toBe(true);
    // The job-level web queue leaves the workflow-level API queue pin true.
    expect(wf.text).toMatch(/^concurrency:\n {2}group: deploy-api\n {2}cancel-in-progress: false$/m);
  });
});

describe("workflow YAML", () => {
  it.each(["deploy-api.yml", "deploy-pages.yml", "rollback.yml"])("%s has no one-line run: command that YAML would misread", file => {
    // A plain scalar holding ": " or " #" is a YAML error or a silent truncation; the line reader above would not notice.
    for (const line of workflow(file).text.split("\n")) {
      const value = /^\s+run: (?![|>])(.*)$/.exec(line)?.[1];
      if (value && !/^(['"]).*\1$/.test(value)) expect(value).not.toMatch(/: | #/);
    }
  });
});

describe("require-green-release: every read is bounded", () => {
  // A gate that can hang makes a green board meaningless: on 20 Dec 2026 the API release gate sat in its
  // single step for sixteen minutes on a commit whose CI was green. These pin the client's bounds.
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;
  const bad = (status: number) => ({ ok: false, status, json: async () => ({}) }) as unknown as Response;

  it("retries a server error and succeeds", async () => {
    const answers = [bad(502), ok({ status: "identical", ahead_by: 0, behind_by: 0 })];
    const client = gitHubClient({ apiUrl: "https://api", repo: "o/r", token: "t", fetchImpl: (async () => answers.shift()) as never, sleep: async () => {} });
    await expect(client.compare("a", "b")).resolves.toMatchObject({ status: "identical" });
  });

  it("gives up after three attempts and says so, rather than waiting", async () => {
    const client = gitHubClient({ apiUrl: "https://api", repo: "o/r", token: "t", fetchImpl: (async () => bad(500)) as never, sleep: async () => {} });
    await expect(client.compare("a", "b")).rejects.toThrow(/gave up after 3 attempts reading \/compare/);
  });

  it("does not retry an answer it will never get differently", async () => {
    let calls = 0;
    const client = gitHubClient({ apiUrl: "https://api", repo: "o/r", token: "t", fetchImpl: (async () => { calls += 1; return bad(401); }) as never, sleep: async () => {} });
    await expect(client.compare("a", "b")).rejects.toThrow(/HTTP 401/);
    expect(calls).toBe(1);
  });

  it("treats a 404 on the tag read as an answer, and a 500 as retryable", async () => {
    const seen: string[] = [];
    const client = gitHubClient({
      apiUrl: "https://api", repo: "o/r", token: "t", sleep: async () => {},
      fetchImpl: (async (url: string) => { seen.push(String(url)); return String(url).includes("/git/ref/tags/") ? bad(404) : bad(500); }) as never,
    });
    await expect(client.apiRuntimeMarker()).resolves.toBeNull();
    expect(seen).toHaveLength(1);
  });
});

describe("require-green-release: a renamed job is a refusal, not a wait", () => {
  // A completed run never gains a job. If the gate's required names and the workflow's job names drift apart,
  // waiting cannot fix it - on 20 Dec 2026 the CI workflow was re-sharded and renamed repeatedly in one night.
  const run = { id: 1, name: "CI", path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: T, status: "completed", conclusion: "success", run_attempt: 1 };
  const job = (name: string): Job => ({ name, status: "completed", conclusion: "success", head_sha: T });

  it("refuses at once and prints the names it wanted against the names it found", () => {
    const jobs = [job("typecheck"), job("production build"), job("unit tests (shard 1/4)"), job("e2e journeys (shard 1/4)")];
    const verdict = ciVerdict({ sha: T, runs: [run], jobsByRun: new Map([[1, jobs]]) });
    expect(verdict.state).toBe("red");
    expect(verdict.reason).toContain('no "unit + component + route tests" job');
    expect(verdict.reason).toContain("required: typecheck, unit + component + route tests, production build");
    expect(verdict.reason).toContain("found: e2e journeys (shard 1/4), production build, typecheck, unit tests (shard 1/4)");
  });

  it("still waits for a job that exists and is running", () => {
    const jobs = [job("typecheck"), job("production build"), { name: "unit + component + route tests", status: "in_progress", conclusion: null, head_sha: T }];
    expect(ciVerdict({ sha: T, runs: [run], jobsByRun: new Map([[1, jobs]]) }).state).toBe("pending");
  });
});

describe("require-green-release: the CI-completion trigger releases", () => {
  // DEPLOY-on-ci-completion (20 Dec 2026): deploy-api.yml starts when CI completes on main. The gate refused
  // every one of those runs ("a workflow_run run never releases"), which is why nothing shipped after the push
  // trigger was removed. A workflow_run on CI success is the strongest form of the gate's own condition.
  const sha = T;
  it("accepts a run started by CI completing on main", () => {
    expect(contextProblem({ sha, ref: "refs/heads/main", event: "workflow_run", target: "api" })).toBeNull();
  });

  it("still refuses any other trigger, and still refuses a run off main", () => {
    expect(contextProblem({ sha, ref: "refs/heads/main", event: "schedule", target: "api" })).toMatch(/never releases/);
    expect(contextProblem({ sha, ref: "refs/heads/some-branch", event: "workflow_run", target: "api" })).toMatch(/releases run from main only/);
  });

  it("does not treat a workflow_run as evidence of a commit's CI", () => {
    const run = { id: 9, name: "Deploy API", path: ".github/workflows/deploy-api.yml", event: "workflow_run", head_branch: "main", head_sha: sha, status: "completed", conclusion: "success", run_attempt: 1 };
    expect(ciVerdict({ sha, runs: [run], jobsByRun: new Map() }).state).toBe("missing");
  });
});

describe("a commit whose own CI never reached a verdict is released on the same tree", () => {
  // 21 Dec 2026: three deploys were refused across both surfaces because each commit's only CI run was
  // cancelled by the next push. The tree is the bytes that ship, so a green run of a different commit on the
  // identical tree is the evidence the gate was missing. It may only ever replace "nothing tested this
  // commit": a red, failed, missing or running run still refuses or waits exactly as before.
  const evaluate = (gh: ReturnType<typeof fake>) => evaluateRelease({ gh, sha: T, target: "api", runId: "999" });
  const cancelled = (id = 11) => run({ id, conclusion: "cancelled" });
  const greenRun = (extra: Partial<Run> = {}) => run({ id: 12, head_sha: NEWER, ...extra });

  it("passes on a green run of another commit with the identical tree, naming the run and the tested commit", async () => {
    const gh = fake({ runs: [cancelled()], trees: { [T]: "tree-1", [NEWER]: "tree-1" }, greenRuns: [greenRun()], jobsOf: { 12: jobs({}, NEWER) } });
    const v = await evaluate(gh);
    expect(v.state).toBe("green");
    expect(v.reason).toContain("CI run 12");
    expect(v.reason).toContain(NEWER);
    expect(v.reason).toContain("tree-1");
    expect(v.reason).toContain("byte-identical");
  });

  it("refuses when the identical tree's green run has a failed job", async () => {
    const gh = fake({
      runs: [cancelled()],
      trees: { [T]: "tree-1", [NEWER]: "tree-1" },
      greenRuns: [greenRun()],
      jobsOf: { 12: jobs({ "unit + component + route tests": { conclusion: "failure" } }, NEWER) },
    });
    const v = await evaluate(gh);
    expect(v.state).toBe("red");
    expect(v.reason).toContain("cancelled or skipped");
  });

  it("refuses when that run's jobs did not run on its own commit", async () => {
    const gh = fake({ runs: [cancelled()], trees: { [T]: "tree-1", [NEWER]: "tree-1" }, greenRuns: [greenRun()], jobsOf: { 12: jobs({}, T) } });
    expect((await evaluate(gh)).state).toBe("red");
  });

  it("refuses when the other commit's tree differs", async () => {
    const gh = fake({ runs: [cancelled()], trees: { [T]: "tree-1", [NEWER]: "tree-2" }, greenRuns: [greenRun()], jobsOf: { 12: jobs({}, NEWER) } });
    const v = await evaluate(gh);
    expect(v.state).toBe("red");
    expect(v.reason).toContain("cancelled or skipped");
  });

  it("never turns a red verdict into a pass, even on an identical tree", async () => {
    const gh = fake({
      runs: [run({ id: 11, conclusion: "failure" })],
      trees: { [T]: "tree-1", [NEWER]: "tree-1" },
      greenRuns: [greenRun()],
      jobsOf: { 11: jobs({ "production build": { conclusion: "failure" } }), 12: jobs({}, NEWER) },
    });
    const v = await evaluate(gh);
    expect(v.state).toBe("red");
    expect(gh.calls).not.toContain("green 10");
  });

  it("never turns a pending run into a pass", async () => {
    const gh = fake({ runs: [run({ id: 11, status: "in_progress", conclusion: null })], trees: { [T]: "tree-1", [NEWER]: "tree-1" }, greenRuns: [greenRun()], jobsOf: { 12: jobs({}, NEWER) } });
    const v = await evaluate(gh);
    expect(v.state).toBe("pending");
    expect(gh.calls).not.toContain("green 10");
  });

  it("never turns a missing run into a pass", async () => {
    const gh = fake({ runs: [], trees: { [T]: "tree-1", [NEWER]: "tree-1" }, greenRuns: [greenRun()], jobsOf: { 12: jobs({}, NEWER) } });
    expect((await evaluate(gh)).state).toBe("missing");
    expect(gh.calls).not.toContain("green 10");
  });

  it("does not look at the tree when the commit's own CI already decided", async () => {
    const gh = fake({ runs: [run()], trees: { [T]: "tree-1", [NEWER]: "tree-1" }, greenRuns: [greenRun()] });
    expect((await evaluate(gh)).state).toBe("green");
    expect(gh.calls).not.toContain("green 10");
  });

  it("reads no more than ten green runs before refusing", async () => {
    const many = Array.from({ length: 14 }, (_, i) => greenRun({ id: 100 + i, head_sha: String(i).padStart(40, "b") }));
    const gh = fake({ runs: [cancelled()], trees: { [T]: "tree-1" }, greenRuns: many, jobsOf: {} });
    expect((await evaluate(gh)).state).toBe("red");
    expect(gh.calls.filter(c => c.startsWith("green ")).length).toBe(1);
    expect(gh.calls.filter(c => c.startsWith("tree ")).length).toBeLessThanOrEqual(12);
  });

  // PROCESS-ci-main-queue (31 Dec 2026): e21370c0 (live API, 16:55 UTC on 31 Dec) had only a cancelled CI run while
  // its byte-identical tree 8572ab40 had a completed green main run 56 first-parent merges back (68cb0fed5, CI run
  // 52976080835, journeys executed). By then it had left the newest ten green main runs, so the gate refused the web
  // target solely for the cancelled run. The same-tree search now reads main's commit history for the tree.
  it("finds an identical tree further back in main's history when the newest green runs no longer carry it", async () => {
    const sameTree = "d".repeat(40);
    const old = "9".repeat(40);
    const newer = Array.from({ length: 12 }, (_, i) => greenRun({ id: 200 + i, head_sha: String(i + 1).padStart(40, "e") }));
    const history = [
      ...Array.from({ length: 14 }, (_, i) => ({ sha: String(i + 3).padStart(40, "f"), tree: `tree-other-${i}` })),
      { sha: old, tree: sameTree },
    ];
    const gh = fake({
      runs: [cancelled()],
      trees: { [T]: sameTree, [old]: sameTree, ...Object.fromEntries(newer.map(r => [r.head_sha!, "tree-newer"])) },
      greenRuns: newer,
      commitsHistory: history,
      allRuns: { [old]: [run({ id: 77, head_sha: old })] },
      jobsOf: { 77: jobs({}, old) },
    });
    const v = await evaluate(gh);
    expect(v.state).toBe("green");
    expect(v.reason).toContain("CI run 77");
    expect(v.reason).toContain(old);
    expect(v.reason).toContain(sameTree);
  });

  it("refuses a history match whose green run did not execute the journeys, and one whose tree differs", async () => {
    const sameTree = "d".repeat(40);
    const old = "9".repeat(40);
    const skipped = fake({
      runs: [cancelled()],
      trees: { [T]: sameTree, [old]: sameTree },
      commitsHistory: [{ sha: old, tree: sameTree }],
      allRuns: { [old]: [run({ id: 78, head_sha: old })] },
      jobsOf: { 78: jobs({ journeyStep: { conclusion: "skipped" } }, old) },
    });
    expect((await evaluate(skipped)).state).toBe("red");
    const otherTree = fake({
      runs: [cancelled()],
      trees: { [T]: sameTree, [old]: "tree-different" },
      commitsHistory: [{ sha: old, tree: "tree-different" }],
      allRuns: { [old]: [run({ id: 79, head_sha: old })] },
      jobsOf: { 79: jobs({}, old) },
    });
    expect((await evaluate(otherTree)).state).toBe("red");
  });

  it("bounds the main-history walk it reads before refusing", async () => {
    const sameTree = "d".repeat(40);
    const page = Array.from({ length: 100 }, (_, i) => ({ sha: String(i + 1).padStart(40, "1"), tree: `tree-other-${i}` }));
    const gh = fake({ runs: [cancelled()], trees: { [T]: sameTree }, commitsHistory: [...page, ...page, ...page, ...page, ...page, ...page, ...page, ...page] });
    expect((await evaluate(gh)).state).toBe("red");
    expect(gh.calls.filter(c => c.startsWith("commits ")).length).toBeLessThanOrEqual(5);
  });
});

describe("the unit suite has to have run", () => {
  // 23 Dec 2026: 4ebe3d7a4 is a merge commit that changed only docs/DECISIONS.md. Its unit shard concluded
  // success with "Vitest" skipped and only "Script tests and the tests that read docs" run, so the required
  // "unit + component + route tests" aggregate went green in three seconds and the gate read the commit as
  // tested. A green that executed nothing must not be a pass.
  it("passes when the shard ran its Vitest step", () => {
    expect(unitProblem(jobs(), T, "run 1")).toBeNull();
    expect(verdict([run()]).state).toBe("green");
  });

  it("reports unmeasured, not green, when the shard concluded success with Vitest skipped", () => {
    const lightened = jobs({ unitStep: { conclusion: "skipped" } });
    const problem = unitProblem(lightened, T, "run 1");
    expect(problem?.state).toBe("unmeasured");
    expect(problem?.reason).toContain("Vitest");
    expect(problem?.reason).toContain("did not run");
    const v = verdict([run()], { 1: lightened });
    expect(v.state).toBe("unmeasured");
    expect(lightened.filter(j => REQUIRED_JOBS.includes(j.name)).every(j => j.conclusion === "success")).toBe(true);
  });

  it("reports unmeasured when the required aggregate itself was skipped", () => {
    const v = verdict([run()], { 1: jobs({ "unit + component + route tests": { conclusion: "skipped" } }) });
    expect(v.state).toBe("unmeasured");
    expect(v.reason).toContain("skipped");
  });

  it("is red, not unmeasured, when the Vitest step ran and failed", () => {
    expect(unitProblem(jobs({ unitStep: { conclusion: "failure" } }), T, "run 1")?.state).toBe("red");
  });

  it("is red when the run has no unit shard job at all", () => {
    expect(unitProblem(jobs().filter(j => !j.name.startsWith("unit tests")), T, "run 1")?.state).toBe("red");
  });

  it("names the commit whose own run executed the suites, when this one was lightened", async () => {
    const gh = fake({
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { 9: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
    });
    const evidence = await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() });
    expect(evidence?.state).toBe("green");
    expect(evidence?.ancestor).toBe(OLDER);
    expect(evidence?.reason).toContain(OLDER);
    expect(evidence?.reason).toContain("documentation");
  });

  it("refuses when the changes since that commit include code", async () => {
    const gh = fake({
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { 9: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md", "client/src/App.tsx"] },
    });
    expect((await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() })).state).toBe("none");
  });

  // Owner decision, 24 Dec 2026: the refusal has to name what it is waiting on. At 07:37 on 24 Dec the gate refused
  // 0fcc077eb because the newest code commit's CI was still queued, and the message said only "none of the last 25
  // green main runs qualifies", which reads like a broken search and cost twenty minutes to reconstruct by hand.
  it("names the non-documentation path and the run the refusal is waiting on", async () => {
    const gh = fake({
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { 9: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md", "server/db.ts", "server/db.test.ts"] },
      recentRuns: [{ id: 22751, head_sha: "c0de", status: "in_progress", conclusion: null }],
    });
    const evidence = await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() });
    expect(evidence.state).toBe("none");
    expect(evidence.detail).toContain(OLDER);
    expect(evidence.detail).toContain("server/db.ts");
    expect(evidence.detail).toContain("and 1 more non-documentation path");
    expect(evidence.detail).toContain("c0de");
    expect(evidence.detail).toContain("22751");
    expect(evidence.detail).toContain("in_progress");
  });

  it("carries that detail into the refusal the gate prints", async () => {
    const gh = fake({
      runs: [run({ head_sha: T })],
      jobsOf: { 1: jobs({ unitStep: { conclusion: "skipped" } }), 9: jobs({}, OLDER) },
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead", [`${T}...main`]: "identical" },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md", "server/db.ts"] },
      recentRuns: [{ id: 22751, head_sha: "c0de", status: "in_progress", conclusion: null }],
    });
    const verdict = await evaluateRelease({ gh, sha: T, target: "api", runId: "1" });
    expect(verdict.state).toBe("red");
    expect(verdict.reason).toContain("unmeasured:");
    expect(verdict.reason).toContain("server/db.ts");
    expect(verdict.reason).toContain(OLDER);
  });

  // Owner decision, 24 Dec 2026: the ancestor search looks twenty-five green main runs back. A night of
  // consecutive docs-classified merges pushed the nearest commit that had actually run the suites outside the old
  // window of ten, and every deploy in that stretch was refused. The window is how far back the search looks; it is
  // not a looser test - the ancestor must still have run both lanes with only documentation changed since.
  const docsSha = (n: number): string => n.toString(16).padStart(40, "0");
  const docsGreenRuns = (count: number): Partial<Run>[] => Array.from({ length: count }, (_, i) => ({ id: 200 - i, head_sha: docsSha(0xd0 + i) }));
  const docsJobs = (runs: Partial<Run>[]): Record<number, Job[]> =>
    Object.fromEntries(runs.map(r => [r.id as number, jobs({ unitStep: { conclusion: "skipped" } }, r.head_sha as string)]));

  it("finds a qualifying ancestor behind a long run of docs-classified commits", async () => {
    const docs = docsGreenRuns(20);
    const gh = fake({
      greenRuns: [...docs, { id: 60, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { ...docsJobs(docs), 60: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
    });
    const evidence = await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() });
    expect(evidence?.state).toBe("green");
    expect(evidence?.ancestor).toBe(OLDER);
  });

  it("still refuses when the nearest qualifying ancestor has a real change since", async () => {
    const docs = docsGreenRuns(20);
    const gh = fake({
      greenRuns: [...docs, { id: 60, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { ...docsJobs(docs), 60: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md", "client/src/pages/Explore.tsx"] },
    });
    expect((await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() })).state).toBe("none");
  });

  it("refuses once the qualifying ancestor sits outside the window, so the search stays bounded", async () => {
    const docs = docsGreenRuns(25);
    const gh = fake({
      greenRuns: [...docs, { id: 60, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { ...docsJobs(docs), 60: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
    });
    expect((await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() })).state).toBe("none");
  });

  it("refuses an ancestor whose own run skipped the suite too", async () => {
    const gh = fake({
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead" },
      jobsOf: { 9: jobs({ unitStep: { conclusion: "skipped" } }, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
    });
    expect((await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() })).state).toBe("none");
  });

  it("refuses a commit that is not an ancestor of the target", async () => {
    const gh = fake({
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "diverged" },
      jobsOf: { 9: jobs({}, OLDER) },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
    });
    expect((await ancestorSuiteEvidence({ gh, sha: T, jobsByRun: new Map() })).state).toBe("none");
  });

  it("releases a lightened commit on the ancestor's evidence, and says which commit that is", async () => {
    const gh = fake({
      runs: [run()],
      jobsOf: { 1: jobs({ unitStep: { conclusion: "skipped" } }), 9: jobs({}, OLDER) },
      greenRuns: [{ id: 9, head_sha: OLDER }],
      compares: { [`${OLDER}...${T}`]: "ahead", [`${T}...main`]: "identical" },
      files: { [`${OLDER}...${T}`]: ["docs/DECISIONS.md"] },
      webMarker: null,
    });
    const v = await evaluateRelease({ gh, sha: T, target: "api", runId: "77" });
    expect(v.state).toBe("green");
    expect(v.reason).toContain(OLDER);
  });

  it("refuses a lightened commit when no ancestor has suite evidence, and says it is unmeasured", async () => {
    const gh = fake({
      runs: [run()],
      jobsOf: { 1: jobs({ unitStep: { conclusion: "skipped" } }) },
      greenRuns: [],
      compares: { [`${T}...main`]: "identical" },
    });
    const v = await evaluateRelease({ gh, sha: T, target: "api", runId: "77" });
    expect(v.state).toBe("red");
    expect(v.reason).toContain("unmeasured:");
  });
});

describe("the workflow reports a lightened commit as skipped", () => {
  // The gate half of GATE-unit-ran only means something if the workflow stops calling a lightened commit green.
  const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  it("publishes suite_ran from the classifier on the unit shard", () => {
    expect(ci).toMatch(/outputs:\n\s+suite_ran: \$\{\{ steps\.classify\.outputs\.docs_only != 'true'/);
  });
  it("skips the required aggregate only when no shard failed and the suite did not run, and keeps the fail-closed result check", () => {
    const aggregate = ci.slice(ci.indexOf("  test:\n"), ci.indexOf("  build:\n"));
    expect(aggregate).toMatch(/if: \$\{\{ always\(\) && \(needs\.test-shard\.result != 'success' \|\| needs\.test-shard\.outputs\.suite_ran == 'true'\) \}\}/);
    expect(aggregate).toContain('if [ "$SHARDS" != "success" ]');
  });
});

// GATE-dispatch (24 Dec 2026): a starved gate asks for its own measurement. A workflow_dispatch run is not in the
// classifier's lightening condition, so the suites actually run; the gate still refuses until they have. These pin
// the two halves the deploy log has to carry: what was dispatched (and that an older sha cannot be measured), and
// the guard that refuses a second dispatch inside the window rather than silently doing nothing.
describe("requestMeasurement", () => {
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
  const ghFor = ({ tip = NEWER, dispatches = [] as { id: number; created_at: string; head_sha: string }[] } = {}) => {
    const calls: string[] = [];
    return {
      calls,
      mainTip: async () => tip,
      ciDispatches: async () => dispatches.map(d => ({ ...run({ id: d.id, head_sha: d.head_sha, event: "workflow_dispatch", created_at: d.created_at }) })),
      dispatchCi: async () => { calls.push("dispatch"); },
    };
  };

  it("dispatches one measurement of main's tip and says it cannot measure an older sha", async () => {
    const gh = ghFor();
    const asked = await requestMeasurement({ gh });
    expect(gh.calls).toEqual(["dispatch"]);
    expect(asked.dispatched).toBe(true);
    expect(asked.line).toContain(NEWER);
    expect(asked.line).toContain("cannot measure an older sha");
    expect(asked.line).toContain("the suites will run");
  });

  it("refuses a second dispatch inside the window, naming the run that was already asked for", async () => {
    const gh = ghFor({ dispatches: [{ id: 4242, created_at: at(5 * 60_000), head_sha: OLDER }] });
    const asked = await requestMeasurement({ gh });
    expect(gh.calls).toEqual([]);
    expect(asked.dispatched).toBe(false);
    expect(asked.line).toContain("already dispatched");
    expect(asked.line).toContain("4242");
    expect(asked.line).toContain("repeatedly lightening");
  });

  it("dispatches again once the window has passed", async () => {
    const gh = ghFor({ dispatches: [{ id: 4242, created_at: at(MEASURE_WINDOW_MS + 60_000), head_sha: OLDER }] });
    const asked = await requestMeasurement({ gh });
    expect(gh.calls).toEqual(["dispatch"]);
    expect(asked.dispatched).toBe(true);
  });

  it("never asks during a recovery, which names its own commit", async () => {
    const gh = ghFor();
    const asked = await requestMeasurement({ gh, recovery: true });
    expect(gh.calls).toEqual([]);
    expect(asked.line).toBe("");
  });

  it("lets a failed dispatch surface so the refusal can say it could not ask", async () => {
    const gh = { mainTip: async () => NEWER, ciDispatches: async () => [], dispatchCi: async () => { throw new Error("HTTP 403 dispatching ci.yml on main"); } };
    await expect(requestMeasurement({ gh })).rejects.toThrow("HTTP 403");
  });
});

// ── REL-api-schema-skew (D-1258) ─────────────────────────────────────────────
// On 25 Dec 2026 the live API shipped `lastSeenAt` on every job row while the Pages function ran from
// an older commit whose shared `jobsResultsJobSchema` ends in `.strict()`: every job URL answered the
// landing page for about twenty minutes. These pin the web deploy's pre-publish refusal.
const SCHEMA_SKEW_READER = 'import { jobsResultsJobSchema } from "../../shared/jobsResults";\nexport const JOB_READ_SCHEMA = z.object({ job: jobsResultsJobSchema });';
const schemaSkewJobsResults = (strict: boolean) => `import { catalogJobSchema } from "./jobCatalog";
export const jobsResultsJobSchema = catalogJobSchema.omit({ companyId: true }).extend({
  companySlug: z.string(),
})${strict ? ".strict()" : ".passthrough()"};`;
const schemaSkewJobCatalog = (strict: boolean, withLastSeenAt: boolean) => `import { z } from "zod";
export const catalogJobSchema = z
  .object({
    id: z.number().int().positive(),
    companyId: z.number().int().positive(),
    title: z.string(),${withLastSeenAt ? "\n    lastSeenAt: z.string().datetime().nullable().optional()," : ""}
  })
  ${strict ? ".strict()" : ".passthrough()"};`;
const schemaSkewFiles = ({ tolerant = false, apiAddsField = true } = {}) => {
  const strict = !tolerant;
  const web: Record<string, string> = {
    "functions/jobs/[id].ts": SCHEMA_SKEW_READER,
    "shared/jobsResults.ts": schemaSkewJobsResults(strict),
    "shared/jobCatalog.ts": schemaSkewJobCatalog(strict, false),
    "shared/unrelated.ts": 'import { z } from "zod";\nexport const unrelatedSchema = z.object({ id: z.string() }).strict();',
  };
  return { web, api: { ...web, "shared/jobCatalog.ts": schemaSkewJobCatalog(strict, apiAddsField) } };
};

describe("REL-api-schema-skew: a web deploy refuses a shared schema its Pages functions would reject", () => {
  const judge = (web: Record<string, string>, api: Record<string, string>, webSha = T, apiSha = NEWER) =>
    schemaSkewProblem({ webSha, apiSha, webPaths: Object.keys(web), apiPaths: Object.keys(api), readText: (sha: string, file: string) => (sha === webSha ? web : api)[file] ?? null });

  it("refuses when a strict schema the Pages functions read gains a field in the API commit", () => {
    const { web, api } = schemaSkewFiles();
    const reason = judge(web, api);
    expect(reason).toEqual(expect.any(String));
    expect(reason).toContain("REL-api-schema-skew");
    expect(reason).toContain(T);
    expect(reason).toContain(NEWER);
    expect(reason).toContain("shared/jobCatalog.ts");
    expect(reason).toMatch(/lastSeenAt/);
  });

  it("passes the same change when the boundary tolerates unknown fields", () => {
    const { web, api } = schemaSkewFiles({ tolerant: true });
    expect(judge(web, api)).toBeNull();
  });

  it("passes an unrelated shared change that the Pages functions do not import", () => {
    const { web } = schemaSkewFiles();
    const api = { ...web, "shared/unrelated.ts": 'import { z } from "zod";\nexport const unrelatedSchema = z.object({ id: z.string(), added: z.string() }).strict();' };
    expect(judge(web, api)).toBeNull();
  });

  it("passes a changed shared module when the API commit adds no field to a strict schema", () => {
    const { web } = schemaSkewFiles();
    const api = { ...web, "shared/jobCatalog.ts": `${web["shared/jobCatalog.ts"]}\n// comment-only API change` };
    expect(judge(web, api)).toBeNull();
  });

  it("passes immediately when the API and web commits are the same", () => {
    const { web } = schemaSkewFiles();
    expect(judge(web, web, T, T)).toBeNull();
  });
});

describe("require-green-release.mjs --schema-skew as a process", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (dir: string, files: Record<string, string>) => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
  };
  const runSkew = (cwd: string, webSha: string, env: Record<string, string>) => new Promise<{ code: number | null; out: string }>(resolve => {
    const child = spawn(process.execPath, [path.join(root, "scripts/require-green-release.mjs"), "--schema-skew", "--web-sha", webSha], {
      cwd, env: { PATH: process.env.PATH ?? "", SCHEMA_SKEW_READ_INTERVAL_SECONDS: "0.01", ...env },
    });
    let out = "";
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { out += d; });
    child.on("close", code => resolve({ code, out }));
  });
  // REL-schema-skew-validating-wait (D-1510): /api/health/ready answers HTTP 503 with a state body while a
  // container roll hands traffic to an instance whose schema validation has not passed yet.
  const serveReady = (handler: (read: number) => { status: number; body: unknown }) => {
    let reads = 0;
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      if (!req.url?.startsWith("/api/health/ready")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end("{}");
        return;
      }
      const { status, body } = handler(reads++);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    });
    return new Promise<{ base: string; reads: () => number; close: () => void }>(resolve => server.listen(0, "127.0.0.1", () => resolve({
      base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      reads: () => reads,
      close: () => server.close(),
    })));
  };
  const skewRepo = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "skew-repo-"));
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "test@example.invalid");
    git(dir, "config", "user.name", "Test");
    write(dir, schemaSkewFiles({ apiAddsField: false }).web);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "web");
    const webSha = git(dir, "rev-parse", "HEAD");
    write(dir, { "shared/jobCatalog.ts": schemaSkewJobCatalog(true, true) });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "api");
    const apiSha = git(dir, "rev-parse", "HEAD");
    return { dir, webSha, apiSha };
  };

  it("refuses a skewed pair with both commits, the file and the field, and passes when the API matches", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "skew-repo-"));
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "test@example.invalid");
    git(dir, "config", "user.name", "Test");
    write(dir, schemaSkewFiles({ apiAddsField: false }).web);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "web");
    const webSha = git(dir, "rev-parse", "HEAD");
    write(dir, { "shared/jobCatalog.ts": schemaSkewJobCatalog(true, true) });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "api");
    const apiSha = git(dir, "rev-parse", "HEAD");
    let liveSha = apiSha;
    const s = await serve(url => (url.pathname === "/api/health/ready" ? { ok: true, state: "ready", service: "skipwait-api", commitSha: liveSha } : undefined));
    try {
      const refused = await runSkew(dir, webSha, { LIVE_SITE_URL: s.base });
      expect(refused.code).toBe(1);
      for (const part of ["REL-api-schema-skew", webSha, apiSha, "shared/jobCatalog.ts", "lastSeenAt"]) expect(refused.out).toContain(part);
      liveSha = webSha;
      const passed = await runSkew(dir, webSha, { LIVE_SITE_URL: s.base });
      expect(passed.code).toBe(0);
      expect(passed.out).toContain("REL-api-schema-skew PASS");
    } finally { s.close(); }
  });

  it("fails closed when the live API commit cannot be read", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "skew-repo-"));
    git(dir, "init", "-q");
    git(dir, "config", "user.email", "test@example.invalid");
    git(dir, "config", "user.name", "Test");
    write(dir, schemaSkewFiles({ apiAddsField: false }).web);
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "web");
    const webSha = git(dir, "rev-parse", "HEAD");
    const s = await serve(() => ({ ok: false, state: "degraded", service: "skipwait-api" }));
    try {
      const refused = await runSkew(dir, webSha, { LIVE_SITE_URL: s.base });
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("REL-api-schema-skew");
      expect(refused.out).toMatch(/live API commit could not be read/);
    } finally { s.close(); }
  });

  it("waits through the validating 503 of an API container roll and compares once the API is ready", async () => {
    const { dir, webSha, apiSha } = skewRepo();
    const validating = { ok: false, state: "validating", service: "skipwait-api" };
    const ready = { ok: true, state: "ready", service: "skipwait-api", commitSha: apiSha };
    const s = await serveReady(read => (read < 3 ? { status: 503, body: validating } : { status: 200, body: ready }));
    try {
      const refused = await runSkew(dir, webSha, { LIVE_SITE_URL: s.base, SCHEMA_SKEW_WAIT_SECONDS: "5" });
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("REL-api-schema-skew");
      expect(refused.out).toContain("shared/jobCatalog.ts");
      expect(refused.out).toMatch(/lastSeenAt/);
      expect(s.reads()).toBe(4);
    } finally { s.close(); }
  });

  it("fails closed with the state and the wait window named when the API stays validating", async () => {
    const { dir, webSha } = skewRepo();
    const validating = { ok: false, state: "validating", service: "skipwait-api" };
    const s = await serveReady(() => ({ status: 503, body: validating }));
    try {
      const started = Date.now();
      const refused = await runSkew(dir, webSha, { LIVE_SITE_URL: s.base, SCHEMA_SKEW_WAIT_SECONDS: "0.05" });
      expect(refused.code).toBe(1);
      expect(refused.out).toContain("REL-api-schema-skew");
      expect(refused.out).toMatch(/HTTP 503 "validating" after \d+ ms/);
      expect(Date.now() - started).toBeLessThan(10_000);
    } finally { s.close(); }
  });
});

describe("deploy-pages.yml shared-schema skew guard", () => {
  const wf = workflow("deploy-pages.yml");

  it("runs before the production publish, compares the web build with the live API and names the file on refusal", () => {
    const steps = wf.steps("deploy");
    const skew = steps.findIndex(s => s.name.includes("shared-schema skew"));
    const publish = steps.findIndex(s => has(s, /npx wrangler pages deploy dist\/public --project-name skipwait --branch main/));
    expect(skew).toBeGreaterThanOrEqual(0);
    expect(publish).toBeGreaterThan(skew);
    const body = steps[skew].body.join("\n");
    expect(body).toContain('require-green-release.mjs" --schema-skew');
    expect(body).toContain("WEB_SHA: ${{ steps.target.outputs.sha }}");
    const record = steps.findIndex(s => has(s, /steps\.schema-skew\.outcome == 'failure'/));
    expect(record).toBeGreaterThan(skew);
    expect(steps[record].body.join("\n")).toContain("REL-api-schema-skew");
  });
});

describe("a 403 says which of the two it is, and who read it", () => {
  const headers = (values: Record<string, string>) => ({ get: (name: string) => values[name.toLowerCase()] ?? null });

  it("names an exhausted limit with its reset time", () => {
    const line = describeGitHubFailure({
      status: 403,
      message: JSON.stringify({ message: "API rate limit exceeded for installation. If you reach out to GitHub Support..." }),
      headers: headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1798451310" }),
      reader: "the Actions installation token",
      path: "/compare/a...main",
    });
    expect(line).toContain("as the Actions installation token");
    expect(line).toContain("the limit is exhausted");
    expect(line).toContain("resets at 2026-12-28T09:48:30.000Z");
    expect(line).toContain("x-ratelimit-remaining 0");
  });

  it("names a permission problem instead, and does not pretend a reset will fix it", () => {
    const line = describeGitHubFailure({
      status: 403,
      message: JSON.stringify({ message: "Resource not accessible by integration" }),
      headers: headers({ "x-ratelimit-remaining": "4171" }),
      reader: "the Actions installation token",
      path: "/compare/a...main",
    });
    expect(line).toContain("permission denied, not a limit");
    expect(line).toContain("Resource not accessible by integration");
    expect(line).not.toContain("exhausted");
  });

  it("still describes an ordinary error without the 403 vocabulary", () => {
    const line = describeGitHubFailure({ status: 502, message: "", headers: headers({}), reader: "the Actions installation token", path: "/compare/a...main" });
    expect(line).toBe("HTTP 502 for /compare/a...main as the Actions installation token");
  });
});

describe("a spent GitHub limit refuses once and waits only for its reset (D-5200)", () => {
  const epoch = Date.parse("2026-12-28T13:00:00.000Z");
  const clock = () => { let t = epoch; return { now: () => t, sleep: async (ms: number) => { t += ms; } }; };
  const opts = { sha: T, ref: "refs/heads/main", event: "push", target: "api", runId: "999", timeoutMs: 15 * 60_000, appearMs: 10 * 60_000, intervalMs: 120_000, log: () => {} };
  const limit = (resetAtMs: number | null, message = "API rate limit exceeded for installation.") => new Response(JSON.stringify({ message }), {
    status: 403,
    headers: resetAtMs === null ? {} : { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(resetAtMs / 1000)) },
  });
  const clientFor = (answer: () => Response) => {
    let reads = 0;
    const client = gitHubClient({
      apiUrl: "https://api.github.com", repo: "o/r", token: "t", sleep: async () => {},
      fetchImpl: (async () => { reads += 1; return answer(); }) as never,
    });
    return { client, reads: () => reads };
  };
  const thrown = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as { status?: number; resetAt?: number; message?: string });

  it("keeps the HTTP status and the header's reset time on the error get rethrows", async () => {
    const resetAt = epoch + 120_000;
    const { client, reads } = clientFor(() => limit(resetAt));
    const error = await thrown(client.compare("a", "b"));
    expect(error?.status).toBe(403);
    expect(error?.resetAt).toBe(resetAt);
    expect(error?.message).toMatch(/the limit is exhausted/);
    expect(reads()).toBe(1);
  });

  it("keeps a reset named only in the response body", async () => {
    const { client } = clientFor(() => limit(null, "API rate limit exceeded; resets at 2026-12-28T13:02:00.000Z"));
    const error = await thrown(client.compare("a", "b"));
    expect(error?.resetAt).toBe(Date.parse("2026-12-28T13:02:00.000Z"));
  });

  it("stops runGate in one evaluation with (rate limited: not retried) when the limit names no reset", async () => {
    const { client, reads } = clientFor(() => limit(null));
    const c = clock();
    const result = await runGate({ ...opts, ...c, gh: client as never });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("(rate limited: not retried)");
    expect(reads()).toBe(1);
    expect(c.now()).toBe(epoch);
  });

  it("sleeps to a reset inside the budget and passes on the next evaluation", async () => {
    const resetAt = epoch + 200_000; // 200 s away, deliberately not the 120 s interval
    const { client, reads } = clientFor(() => limit(resetAt));
    const base = fake();
    const c = clock();
    const gh = {
      ...base,
      async ciRuns(sha: string) { return c.now() < resetAt ? client.ciRuns(sha) : base.ciRuns(sha); },
    };
    const result = await runGate({ ...opts, ...c, gh });
    expect(result).toMatchObject({ ok: true });
    expect(c.now()).toBe(resetAt);
    expect(reads()).toBe(1);
  });

  it("refuses at once, naming its reset, when the reset is beyond the gate's remaining budget", async () => {
    const resetAt = epoch + 10 * 60_000;
    const { client, reads } = clientFor(() => limit(resetAt));
    const c = clock();
    const result = await runGate({ ...opts, timeoutMs: 5 * 60_000, ...c, gh: client as never });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("(rate limited: not retried)");
    expect(result.reason).toContain(new Date(resetAt).toISOString());
    expect(reads()).toBe(1);
    expect(c.now()).toBe(epoch);
  });

  it("refuses rather than waiting twice when the limit is still spent after its reset", async () => {
    const first = epoch + 60_000;
    let answers = 0;
    const { client, reads } = clientFor(() => limit(first + (answers++ === 0 ? 0 : 60_000)));
    const c = clock();
    const result = await runGate({ ...opts, ...c, gh: client as never });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("(rate limited: not retried)");
    expect(c.now()).toBe(first);
    expect(reads()).toBe(2);
  });

  it("--once still never waits for CI: a reset wait ends at pending CI with a refusal", async () => {
    const resetAt = epoch + 60_000;
    const { client, reads } = clientFor(() => limit(resetAt));
    const base = fake({ runs: [run({ status: "in_progress", conclusion: null })] });
    const c = clock();
    const gh = {
      ...base,
      async ciRuns(sha: string) { return c.now() < resetAt ? client.ciRuns(sha) : base.ciRuns(sha); },
    };
    const result = await runGate({ ...opts, once: true, ...c, gh });
    expect(result.ok).toBe(false);
    expect(c.now()).toBe(resetAt);
    expect(reads()).toBe(1);
  });
});

// GATE-journey-repair (owner, 29 Dec 2026): the gate already accepts a repaired red - a failed run must itself be
// re-run green, and a re-run keeps the run id and adds an attempt - so the verdict only ever sees the newest attempt
// and a repair leaves no trace. These pin the record that says it happened. It refuses nothing: every case below is
// still a pass, and the record is the only new thing.
describe("a repaired journey red is recorded, and refuses nothing", () => {
  const journey = (name: string, conclusion: string | null, id = 1): Job => ({
    id,
    name,
    status: "completed",
    conclusion,
    head_sha: T,
    steps: [{ name: "Journeys", status: "completed", conclusion }],
  });
  const runOf = (attempt: number) => ({ id: 52519517057, run_attempt: attempt });

  it("records the shard that failed first, the attempt it failed in, and the attempt that passed", () => {
    const records = journeyRepairs({
      sha: NEWER,
      head: T,
      run: runOf(2),
      jobsByAttempt: new Map([
        [1, [journey("typecheck", "success"), journey("e2e journeys (shard 2/4)", "failure", 42)]],
        [2, [journey("e2e journeys (shard 2/4)", "success", 42)]],
      ]),
      logs: new Map([[42, "Running 12 tests\n✘ referrer queue › keeps the notice (1200ms)\n"]]),
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ commit: NEWER, head: T, run_id: 52519517057, failed_attempt: 1, accepted_attempt: 2, shard: "e2e journeys (shard 2/4)" });
    expect(records[0].assertion).toContain("referrer queue");
  });

  it("records nothing when the accepted run passed on its first attempt", () => {
    expect(journeyRepairs({ sha: NEWER, head: T, run: runOf(1), jobsByAttempt: new Map([[1, [journey("e2e journeys (shard 1/4)", "failure")]]]) })).toEqual([]);
  });

  it("does not widen to the unit lane: a re-run unit shard is not a journey repair", () => {
    expect(journeyRepairs({
      sha: NEWER, head: T, run: runOf(2),
      jobsByAttempt: new Map([[1, [journey("unit tests (shard 1/3)", "failure")]]]),
    })).toEqual([]);
  });

  it("records the shard even when its log could not be read, with no assertion invented", () => {
    const records = journeyRepairs({
      sha: NEWER, head: T, run: runOf(3),
      jobsByAttempt: new Map([[2, [journey("e2e journeys (shard 4/4)", "failure", 7)]]]),
    });
    expect(records).toHaveLength(1);
    expect(records[0].assertion).toBeNull();
    expect(records[0].step).toBe("Journeys failure");
  });

  it("takes the failure line from a log, and invents nothing when there is none", () => {
    expect(firstFailingAssertion("\u001b[31mError: expect(received).toBe(expected)\u001b[0m\n")).toBe("Error: expect(received).toBe(expected)");
    expect(firstFailingAssertion("all good\n12 passed")).toBeNull();
    expect(firstFailingAssertion(null)).toBeNull();
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gitHubClient } from "../scripts/require-green-release.mjs";
import { journeyTestedMainTarget } from "../scripts/releaseTarget.mjs";

/**
 * DEPLOY-tip-only (docs/plans/DEPLOY-tip-only.md): production trailed main because every queued
 * deploy run did a full build of its own older commit. A run whose commit is no longer the tip stops
 * before the release gate; the run for the tip deploys exactly its own verified commit.
 */
const workflow = readFileSync(".github/workflows/deploy-api.yml", "utf8");

describe("DEPLOY-tip-only", () => {
  it("resolves the tip and the deployed commit before the release gate", () => {
    expect(workflow).toContain("  resolve-target:");
    expect(workflow).toContain("git rev-parse origin/main");
    expect(workflow).toContain("https://skipwait.me/api/health");
  });

  it("stops a stale run at the release gate, and a dispatched run obeys the same decision", () => {
    // DEPLOY-noop-is-not-a-deploy (21 Dec 2026): this used to accept a dispatch as an alternative to the
    // resolve-target decision. Every automatic deploy is a dispatch, so that exemption discarded the decision and
    // five runs rebuilt the commit production already served while reporting success. A dispatch now obeys it too.
    expect(workflow).toMatch(/release-gate:\n {4}needs: resolve-target\n(?: {4}#[^\n]*\n)* {4}if: needs\.resolve-target\.outputs\.is_tip == 'true' && needs\.resolve-target\.outputs\.target != needs\.resolve-target\.outputs\.live\n/);
    expect(workflow).not.toContain("if: github.event_name == 'workflow_dispatch' || needs.resolve-target.outputs.is_tip == 'true'");
    // The deploy job itself must carry the same condition, or a dispatched run with nothing to deploy still deploys.
    // DEPLOY-journeys-gate (31 Dec 2026): the deploy waits on the gate's verdict rather than on the gate itself,
    // because the gate is skipped whenever the tip already is the target - the ordinary no-op case - and a skipped
    // job in `needs` skips its dependants. The decision job carries the verdict across and refuses loudly.
    // DEPLOY-journeys-gate-decision (31 Dec 2026): what this asserts is unchanged in intent - a run with nothing to
    // deploy, or with a gate that refused, does not reach production. What changed is the job it reads.
    // REVERT-journeys-gate (owner, 31 Dec 2026): unchanged in intent - a run with nothing to deploy skips the deploy
    // on the resolver's own is_tip decision, which is the condition that carried it before the gate.
    expect(workflow).toMatch(/\n  deploy:\n {4}needs: \[migrate-db, resolve-target\]\n(?: {4}#[^\n]*\n)* {4}if: needs\.resolve-target\.outputs\.is_tip == 'true'\n/);
    // DEPLOY-served-is-not-a-target (owner, 28 Dec 2026): the gate now also stops when the resolved target is the
    // commit production already serves, so a run that owes nothing never builds or gates. The deploy job keeps the
    // is_tip condition alone and inherits that stop through migrate-db, so the chain has to be pinned - a gate that
    // skipped without the jobs below it skipping would let a no-op build through, which is the shape this rule exists
    // to end.
    expect(workflow).toMatch(/\n  migrate-db:\n {4}needs: \[release-gate, /);
  });

  it("records the commit it deployed rather than assuming it got the tip", () => {
    expect(workflow).toContain("main tip when this run started:");
    expect(workflow).toContain("production before this run:");
  });

  it("never cancels a deploy in flight, so a migration cannot be cut off", () => {
    expect(workflow).toContain("cancel-in-progress: false");
  });
});

/**
 * DEPLOY-newest-tested-at-execution (21 Dec 2026, PR #4208): resolve-target asks CI which main commit it
 * last passed (`GET /actions/workflows/ci.yml/runs?branch=main&status=success&per_page=<cap>`) instead of
 * walking back a fixed 60 commits, and leaves the target empty when CI reports none so the deploy
 * decision blocks loudly instead of falling back to this run's commit (D-1241). The commit deployed is
 * still one whose own CI concluded green. RELEASE-target-journey-tested (owner decision, 27 Dec 2026) moved
 * the read into scripts/releaseTarget.mjs, which calls gh.greenMainRuns(); these pins run the real client
 * against a stubbed transport and the real resolver against the answers it must give.
 */
describe("DEPLOY-newest-tested-at-execution: the newest green main run reader", () => {
  const sha = "a".repeat(40);
  const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const client = (fetchImpl: (url: string) => Promise<unknown>) =>
    gitHubClient({ apiUrl: "https://api.github.com", repo: "owner/repo", token: "t", fetchImpl: fetchImpl as never });

  it("asks CI for the newest successful main runs and reads their head_sha", async () => {
    const urls: string[] = [];
    const gh = client(async url => {
      urls.push(String(url));
      return response({ workflow_runs: [{ id: 1, head_sha: sha, head_branch: "main", path: ".github/workflows/ci.yml", event: "push", status: "completed", conclusion: "success", run_attempt: 1 }] });
    });
    const runs = await gh.greenMainRuns(1);
    expect(urls).toEqual(["https://api.github.com/repos/owner/repo/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1&exclude_pull_requests=true"]);
    expect(runs.map(run => run.head_sha)).toEqual([sha]);
    // RELEASE-walk-has-a-budget: the walk carries a deadline, so an exhausted walk reports what it did not reach
    // instead of being killed with no output. The cap and the rule are unchanged.
    // DEPLOY-honour-dispatched-head (1 Jan 2027): the walk now only names the newest journey-tested commit in a refusal.
    expect(workflow).toContain('newest=$(node scripts/releaseTarget.mjs --deployed "$live" --cap 25 --budget-ms 90000)');
  });

  it("answers nothing to deploy when CI reports no successful run or an unreadable body", async () => {
    const none = await journeyTestedMainTarget({
      // The GitHub double implements the whole read surface the resolver now uses (QUEUE-pr-same-tree-target):
      // no green main runs, no main runs at all, and no tree to match means nothing to deploy.
      gh: { greenMainRuns: async () => [], recentMainRuns: async () => [], prRuns: async () => [], commitTree: async () => null, ciRunsOf: async () => [], ciJobs: async () => [] },
      deployed: sha,
      isAncestor: () => true,
      cap: 25,
    });
    expect(none.target).toBeNull();
    expect(none.gap).toEqual([]);
    const unreadable = client(async () => response({}));
    await expect(unreadable.greenMainRuns(1)).rejects.toThrow();
  });

  it("leaves the target empty when CI reports no successful main run instead of falling back to this run's commit (D-1241)", () => {
    expect(workflow).not.toContain("CI reports no successful run on main yet; falling back to this run's commit");
    expect(workflow).not.toContain('if [ -z "$target" ]');
    expect(workflow).not.toMatch(/if \[ -z "\$target" \]; then[\s\S]{0,200}target=\$HEAD_SHA/);
    // DEPLOY-honour-dispatched-head (1 Jan 2027): the requested head is shipped only on its own verdict - qualified, or
    // its own CI still running so the release gate judges it - never as a fallback when nothing else qualified.
    expect(workflow).toContain('--live "$live" --target "$newest" --tip "$tip" --head "$requested"');
    expect(workflow).toContain('--requested-state "$requested_state"');
  });
});

/**
 * DEPLOY-newest-tested (live run 50557130771): source-retirement read `needs.resolve-target.outputs.target`
 * without declaring the edge, so HEAD_SHA was empty and the preflight refused with "unverified or mixed
 * delta", skipping the deploy. Every job that reads the resolved target must need the job that produces it.
 */
describe("DEPLOY-newest-tested: a job that reads the resolved target needs the job that resolves it", () => {
  const jobs = workflow.slice(workflow.indexOf("\njobs:") + 6).split(/\n(?=  [a-zA-Z0-9_-]+:\n)/);

  it("declares the resolve-target edge on every job that reads its output", () => {
    const readers = jobs.filter(block => block.includes("needs.resolve-target.outputs.target"));
    expect(readers.length).toBeGreaterThan(0);
    for (const block of readers) {
      const key = /^  ([a-zA-Z0-9_-]+):/.exec(block)?.[1];
      const needs = /\n    needs: (.+)/.exec(block)?.[1] ?? "";
      expect(needs, `${key} reads the resolved target without needing resolve-target`).toContain("resolve-target");
    }
  });

  it("no job reads its own outputs, which are always empty", () => {
    for (const block of jobs) {
      const key = /^  ([a-zA-Z0-9_-]+):/.exec(block)?.[1];
      expect(block.includes(`needs.${key}.outputs.`), `${key} reads needs.${key} inside its own job`).toBe(false);
    }
  });

  it("every needs.<job> reference is a declared need, and every step output names a real step", () => {
    // DEPLOY-journeys-gate (31 Dec 2026): a job that calls a reusable workflow (`uses: ./.github/workflows/...`)
    // declares no outputs of its own - its outputs are the called workflow's `on.workflow_call.outputs` - so the map
    // reads them from the called file rather than reporting them as missing.
    const calledOutputs = (block: string): string[] => {
      const called = /\n    uses: \.\/(\.github\/workflows\/[A-Za-z0-9._-]+)/.exec(block)?.[1];
      if (!called) return [];
      const text = readFileSync(called, "utf8");
      return [...text.matchAll(/\n {6}([a-zA-Z0-9_-]+):\n {8}description:/g)].map(match => match[1]);
    };
    const outputs = new Map(jobs.map(block => [
      /^  ([a-zA-Z0-9_-]+):/.exec(block)?.[1],
      [
        ...[...block.matchAll(/\n      ([a-zA-Z0-9_-]+): \$\{\{ steps\.[a-zA-Z0-9_-]+\.outputs\.[a-zA-Z0-9_-]+ \}\}/g)].map(match => match[1]),
        // DEPLOY-journeys-gate-decision (31 Dec 2026): a job may also publish another job's output as its own, which
        // is how the decision job carries the gate's image reference to a deploy that no longer needs the gate. That
        // is a declared output like any other; the loop below still holds it to naming a job in its own `needs`.
        ...[...block.matchAll(/\n      ([a-zA-Z0-9_-]+): \$\{\{ needs\.[a-zA-Z0-9_-]+\.outputs\.[a-zA-Z0-9_-]+ \}\}/g)].map(match => match[1]),
        ...calledOutputs(block),
      ],
    ]));
    for (const block of jobs) {
      const key = /^  ([a-zA-Z0-9_-]+):/.exec(block)?.[1] as string;
      const needs = (/\n    needs: (.+)/.exec(block)?.[1] ?? "").replace(/^\[|\]$/g, "").split(",").map(value => value.trim()).filter(Boolean);
      for (const match of block.matchAll(/needs\.([a-zA-Z0-9_-]+)\.(?:outputs\.([a-zA-Z0-9_-]+)|result)/g)) {
        const [, target, output] = match;
        expect(needs, `${key} reads needs.${target} without declaring it`).toContain(target);
        if (output) expect(outputs.get(target) ?? [], `${key} reads needs.${target}.outputs.${output}`).toContain(output);
      }
      const stepIds = new Set([
        ...[...block.matchAll(/^\s*- id: ([a-zA-Z0-9_-]+)$/gm)].map(match => match[1]),
        ...[...block.matchAll(/^\s+id: ([a-zA-Z0-9_-]+)$/gm)].map(match => match[1]),
      ]);
      for (const match of block.matchAll(/steps\.([a-zA-Z0-9_-]+)\.outputs\./g)) {
        expect(stepIds.has(match[1]), `${key} reads steps.${match[1]}.outputs but no step has that id`).toBe(true);
      }
    }
  });
});

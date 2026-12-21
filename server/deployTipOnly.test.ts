import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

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

  it("stops a stale run at the release gate and never skips a manual dispatch", () => {
    expect(workflow).toMatch(/release-gate:\n {4}needs: resolve-target\n {4}if: github\.event_name == 'workflow_dispatch' \|\| needs\.resolve-target\.outputs\.is_tip == 'true'/);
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
 * DEPLOY-newest-tested-at-execution (21 Dec 2026): the resolution asks CI which main commit it last passed,
 * in one API read, instead of walking back 60 commits looking for a green one. The walk stopped short of the
 * newest green commit whenever merges outran CI, fell back to the run's own sha, and the release gate then
 * waited its full 45 minutes on a CI run that never started (run 50705848703, target 0de747971, its CI run
 * 50705064284 queued for 2705 s). This runs the reader out of the workflow against the answers it must give.
 */
describe("DEPLOY-newest-tested: the resolution takes the newest commit CI passed", () => {
  const script = /actions\/workflows\/ci\.yml\/runs\?branch=main&status=success&per_page=1"[\s\S]*?node -e '([\s\S]*?)'\)/.exec(workflow)?.[1];
  const read = (answer: unknown) =>
    execFileSync(process.execPath, ["-e", script as string], {
      input: typeof answer === "string" ? answer : JSON.stringify(answer),
      encoding: "utf8",
    }).trim();

  it("asks CI for the newest successful run on main and splices no check list into the script", () => {
    expect(script, "the workflow must keep the resolution reader in a node -e").toBeTruthy();
    expect(workflow).toContain("/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1");
    expect(script).not.toContain("REQUIRED_CHECKS");
  });

  it("prints the newest successful run's commit", () => {
    expect(read({ workflow_runs: [{ head_sha: "abc123", conclusion: "success" }, { head_sha: "def456" }] })).toBe("abc123");
  });

  it("prints nothing when CI reports no successful run, so the step falls back to this run's commit", () => {
    expect(read({ workflow_runs: [] })).toBe("");
    expect(read({})).toBe("");
    expect(read("not json")).toBe("");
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
    const outputs = new Map(jobs.map(block => [
      /^  ([a-zA-Z0-9_-]+):/.exec(block)?.[1],
      [...block.matchAll(/\n      ([a-zA-Z0-9_-]+): \$\{\{ steps\.[a-zA-Z0-9_-]+\.outputs\.[a-zA-Z0-9_-]+ \}\}/g)].map(match => match[1]),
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

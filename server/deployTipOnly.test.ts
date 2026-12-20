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
 * DEPLOY-newest-tested (19 Dec, live run 1229): the resolve step's verdict reader was spliced into
 * `node -e` as a shell-quoted JSON literal, which the shell flattened into a string, so the first
 * candidate crashed the whole step with "want.every is not a function" and every later job was
 * skipped - no deploy at all. The list is an env var now, parsed as JSON, and this runs the real
 * script out of the workflow against the three answers it must give.
 */
describe("DEPLOY-newest-tested: the candidate verdict reader", () => {
  const script = /REQUIRED_CHECKS="\$required" node -e '([\s\S]*?)'\)\n/.exec(workflow)?.[1];
  const REQUIRED = ["typecheck", "unit + component + route tests", "production build", "e2e journeys"];
  const verdict = (checkRuns: unknown, required: string[] = REQUIRED) =>
    execFileSync(process.execPath, ["-e", script as string], {
      input: JSON.stringify({ check_runs: checkRuns }),
      env: { ...process.env, REQUIRED_CHECKS: JSON.stringify(required) },
      encoding: "utf8",
    }).trim();

  it("reads the required list from the environment as JSON, never spliced into the script", () => {
    expect(script, "the workflow must keep the verdict reader in a node -e").toBeTruthy();
    expect(script).toContain('JSON.parse(process.env.REQUIRED_CHECKS||"[]")');
    expect(script).not.toContain("$required");
  });

  it("answers green only when every required check ran and passed", () => {
    expect(verdict(REQUIRED.map((name) => ({ name, conclusion: "success" })))).toBe("green");
    expect(verdict(REQUIRED.map((name) => ({ name, conclusion: "skipped" })))).toBe("green");
  });

  it("answers red on a failure, a cancellation or a required check that never ran", () => {
    expect(verdict(REQUIRED.map((name) => ({ name, conclusion: name === "e2e journeys" ? "failure" : "success" })))).toBe("red");
    expect(verdict(REQUIRED.map((name) => ({ name, conclusion: name === "typecheck" ? "cancelled" : "success" })))).toBe("red");
    expect(verdict(REQUIRED.slice(1).map((name) => ({ name, conclusion: "success" })))).toBe("pending");
  });

  it("answers pending while a check is still running, and never crashes on an empty list", () => {
    expect(verdict([{ name: "typecheck", conclusion: null }])).toBe("pending");
    expect(verdict(REQUIRED.map((name) => ({ name, conclusion: "success" })), [])).toBe("pending");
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

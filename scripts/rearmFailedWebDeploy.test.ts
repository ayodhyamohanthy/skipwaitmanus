// @vitest-environment node
// DEPLOY-web-rearm (29 Dec 2026): a failed Deploy Web run re-arms itself once, and stops instead of looping.
// Run 52389589420 refused on one 20s read timeout and nothing raised it again.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_CONSECUTIVE_FAILURES, REARM_BRANCH, WORKFLOW_FILE, rearmDecision } from "./rearmFailedWebDeploy.mjs";

const NOW = Date.parse("2026-12-28T21:40:00Z");
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
type Run = { id: number; status: string; conclusion: string | null; created_at: string; head_sha: string };
const run = (id: number, status: string, conclusion: string | null, createdAt: string, headSha = OTHER): Run =>
  ({ id, status, conclusion, created_at: createdAt, head_sha: headSha });
// The run that just failed is the one asking the question, so it is never in the list it reads.
const failedHere = (id = 100) => run(id, "completed", "failure", "2026-12-28T21:30:00Z", HEAD);

describe("rearmDecision", () => {
  it("re-arms the first failure for this head", () => {
    const decision = rearmDecision({ runs: [run(90, "completed", "success", "2026-12-28T21:00:00Z")], runId: 100, headSha: HEAD, now: NOW });
    expect(decision.dispatch).toBe(true);
    expect(decision.reason).toMatch(/failure 1 since the last success/);
    expect(decision.reason).toContain(REARM_BRANCH);
  });

  it("does not re-arm the same head twice, so a still main gets one retry and no loop", () => {
    const decision = rearmDecision({ runs: [failedHere(99), run(90, "completed", "success", "2026-12-28T21:00:00Z")], runId: 100, headSha: HEAD, now: NOW });
    expect(decision.dispatch).toBe(false);
    expect(decision.reason).toMatch(/already failed a Deploy Web run \(99\)/);
    expect(decision.reason).toMatch(/one retry per head/);
  });

  it("does not dispatch over a run that is already queued or running", () => {
    const decision = rearmDecision({
      runs: [run(101, "in_progress", null, "2026-12-28T21:39:00Z"), run(90, "completed", "success", "2026-12-28T21:00:00Z")],
      runId: 100, headSha: HEAD, now: NOW,
    });
    expect(decision.dispatch).toBe(false);
    expect(decision.reason).toMatch(/already queued or running/);
  });

  it("neither counts nor stops at a cancelled run, because it shipped nothing", () => {
    const decision = rearmDecision({
      runs: [run(99, "completed", "cancelled", "2026-12-28T21:20:00Z"), run(90, "completed", "success", "2026-12-28T21:00:00Z")],
      runId: 100, headSha: HEAD, now: NOW,
    });
    expect(decision.dispatch).toBe(true);
    expect(decision.reason).toMatch(/failure 1 since the last success/);
  });

  it("stops on a streak of failures across different heads, the moving-main backstop", () => {
    const streak = Array.from({ length: MAX_CONSECUTIVE_FAILURES - 1 }, (_, i) =>
      run(90 - i, "completed", "failure", `2026-12-28T2${0 + i}:00:00Z`));
    const decision = rearmDecision({ runs: [...streak, run(80, "completed", "success", "2026-12-28T18:00:00Z")], runId: 100, headSha: HEAD, now: NOW });
    expect(decision.dispatch).toBe(false);
    expect(decision.reason).toMatch(new RegExp(`${MAX_CONSECUTIVE_FAILURES} Deploy Web runs have failed`));
    expect(decision.reason).toMatch(/a person decides/);
  });

  it("asks GitHub for the Deploy Web runs", () => {
    expect(WORKFLOW_FILE).toBe("deploy-pages.yml");
  });
});

// DEPLOY-web-rearm: the hook is its own workflow, because deploy-pages.yml's guard allows no job-level condition
// that is not the release gate's own. That is also why this re-arm is not a job inside the deploy workflow.
describe("the re-arm workflow", () => {
  const wf = readFileSync(new URL("../.github/workflows/deploy-web-rearm.yml", import.meta.url), "utf8");
  const pages = readFileSync(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8");

  it("is raised by a failed Deploy Web run and dispatches the deploy on main", () => {
    expect(wf).toMatch(/workflows: \["Deploy Web \(Cloudflare Pages\)"\]/);
    expect(wf).toMatch(/if: github\.event\.workflow_run\.conclusion == 'failure'/);
    expect(wf).toMatch(/gh workflow run deploy-pages\.yml --ref main/);
    expect(wf).toMatch(/^ {2}actions: write$/m);
  });

  it("names the failed run and its head, not the re-arm run's own", () => {
    expect(wf).toMatch(/FAILED_RUN_ID: \$\{\{ github\.event\.workflow_run\.id \}\}/);
    expect(wf).toMatch(/GITHUB_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  });

  it("leaves the deploy workflow with no job-level condition, which its guard requires", () => {
    expect(pages).not.toMatch(/^ {4}if:/m);
    expect(pages).not.toContain("DEPLOY-web-rearm");
  });
});

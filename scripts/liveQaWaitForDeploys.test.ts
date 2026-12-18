// @vitest-environment node
// QA-deploy-settle (D-240, D-409, issue #3278): live QA must wait for an active Deploy API / Deploy Web run on
// main before capturing, because a Pages rollout replaces the HTML and hashed assets mid-run (404 chunks, no
// Account menu). The wait is bounded and never blocks the QA run on a read failure.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { WAIT_MAX_MS, activeDeployRuns, settleDecision, waitForDeploys } from "./liveQaWaitForDeploys.mjs";

const root = path.resolve(__dirname, "..");
const WORKFLOW = readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8");

const run = (overrides: Record<string, unknown> = {}) => ({
  id: 1, name: "Deploy Web (Cloudflare Pages)", status: "in_progress", head_branch: "main", ...overrides,
});

describe("live QA deploy settle", () => {
  it("waits only for active deploy runs on main", () => {
    expect(activeDeployRuns([
      run({ id: 1, status: "in_progress" }),
      run({ id: 2, name: "Deploy API (Cloudflare Containers)", status: "queued" }),
      run({ id: 3, status: "completed", conclusion: "success" }),
      run({ id: 4, status: "in_progress", head_branch: "agent/queue/x" }),
      run({ id: 5, name: "CI", status: "in_progress" }),
    ]).map(item => item.id)).toEqual([1, 2]);
    expect(settleDecision([run({ status: "completed" }), run({ name: "CI", status: "in_progress" })])).toEqual({ wait: false, reason: "no active deploy run on main" });
    expect(settleDecision([run({ id: 9, status: "queued" })])).toMatchObject({ wait: true });
  });

  it("waits until the active deploy finishes, then proceeds", async () => {
    const responses = [
      [run({ id: 7, status: "in_progress" })],
      [run({ id: 7, status: "in_progress" })],
      [run({ id: 7, status: "completed", conclusion: "success" })],
    ];
    const fetchImpl = vi.fn(async (url: string) => {
      const body = url.includes("deploy-api.yml") ? { workflow_runs: [] } : { workflow_runs: responses.shift() ?? [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const log = vi.fn();
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 60_000, log,
    });
    expect(result).toEqual({ waited: true, reason: "no active deploy run on main" });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.some(([line]) => String(line).includes("waiting"))).toBe(true);
  });

  it("proceeds after the bound when a deploy never settles, and when the API is unreadable", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ workflow_runs: [run({ id: 3, status: "in_progress" })] }), { status: 200 }));
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const bounded = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 30_000, log: () => undefined,
    });
    expect(bounded).toEqual({ waited: true, reason: "timeout" });
    expect(sleep).toHaveBeenCalledTimes(3);

    const failing = vi.fn(async () => new Response("nope", { status: 403 }));
    const unreadable = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: failing as unknown as typeof fetch, sleep: vi.fn(), now: () => 0, log: () => undefined,
    });
    expect(unreadable).toEqual({ waited: false, reason: "unreadable" });
  });

  it("bounds the default wait to 5 minutes so the 20-minute live-qa job still has room for the capture and its summary (issue #3322)", async () => {
    // 2026-12-18 runs 50307988622, 50313529921 and 50331627626 each waited the full 15-minute bound inside the
    // 20-minute job, then spent ~4m18s capturing before the job timeout cancelled them before writing summary.json.
    const liveQa = WORKFLOW.slice(WORKFLOW.indexOf("\n  live-qa:\n"), WORKFLOW.indexOf("\n  a11y:\n"));
    const jobTimeoutMin = Number(liveQa.match(/timeout-minutes: (\d+)/)?.[1]);
    expect(jobTimeoutMin).toBe(20);
    expect(WAIT_MAX_MS).toBeLessThanOrEqual(5 * 60_000);
    expect(jobTimeoutMin * 60_000 - WAIT_MAX_MS).toBeGreaterThanOrEqual(12 * 60_000);
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ workflow_runs: [run({ id: 3, status: "in_progress" })] }), { status: 200 }));
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const log = vi.fn();
    const bounded = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, log,
    });
    expect(bounded).toEqual({ waited: true, reason: "timeout" });
    expect(clock).toBe(WAIT_MAX_MS);
    expect(log.mock.calls.some(([line]) => String(line).includes("proceeding"))).toBe(true);
  });

  it("runs before the signed-in capture and the accessibility scan with actions: read", () => {
    const liveQa = WORKFLOW.slice(WORKFLOW.indexOf("\n  live-qa:\n"), WORKFLOW.indexOf("\n  a11y:\n"));
    const a11y = WORKFLOW.slice(WORKFLOW.indexOf("\n  a11y:\n"));
    expect(liveQa).toContain("node scripts/liveQaWaitForDeploys.mjs");
    expect(liveQa.indexOf("node scripts/liveQaWaitForDeploys.mjs")).toBeLessThan(liveQa.indexOf("node scripts/live-qa-signed-in.mjs"));
    expect(liveQa).toMatch(/permissions:\n      contents: read\n      issues: write\n      actions: read/);
    expect(a11y).toContain("node scripts/liveQaWaitForDeploys.mjs");
    expect(a11y.indexOf("node scripts/liveQaWaitForDeploys.mjs")).toBeLessThan(a11y.indexOf("node scripts/live-qa-a11y.mjs"));
    expect(a11y).toMatch(/permissions:\n      contents: read\n      issues: write\n      actions: read/);
  });
});

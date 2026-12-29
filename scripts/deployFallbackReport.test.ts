import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildFallbackReport, runDeployFallbackReport, sanitizeLine } from "./deployFallbackReport.mjs";

/**
 * DEPLOY-red-fallback-loud (#5879, D-PENDING-deploy-red-fallback-loud): a red main makes Deploy API ship an
 * older CI-green commit and conclude success at the triggering sha. The helper must name the shipped target,
 * the tip, the first-parent gap and the red CI cause, and fail a separate non-blocking check only when more
 * than one first-parent merge sits behind a red tip.
 */
const sha = (prefix: string) => prefix + "0".repeat(40 - prefix.length);
const TARGET = "b05c337c0d8c39d2d1516da14f3f086185b02011";
const TIP = "4b9bab53d5768b6438a0ea35fee825be892dea23";
const RANGE = [
  "eb807b900", "fab888f90", "8911b718c", "c4822e588", "c2fea36b0",
  "667120a45", "0e70786c5", "f65fbc957", "4b9bab53d",
].map(sha);

const redRun = (head_sha: string, id: number, conclusion = "failure") => ({
  id,
  head_sha,
  conclusion,
  status: "completed",
  html_url: `https://github.com/o/r/actions/runs/${id}`,
  created_at: "2026-12-27T04:59:00Z",
});

const redDetails = {
  "52057050469": {
    job: "unit tests (shard 1/1)",
    step: "Run unit tests",
    errorLine: "AssertionError: expected [ 'DeferredMount.tsx' ] to deeply equal []",
    runUrl: "https://github.com/o/r/actions/runs/52057050469",
  },
};

/** Parses the workflow's job and step blocks by indentation, ignoring prose comments. */
function parseWorkflow(text: string) {
  const lines = text.split("\n");
  const jobsAt = lines.findIndex(l => /^jobs:\s*(?:#.*)?$/.test(l));
  expect(jobsAt).toBeGreaterThan(-1);
  const jobs: Record<string, string[]> = {};
  let current: string | null = null;
  for (let i = jobsAt + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = /^(\s*)/.exec(line)![1].length;
    if (indent === 0) break;
    if (indent === 2) {
      const m = /^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(line);
      if (m) { current = m[1]; jobs[current] = []; continue; }
    }
    if (current && indent >= 4) jobs[current].push(line);
  }
  const keysOf = (block: string[], indent: number) => Object.fromEntries(
    block.filter(l => /^\s*#/.test(l) === false && new RegExp(`^ {${indent}}([A-Za-z0-9_-]+):\\s*(.*)$`).test(l))
      .map(l => { const m = new RegExp(`^ {${indent}}([A-Za-z0-9_-]+):\\s*(.*)$`).exec(l)!; return [m[1], m[2].replace(/\s*#.*$/, "").trim()]; }),
  );
  const stepOf = (block: string[], name: string) => {
    const at = block.findIndex(l => l.trim() === `- name: ${name}`);
    expect(at).toBeGreaterThan(-1);
    const out: string[] = [];
    for (let i = at + 1; i < block.length; i++) {
      if (/^\s*- name:/.test(block[i]) || (block[i].trim() && /^ {4}\S/.test(block[i]))) break;
      out.push(block[i]);
    }
    return out.join("\n");
  };
  return { jobs, keysOf, stepOf };
}

describe("buildFallbackReport", () => {
  it("names the #5879 fallback and its red CI cause, and sets fallback_red for a >1 merge gap", () => {
    const report = buildFallbackReport({
      target: TARGET,
      tip: TIP,
      gap: 9,
      range: RANGE,
      runs: [
        redRun(sha("eb807b900"), 52056188987),
        redRun(sha("c4822e588"), 52057050469),
        { ...redRun(sha("4b9bab53d"), 52059623888), conclusion: "in_progress", status: "in_progress", html_url: "" },
      ],
      redDetails,
    });
    expect(report.fallbackRed).toBe(true);
    const text = report.summary + "\n" + report.lines.join("\n") + "\n" + report.fallbackReason;
    expect(text).toContain(TARGET);
    expect(text).toContain(TIP);
    expect(text).toContain("9 first-parent merge");
    expect(text).toContain("c4822e588");
    expect(text).toContain("unit tests (shard 1/1)");
    expect(text).toContain("Run unit tests");
    expect(text).toContain("DeferredMount.tsx");
    expect(text).toContain("https://github.com/o/r/actions/runs/52057050469");
    expect(report.fallbackReason).not.toContain("\n");
  });

  // DEPLOY-red-repaired (29 Dec 2026): the deadlock this rule caused. Main was red at 77215b2d6, #6755 fixed it
  // and main has been green since, but every deploy still failed here because the red sits inside target..tip - and
  // a deploy that fails after its gate passed stops the catch-up dispatching again, so production could not move.
  it("does not fail on a red that a later commit has already repaired", () => {
    const RED = sha("77215b2d6");
    const GREEN = sha("384f509a9");
    const report = buildFallbackReport({
      target: TARGET, tip: TIP, gap: 5, range: [RED, GREEN, TIP],
      runs: [redRun(RED, 100), redRun(GREEN, 200, "success")],
      redDetails: {},
    });
    expect(report.fallbackRed).toBe(false);
    expect(report.fallbackReason).toBe("");
    expect(report.summary + report.lines.join("\n")).toContain("repaired by the later green CI run 200");
  });

  it("is not repaired by a green that ran before the red", () => {
    const GREEN = sha("111111111");
    const RED = sha("77215b2d6");
    const report = buildFallbackReport({
      target: TARGET, tip: TIP, gap: 5, range: [GREEN, RED, TIP],
      runs: [redRun(GREEN, 50, "success"), redRun(RED, 100)],
      redDetails: {},
    });
    expect(report.fallbackRed).toBe(true);
  });

  it("says newer main CI is still queued or running when no run ahead of target concluded red", () => {
    const report = buildFallbackReport({
      target: TARGET, tip: TIP, gap: 9, range: RANGE,
      runs: [{ ...redRun(sha("4b9bab53d"), 1, "queued"), conclusion: null, status: "queued", html_url: "" }],
      redDetails: {},
    });
    expect(report.fallbackRed).toBe(false);
    expect(report.summary + report.lines.join("\n")).toMatch(/queued|in progress|not yet reported/);
    expect(report.summary + report.lines.join("\n")).not.toContain("red CI");
  });

  it("reports loudly but stays green when only one first-parent merge is behind", () => {
    const report = buildFallbackReport({
      target: RANGE[7], tip: TIP, gap: 1, range: [TIP],
      runs: [redRun(TIP, 2)],
      redDetails: { "2": { ...redDetails["52057050469"], runUrl: "https://github.com/o/r/actions/runs/2" } },
    });
    expect(report.fallbackRed).toBe(false);
    expect(report.summary + report.lines.join("\n")).toContain("1 first-parent merge");
    expect(report.summary + report.lines.join("\n")).toContain("4b9bab53d");
  });

  it("ignores failed runs whose head is the target, an ancestor, or outside target..tip", () => {
    const report = buildFallbackReport({
      target: TARGET, tip: TIP, gap: 9, range: RANGE,
      runs: [redRun(TARGET, 3), redRun(sha("aaaaaaaaa"), 4), redRun(TIP, 5)],
      redDetails: {
        "3": { ...redDetails["52057050469"], runUrl: "https://github.com/o/r/actions/runs/3" },
        "4": { ...redDetails["52057050469"], runUrl: "https://github.com/o/r/actions/runs/4" },
        "5": { ...redDetails["52057050469"], runUrl: "https://github.com/o/r/actions/runs/5" },
      },
    });
    expect(report.fallbackRed).toBe(false);
    expect(report.fallbackReason).toBe("");
    expect(report.summary + report.lines.join("\n")).toMatch(/queued|in progress|not yet reported/);
  });

  it("is honest when the CI run list is unavailable or empty", () => {
    const unavailable = buildFallbackReport({ target: TARGET, tip: TIP, gap: 9, range: RANGE, runs: null, redDetails: {} });
    expect(unavailable.fallbackRed).toBe(false);
    expect(unavailable.summary + unavailable.lines.join("\n")).toMatch(/unavailable/);
    const empty = buildFallbackReport({ target: TARGET, tip: TIP, gap: 9, range: RANGE, runs: [], redDetails: {} });
    expect(empty.fallbackRed).toBe(false);
    expect(empty.summary + empty.lines.join("\n")).toMatch(/not yet reported|unavailable/);
  });

  it("writes no fallback section when target == tip", () => {
    const report = buildFallbackReport({ target: TIP, tip: TIP, gap: 0, range: [], runs: [], redDetails: {} });
    expect(report.fallbackRed).toBe(false);
    expect(report.summary).toBe("");
    expect(report.lines).toEqual([]);
  });

  it("caps and sanitizes dynamic strings before workflow commands and outputs", () => {
    expect(sanitizeLine("first line\nsecond \r line\u001b[31m" + "x".repeat(1000)).length).toBeLessThanOrEqual(400);
    expect(sanitizeLine("first line\nsecond \r line")).toBe("first line second line");
  });
});

describe("runDeployFallbackReport", () => {
  it("writes outputs, step summary and log from injected gateways without a network call", async () => {
    const outputs: string[] = [], summary: string[] = [], logs: string[] = [];
    const report = await runDeployFallbackReport({
      target: TARGET, tip: TIP,
      gitReader: { firstParentRange: async () => RANGE },
      githubReader: {
        recentMainRuns: async () => [redRun(sha("c4822e588"), 52057050469)],
        redDetail: async () => ({ ...redDetails["52057050469"], runUrl: "https://github.com/o/r/actions/runs/52057050469" }),
      },
      outputSink: line => outputs.push(line),
      summarySink: text => summary.push(text),
      logSink: line => logs.push(line),
    });
    expect(report.fallbackRed).toBe(true);
    expect(outputs).toContain("fallback_red=true");
    expect(outputs.join("\n")).toContain("fallback_reason=");
    expect(summary.join("\n")).toContain(TARGET);
    expect(summary.join("\n")).toContain("c4822e588");
    expect(logs.join("\n")).toContain("DeferredMount.tsx");
  });

  it("treats an unreadable CI API as unavailable and never fabricates a cause", async () => {
    const outputs: string[] = [], summary: string[] = [];
    const report = await runDeployFallbackReport({
      target: TARGET, tip: TIP,
      gitReader: { firstParentRange: async () => RANGE },
      githubReader: { recentMainRuns: async () => { throw new Error("HTTP 403"); }, redDetail: async () => null },
      outputSink: line => outputs.push(line),
      summarySink: text => summary.push(text),
      logSink: () => {},
    });
    expect(report.fallbackRed).toBe(false);
    expect(outputs).toContain("fallback_red=false");
    expect(summary.join("\n") + report.lines.join("\n")).toMatch(/unavailable/);
  });
});

describe("deploy-api.yml structure", () => {
  const { jobs, keysOf, stepOf } = parseWorkflow(readFileSync(".github/workflows/deploy-api.yml", "utf8"));

  it("declares red-fallback-check as a non-blocking, read-only job that fails loudly on fallback_red", () => {
    expect(jobs["red-fallback-check"]).toBeDefined();
    const check = keysOf(jobs["red-fallback-check"], 4);
    expect(check.needs).toBe("resolve-target");
    expect(check.if).toBe("needs.resolve-target.outputs.fallback_red == 'true'");
    expect(check.permissions).toBe("{}");
    expect(stepOf(jobs["red-fallback-check"], "Fail loudly on an unshipped red main")).toContain("::error::");
    for (const [name, block] of Object.entries(jobs)) {
      if (name !== "red-fallback-check") expect(keysOf(block, 4).needs ?? "").not.toContain("red-fallback-check");
    }
  });

  it("publishes the helper outputs and invokes it in resolve-target", () => {
    const resolve = keysOf(jobs["resolve-target"], 4);
    const outputs = keysOf(jobs["resolve-target"].filter(l => /^ {6}\S/.test(l)), 6);
    expect(outputs.fallback_red).toContain("steps.tip.outputs.fallback_red");
    expect(outputs.fallback_reason).toContain("steps.tip.outputs.fallback_reason");
    expect(resolve.outputs).toBe("");
    expect(jobs["resolve-target"].join("\n")).toContain("node scripts/deployFallbackReport.mjs");
  });

  it("records the resolved target, not github.sha, in the workflow summary and incident", () => {
    const summary = stepOf(jobs.deploy, "Record sync status in workflow summary");
    const notify = stepOf(jobs.deploy, "Notify sync status");
    expect(summary).toContain("needs.resolve-target.outputs.target");
    expect(summary).toContain("needs.resolve-target.outputs.tip");
    expect(summary).not.toContain("${{ github.sha }}");
    expect(notify).toContain("needs.resolve-target.outputs.target");
    expect(notify).not.toContain("${{ github.sha }}");
  });
});

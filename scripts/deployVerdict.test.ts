import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ancestryOf, buildVerdict, parseResolveTargetLog, witnessDeployRun } from "./deployVerdict.mjs";

/**
 * DEPLOY-requested-vs-resolved witness (owner, 1 Jan 2027, ruling on PR #7849): a Deploy API run is green
 * only when it shipped the commit it was dispatched for. The witness is its own workflow_run reader
 * (.github/workflows/deploy-verdict.yml), never a step inside deploy-api.yml, and it fails loudly naming
 * both shas, their ancestry and the live API sha. It never changes what is deployed.
 */
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const LIVE = "d".repeat(40);

const resolverLog = ({ requested = A, target = B, tip = C, live = LIVE } = {}) =>
  [
    `2027-01-01T08:53:30.6315496Z \u001b[36;1mdeploy target: ${target}\u001b[0m`,
    `2027-01-01T08:53:30.6405450Z deploy requested: ${requested}`,
    `2027-01-01T08:53:30.6405912Z this run: ${requested}; main tip: ${tip}; production: ${live}`,
    `2027-01-01T08:53:30.6406000Z decision: is_tip=true (production does not carry the target yet)`,
  ].join("\n");

describe("parseResolveTargetLog", () => {
  it("reads requested, target, tip and live from a resolver log carrying timestamps and colour", () => {
    expect(parseResolveTargetLog(resolverLog())).toEqual({ requested: A, target: B, tip: C, live: LIVE });
  });

  it("returns nulls for a log that printed none of the pair", () => {
    expect(parseResolveTargetLog("Error: something else failed")).toEqual({ requested: null, target: null, tip: null, live: null });
  });
});

describe("buildVerdict", () => {
  it("is green only when the run shipped the commit it was dispatched for", () => {
    const verdict = buildVerdict({ runId: 1, run: { head_sha: A, conclusion: "success" }, requested: A, target: A, liveSha: LIVE });
    expect(verdict.ok).toBe(true);
    expect(verdict.relation).toBe("identical");
    expect(verdict.lines.join("\n")).toContain(A);
  });

  it("is red when an older commit shipped, naming the pair, the ancestry and the live sha", () => {
    const ancestry = ancestryOf({ status: "behind" });
    const verdict = buildVerdict({
      runId: 53088125303,
      run: { head_sha: A, conclusion: "success", event: "workflow_dispatch" },
      requested: A,
      target: B,
      ancestry,
      liveSha: LIVE,
      deployJob: { conclusion: "success" },
    });
    expect(verdict.ok).toBe(false);
    expect(verdict.relation).toBe("resolved-older");
    const text = verdict.lines.join("\n");
    expect(text).toContain(A);
    expect(text).toContain(B);
    expect(text).toContain("resolved is an ancestor of requested");
    expect(text).toContain(LIVE);
    expect(verdict.summary).toContain("**red**");
    expect(verdict.summary).toContain("docs/deploy-target-mismatch.md");
  });

  it("is red when a newer commit shipped: the rule is the commit it was dispatched for, not merely a good one", () => {
    const verdict = buildVerdict({ runId: 2, requested: A, target: C, ancestry: ancestryOf({ status: "ahead" }), liveSha: LIVE });
    expect(verdict.ok).toBe(false);
    expect(verdict.relation).toBe("resolved-newer");
    expect(verdict.lines.join("\n")).toContain("requested is an ancestor of resolved");
  });

  it("fails loudly when resolve-target printed no target at all", () => {
    const verdict = buildVerdict({ runId: 3, run: { head_sha: A, conclusion: "success" }, requested: A, target: null, liveSha: LIVE });
    expect(verdict.ok).toBe(false);
    expect(verdict.relation).toBe("unreadable");
    expect(verdict.headline).toContain("no deploy target");
  });

  it("names an unreadable ancestry instead of inventing one", () => {
    const verdict = buildVerdict({ runId: 4, requested: A, target: B, ancestry: ancestryOf(null), liveSha: null });
    expect(verdict.ok).toBe(false);
    expect(verdict.lines.join("\n")).toContain("ancestry could not be read");
    expect(verdict.lines.join("\n")).toContain("live API sha: unknown");
  });
});

/** A tiny fake GitHub: one run, its jobs, the resolver's log, a compare answer and the live health read. */
function fakeGitHub({ head = A, target = B, compareStatus = "behind", logOk = true } = {}) {
  const calls: string[] = [];
  const json = body => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const text = body => ({ ok: true, status: 200, json: async () => ({}), text: async () => body });
  const fetchImpl = async (url: string) => {
    calls.push(url);
    if (url.includes("/actions/runs/77/jobs")) {
      return json({ jobs: [{ id: 11, name: "resolve-target" }, { id: 12, name: "deploy", conclusion: "success", status: "completed" }] });
    }
    if (url.includes("/actions/runs/77")) return json({ id: 77, head_sha: head, conclusion: "success", event: "workflow_dispatch" });
    if (url.includes("/actions/jobs/11/logs")) return logOk ? text(resolverLog({ requested: head, target })) : { ok: false, status: 404, text: async () => "" };
    if (url.includes("/compare/")) return json({ status: compareStatus });
    if (url.includes("skipwait.me/api/health/ready")) return json({ commitSha: LIVE });
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetchImpl, calls };
}

describe("witnessDeployRun", () => {
  const base = { runId: 77, repo: "o/r", token: "t", apiUrl: "https://api.github.com" };

  it("passes a run whose resolved target is the head it was dispatched for", async () => {
    const { fetchImpl } = fakeGitHub({ head: A, target: A, compareStatus: "identical" });
    const verdict = await witnessDeployRun({ ...base, fetchImpl: fetchImpl as typeof fetch });
    expect(verdict.ok).toBe(true);
    expect(verdict.relation).toBe("identical");
  });

  it("fails a run that shipped a commit other than the one it was dispatched for", async () => {
    const { fetchImpl, calls } = fakeGitHub({ head: A, target: B, compareStatus: "behind" });
    const verdict = await witnessDeployRun({ ...base, fetchImpl: fetchImpl as typeof fetch });
    expect(verdict.ok).toBe(false);
    expect(verdict.relation).toBe("resolved-older");
    expect(calls.some(url => url.includes(`/compare/${A}...${B}`))).toBe(true);
    expect(calls.some(url => url.includes("skipwait.me/api/health/ready"))).toBe(true);
  });

  it("fails loudly when the resolve-target job log cannot be read", async () => {
    const { fetchImpl } = fakeGitHub({ head: A, target: B, logOk: false });
    const verdict = await witnessDeployRun({ ...base, fetchImpl: fetchImpl as typeof fetch });
    expect(verdict.ok).toBe(false);
    expect(verdict.relation).toBe("unreadable");
  });
});

describe("the witness lives in its own workflow, not in deploy-api.yml", () => {
  const witness = readFileSync(".github/workflows/deploy-verdict.yml", "utf8");
  const deploy = readFileSync(".github/workflows/deploy-api.yml", "utf8");

  it("runs on Deploy API completion and on an explicit dispatch with a run id", () => {
    expect(witness).toContain("workflow_run:");
    expect(witness).toContain('workflows: ["Deploy API (Cloudflare Containers)"]');
    expect(witness).toContain("types: [completed]");
    expect(witness).toContain("workflow_dispatch:");
    expect(witness).toContain("run_id:");
    expect(witness).toContain("required: true");
    expect(witness).toContain("DEPLOY_RUN_ID: ${{ inputs.run_id || github.event.workflow_run.id }}");
    expect(witness).not.toMatch(/^\s+push:/m);
    expect(witness).not.toMatch(/^\s+pull_request:/m);
    expect(witness).toContain("node scripts/deployVerdict.mjs --run");
    expect(witness).toContain("actions: read");
  });

  it("deploy-api.yml raises the verdict explicitly, because a workflow_run from the bot's own token raises no run", () => {
    expect(deploy).toContain("verdict-witness:");
    expect(deploy).toContain("needs: [deploy]");
    expect(deploy).toContain("if: always()");
    expect(deploy).toContain('run: gh workflow run deploy-verdict.yml --ref main -f run_id="${{ github.run_id }}"');
    expect(witness).toContain("Actions bot's own token");
  });

  it("no longer carries the verdict step inside deploy-api.yml, while resolve-target still prints the pair", () => {
    expect(deploy).not.toContain("The commit this run was asked for is the commit it shipped");
    expect(deploy).toContain('requested="$HEAD_SHA"');
    expect(deploy).toContain('echo "deploy requested: $requested"');
    expect(deploy).toContain('echo "deploy target: $target"');
  });
});
